import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testClient } from 'hono/testing'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'

const selectMock = vi.hoisted(() => vi.fn())
const insertMock = vi.hoisted(() => vi.fn())
const updateMock = vi.hoisted(() => vi.fn())
const transactionMock = vi.hoisted(() => vi.fn())
const sendMail = vi.hoisted(() => vi.fn())
const actor = vi.hoisted(() => ({ role: 'admin' }))

const dbMock = {
  select: selectMock,
  insert: insertMock,
  update: updateMock,
  delete: vi.fn(() => ({ where: async () => undefined })),
  transaction: transactionMock,
}

vi.mock('../../db/client', () => ({ db: dbMock }))

vi.mock('../../middleware/auth', async () => {
  const { createMiddleware } = await import('hono/factory')
  const { fail } = await import('../../lib/http')

  return {
    authMiddleware: createMiddleware(async (c, next) => {
      const token = c.req.header('Authorization')?.replace('Bearer ', '')
      if (token !== 'test-token') {
        return fail(c, 401, 'Unauthorized')
      }

      c.set('user', { id: 'usr-1', role: actor.role, tenantId: 'ten-1' })
      await next()
    }),
    requireRole: (...roles: string[]) =>
      createMiddleware(async (c, next) => {
        const user = c.get('user') as { role?: string } | undefined
        if (!user?.role || !roles.includes(user.role)) {
          return fail(c, 403, 'Forbidden')
        }

        await next()
      }),
  }
})

vi.mock('../../lib/audit', () => ({ audit: vi.fn() }))
vi.mock('../../lib/mailer', () => ({ sendMail }))
vi.mock('../../lib/cache', () => ({
  cached: vi.fn(async (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
  invalidate: vi.fn(),
  tenantCachePattern: vi.fn(
    (prefix: string, tenantId?: string | null, suffix = '*') =>
      `${prefix}:${tenantId ?? 'global'}:${suffix}`,
  ),
}))
vi.mock('../../lib/event-bus', () => ({ eventBus: { emit: vi.fn() } }))
vi.mock('isomorphic-dompurify', () => ({
  default: {
    sanitize(value: string) {
      return value
    },
  },
}))

let appModule: Awaited<typeof import('../../app')>

beforeAll(async () => {
  appModule = await import('../../app')
})

beforeEach(() => {
  actor.role = 'admin'
  sendMail.mockReset().mockResolvedValue(undefined)
  dbMock.delete.mockClear()
  selectMock.mockReset()
  insertMock.mockReset()
  updateMock.mockReset()
  transactionMock.mockReset()
  insertMock.mockImplementation(() => ({ values: async () => undefined }))
  updateMock.mockImplementation(() => ({ set: () => ({ where: async () => undefined }) }))
  transactionMock.mockImplementation(async (fn: (tx: typeof dbMock) => Promise<unknown>) =>
    fn(dbMock),
  )
})

function request(method: string, body?: unknown) {
  const path = method === 'POST' ? '' : '/TKL-001'
  return appModule.app.request('/api/quotations' + path, {
    method,
    headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function lockedQuote(status: string, extras = {}) {
  const quote = {
    id: 'TKL-001', tenantId: 'ten-1', customer: 'Firma', date: '2026-11-01', validUntil: '2026-11-15',
    status, currentAccountId: null, convertedToInvoiceId: null, ...extras,
  }
  selectMock.mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [quote] }) }) })
  updateMock.mockReturnValue({ set: (values: object) => ({
    where: () => ({ returning: async () => [{ ...quote, ...values }] }),
  }) })
}

