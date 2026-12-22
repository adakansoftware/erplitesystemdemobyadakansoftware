import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, setApiSession } from '../../../lib/api/client'

const user = { id: 'user-a', tenantId: 'tenant-a', role: 'manager', email: 'user@example.org' }
const expired = vi.fn()
const send = vi.fn<typeof fetch>()
const unauthorized = () => Response.json({ error: 'Unauthorized' }, { status: 401 })
const ok = (data: unknown) => Response.json({ data })
const paths = () => send.mock.calls.map(([path]) => path)

describe('browser session renewal', () => {
  beforeEach(() => {
    let previous = Promise.resolve()
    const request = (_name: string, { signal }: { signal: AbortSignal }, run: () => Promise<unknown>) => {
      const next = previous.then(() => {
        signal.throwIfAborted()
        return run()
      })
      previous = next.then(() => {}, () => {})
      return next
    }
    vi.stubGlobal('navigator', { locks: { request } })
    vi.stubGlobal('document', { visibilityState: 'visible' })
    vi.stubGlobal('fetch', send.mockReset())
    setApiSession(user, expired.mockReset())
  })

  afterEach(() => {
    setApiSession(null)
    vi.unstubAllGlobals()
  })

  it('shares renewal between concurrent reads and confirms the identity via /me', async () => {
    let rotated = false
    send.mockImplementation(async (path, init) => {
      if (path === '/api/auth/refresh') {
        expect(init).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store' })
        expect(init?.body).toBeUndefined()
        rotated = true
        return ok({})
      }
      if (!rotated) return unauthorized()
      if (path === '/api/auth/me') return ok(user)
      expect(new Headers(init?.headers).get('x-tenant-id')).toBe(user.tenantId)
      return ok(path)
    })
    const results = await Promise.all([api.get('/auth/me'), api.get('/products'), api.get('/invoices')])
    expect(results).toEqual([user, '/api/products', '/api/invoices'])
    expect(paths().filter(path => path === '/api/auth/refresh')).toHaveLength(1)
    expect(expired).not.toHaveBeenCalled()
  })

  it('retries a write once after confirmed renewal, with the original payload', async () => {
    send.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok(user)).mockResolvedValueOnce(ok('saved'))
    await expect(api.post('/invoices', { note: 'Ödeme' })).resolves.toBe('saved')
    expect(paths()).toEqual(['/api/invoices', '/api/auth/me', '/api/auth/refresh', '/api/auth/me', '/api/invoices'])
    expect(send.mock.calls[4][1]?.body).toBe(JSON.stringify({ note: 'Ödeme' }))
  })

  it('skips rotation if another tab renewed and stops on a second unauthorized response', async () => {
    send.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(ok(user)).mockResolvedValueOnce(unauthorized())
    await expect(api.put('/invoices/1', {})).rejects.toMatchObject({ status: 401 })
    expect(paths()).toEqual(['/api/invoices/1', '/api/auth/me', '/api/invoices/1'])
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it.each([{ id: 'user-b' }, { tenantId: 'tenant-b' }, { role: 'sales' }])(
    'never resends a write after an identity or role change (%o)', async change => {
      send.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized())
        .mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({ ...user, ...change }))
      await expect(api.post('/invoices', {})).rejects.toMatchObject({ status: 401 })
      expect(paths().filter(path => path === '/api/invoices')).toHaveLength(1)
      expect(expired).toHaveBeenCalledTimes(1)
    },
  )

  it('cancels stale work when the local session changes during verification', async () => {
    send.mockResolvedValueOnce(unauthorized()).mockImplementationOnce(async () => {
      setApiSession({ ...user, id: 'other' }, expired)
      return ok(user)
    })
    await expect(api.post('/invoices', {})).rejects.toMatchObject({ name: 'AbortError' })
    expect(paths()).toEqual(['/api/invoices', '/api/auth/me'])
    expect(expired).not.toHaveBeenCalled()
  })

  it('fails closed on invalid refresh credentials but preserves forms during temporary outages', async () => {
    send.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 503 })
    expect(expired).not.toHaveBeenCalled()
    send.mockImplementation(async () => unauthorized())
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 401 })
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('never auto-renews during cold starts, in the background, or for credential operations', async () => {
    send.mockImplementation(async () => unauthorized())
    for (const path of ['/auth/login', '/auth/logout', '/auth/refresh']) {
      await expect(api.post(path, {})).rejects.toMatchObject({ status: 401 })
    }
    send.mockResolvedValueOnce(Response.json({ error: 'Current password is incorrect' }, { status: 401 }))
    await expect(api.patch('/auth/password', {})).rejects.toMatchObject({ status: 401 })
    vi.stubGlobal('document', { visibilityState: 'hidden' })
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 409 })
    vi.stubGlobal('document', { visibilityState: 'visible' })
    setApiSession(null)
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 401 })
    expect(send).toHaveBeenCalledTimes(6)
    expect(expired).not.toHaveBeenCalled()
  })

  it('ends a mismatched tenant session without attempting renewal', async () => {
    send.mockResolvedValueOnce(Response.json({ error: 'Forbidden tenant scope' }, { status: 403 }))
    await expect(api.get('/products')).rejects.toMatchObject({ status: 403 })
    expect(send).toHaveBeenCalledTimes(1)
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('leaves resubmission to the user when cross-tab locks are unavailable', async () => {
    vi.stubGlobal('navigator', {})
    send.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(ok(user))
    await expect(api.post('/invoices', {})).rejects.toMatchObject({ status: 409 })
    expect(paths()).toEqual(['/api/invoices', '/api/auth/me'])
    expect(expired).not.toHaveBeenCalled()
  })
})
