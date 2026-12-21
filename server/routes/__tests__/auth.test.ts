import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testClient } from 'hono/testing'
import { hashPassword } from '../../lib/auth'

const selectWhereMock = vi.hoisted(() => vi.fn())
const insertValuesMock = vi.hoisted(() => vi.fn())
const updateWhereMock = vi.hoisted(() => vi.fn())
const lockedUser = vi.hoisted(() => vi.fn())

vi.mock('../../db/client', () => ({
  db: {
    transaction: (callback: (tx: unknown) => Promise<unknown>) => callback({
      select: () => ({ from: () => ({ where: () => ({ for: lockedUser }) }) }),
      insert: () => ({ values: insertValuesMock }),
    }),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: selectWhereMock,
      })),
    })),
    insert: vi.fn(() => ({
      values: insertValuesMock,
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: updateWhereMock,
      })),
    })),
    delete: vi.fn(),
  },
}))

vi.mock('../../lib/audit', () => ({ audit: vi.fn() }))
vi.mock('isomorphic-dompurify', () => ({
  default: {
    sanitize(value: string) {
      return value
    },
  },
}))

let appModule: Awaited<typeof import('../../app')>

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  appModule = await import('../../app')
})

beforeEach(async () => {
  const passwordHash = await hashPassword('demo123')

  selectWhereMock.mockReset()
  insertValuesMock.mockReset()
  lockedUser.mockReset().mockResolvedValue([{ id: 'usr-1' }])
  updateWhereMock.mockReset()

  selectWhereMock
    .mockResolvedValueOnce([
      {
        id: 'ten-1',
        slug: 'demo',
        name: 'Demo Tenant',
        active: true,
      },
    ])
    .mockResolvedValueOnce([
      {
        id: 'usr-1',
        tenantId: 'ten-1',
        name: 'Demo Admin',
        email: 'admin@demo.com',
        role: 'admin',
        active: true,
        passwordHash,
      },
    ])
    .mockResolvedValueOnce([
      {
        id: 'rt-1',
        userId: 'usr-1',
        token: 'refresh-token-1',
        revoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    ])
    .mockResolvedValueOnce([
      {
        id: 'usr-1',
        tenantId: 'ten-1',
        name: 'Demo Admin',
        email: 'admin@demo.com',
        role: 'admin',
        active: true,
        passwordHash,
      },
    ])

  selectWhereMock.mockResolvedValueOnce([{active:true}])
  insertValuesMock.mockResolvedValue([])
  updateWhereMock.mockReturnValue({ returning: async () => [{id:'next'}] })
})

describe('auth routes', () => {
  it('does not issue a session if the account changed during login', async () => {
    lockedUser.mockResolvedValueOnce([])
    const response = await appModule.app.request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantSlug: 'demo', email: 'admin@demo.com', password: 'demo123' }),
    })
    expect(response.status).toBe(401)
    expect(response.headers.has('set-cookie')).toBe(false)
    expect(insertValuesMock).not.toHaveBeenCalled()
  })

  it('supports login, refresh, and logout', async () => {
    const client = testClient(appModule.app) as any

    const loginResponse = await client.api.auth.login.$post({
      json: { tenantSlug: 'demo', email: 'admin@demo.com', password: 'demo123' },
    })

    expect(loginResponse.status).toBe(200)
    const loginBody = await loginResponse.json()
    expect(loginBody.data.user.email).toBe('admin@demo.com')
    expect(loginBody.data.token).toBeTypeOf('string')

    const raw = loginResponse.headers.get('set-cookie').match(/erp_refresh_token=([^;]+)/)[1]
    expect(insertValuesMock.mock.calls[0][0].token).not.toBe(raw)
    const refreshResponse = await client.api.auth.refresh.$post(
      {},
      {
        headers: { 'x-refresh-token': 'refresh-token-1' },
      },
    )

    expect(refreshResponse.status).toBe(200)
    const refreshBody = await refreshResponse.json()
    expect(refreshBody.data.token).toBeTypeOf('string')

    const logoutResponse = await client.api.auth.logout.$post(
      {},
      {
        headers: {
          'x-refresh-token': 'refresh-token-1',
          Cookie: `erp_token=${loginBody.data.token}`,
        },
      },
    )

    expect(logoutResponse.status).toBe(200)
    expect(updateWhereMock).toHaveBeenCalled()
  })
})