describe('quotation lifecycle', () => {
  const lines = [{ product: 'Hizmet', quantity: 2, unitPrice: 30 }]

  it('rejects a new quotation that skips the draft stage', async () => {
    selectMock.mockReturnValue({ from: () => ({ where: async () => [] }) })
    const response = await request('POST', {
      customer: 'Firma', date: '2026-11-01', validUntil: '2026-11-15', status: 'accepted', lines,
    })
    expect(response.status).toBe(422)
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('allows a sales user to edit draft lines and clear the previous account link', async () => {
    actor.role = 'sales'
    lockedQuote('draft', { currentAccountId: 'CARI-001' })
    expect((await request('PUT', { lines, currentAccountId: null })).status).toBe(200)
    expect(insertMock).toHaveBeenCalledOnce()
  })

  it.each([
    ['sent', { lines }],
    ['sent', { status: 'accepted', customer: 'İkinci firma' }],
    ['accepted', { currentAccountId: null }],
    ['rejected', { note: 'Değişti' }],
    ['expired', { validUntil: '2027-01-01' }],
    ['draft', { status: 'accepted' }],
    ['sent', { status: 'draft' }],
    ['accepted', { status: 'sent' }],
    ['rejected', { status: 'accepted' }],
    ['expired', { status: 'sent' }],
  ])('rejects invalid edits and transitions from %s (%j)', async (status, body) => {
    lockedQuote(status)
    expect((await request('PUT', body)).status).toBe(409)
    expect(updateMock).not.toHaveBeenCalled()
    expect(dbMock.delete).not.toHaveBeenCalled()
    expect(sendMail).not.toHaveBeenCalled()
  })

  it.each(['accepted', 'rejected', 'expired'])('allows a sent quotation to become %s', async status => {
    lockedQuote('sent')
    expect((await request('PUT', { status })).status).toBe(200)
    expect(updateMock).toHaveBeenCalledOnce()
  })

  it('sends one notification without changing the quotation on a duplicate send', async () => {
    const contact = { currentAccountId: 'CARI-001' }
    lockedQuote('draft', contact)
    selectMock.mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [{id: 'CARI-001'}] }) }) })
    selectMock.mockReturnValueOnce({ from: () => ({ where: async () => [{email: 'test@example.org'}] }) })
    expect((await request('PUT', {status: 'sent'})).status).toBe(200)
    lockedQuote('sent', contact)
    selectMock.mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [{id: 'CARI-001'}] }) }) })
    expect((await request('PUT', {status: 'sent'})).status).toBe(200)
    expect(sendMail).toHaveBeenCalledOnce()
    expect(updateMock).toHaveBeenCalledOnce()
  })

  it('rejects an account outside the active tenant', async () => {
    lockedQuote('draft')
    const where = vi.fn((_expression: SQL) => ({ for: async () => [] }))
    selectMock.mockReturnValueOnce({ from: () => ({ where }) })
    expect((await request('PUT', { currentAccountId: 'CARI-002' })).status).toBe(404)
    expect(new PgDialect().sqlToQuery(where.mock.calls[0][0]).params).toEqual(['ten-1', 'CARI-002', true])
    expect(updateMock).not.toHaveBeenCalled()
  })

  it.each([['sales', 403], ['manager', 200], ['admin', 200]] as const)(
    'checks the %s role before deletion', async (role, expected) => {
      actor.role = role
      lockedQuote('draft')
      selectMock.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [] }) }) })
      expect((await request('DELETE')).status).toBe(expected)
      expect(dbMock.delete).toHaveBeenCalledTimes(role === 'sales' ? 0 : 1)
    },
  )
})

describe('POST /api/quotations/:id/convert-to-invoice', () => {
  it('rejects a stale, unrelated or cross-tenant converted invoice link', async () => {
    lockedQuote('accepted', {convertedToInvoiceId: 'FT-100'})
    const where = vi.fn(async (_expression: SQL) => [])
    selectMock.mockReturnValueOnce({ from: () => ({ where }) })
    const response = await appModule.app.request('/api/quotations/TKL-001/convert-to-invoice', {
      method: 'POST', headers: { Authorization: 'Bearer test-token' },
    })
    expect(response.status).toBe(409)
    expect(new PgDialect().sqlToQuery(where.mock.calls[0][0]).params).toEqual(['FT-100', 'ten-1', 'TKL-001'])
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('converts the quotation inside a transaction', async () => {
    selectMock
      .mockImplementationOnce(() => ({
        from: () => ({
          where: () => ({ for: async () => [
            {
              id: 'TKL-001',
              tenantId: 'ten-1',
              currentAccountId: null,
              customer: 'Demo Musteri',
              date: '2026-11-01',
              validUntil: '2026-11-15',
              note: 'test',
              status: 'sent',
            },
          ] }),
        }),
      }))
      .mockImplementationOnce(() => ({
        from: () => ({
          where: () => ({ orderBy: async () => [
            {
              quotationId: 'TKL-001',
              productId: null,
              product: 'Demo Urun',
              quantity: '2',
              unitPrice: '100',
              taxRate: '20',
              lineOrder: 0,
            },
          ] }),
        }),
      }))
      .mockImplementation(() => ({
        from: () => ({
          where: async () => [],
        }),
      }))

    const client = testClient(appModule.app) as any
    const response = await client.api.quotations[':id']['convert-to-invoice'].$post(
      { param: { id: 'TKL-001' } },
      {
        headers: { Authorization: 'Bearer test-token' },
      },
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data?.invoiceId).toMatch(/^FT-/)
    expect(transactionMock).toHaveBeenCalledTimes(1)
    expect(insertMock).toHaveBeenCalled()
    expect(updateMock).toHaveBeenCalled()
  })

  it('returns 404 for a missing quotation', async () => {
    selectMock.mockImplementation(() => ({
      from: () => ({
        where: () => ({ for: async () => [] }),
      }),
    }))

    const client = testClient(appModule.app) as any
    const response = await client.api.quotations[':id']['convert-to-invoice'].$post(
      { param: { id: 'TKL-404' } },
      {
        headers: { Authorization: 'Bearer test-token' },
      },
    )

    expect(response.status).toBe(404)
    expect(transactionMock).toHaveBeenCalledTimes(1)
    expect(insertMock).not.toHaveBeenCalled()
  })
})
