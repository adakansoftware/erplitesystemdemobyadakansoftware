import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testClient } from 'hono/testing'
import { PgDialect } from 'drizzle-orm/pg-core'

const selectMock = vi.hoisted(() => vi.fn())
const insertMock = vi.hoisted(() => vi.fn())
const updateValues = vi.fn()
const updateWhere = vi.fn()
const insertedValues = vi.fn()
const mockRole = vi.hoisted(() => ({ role: 'admin' }))

const dbMock = {
  select: selectMock,
  insert: insertMock,
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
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

      c.set('user', { id: 'usr-1', role: mockRole.role, tenantId: 'ten-1' })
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
vi.mock('../../lib/cache', () => ({
  cached: vi.fn(async (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
  invalidate: vi.fn(),
}))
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
  mockRole.role = 'admin'
  selectMock.mockReset()
  selectMock.mockReturnValue({ from: () => ({ where: async () => [] }) })
  insertMock.mockReset()
  insertedValues.mockReset().mockImplementation((row) => ({ returning: async () => [row] }))
  insertMock.mockReturnValue({ values: insertedValues })
  dbMock.update.mockReset().mockReturnValue({ set: updateValues })
  updateValues.mockReset().mockReturnValue({ where: updateWhere })
  updateWhere.mockReset().mockReturnValue({ returning: async () => [] })
  dbMock.delete.mockReset()
})

function request(path: string, method: string, body?: unknown) {
  return appModule.app.request('/api/crm/' + path, {
    method,
    headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

describe('POST /api/crm/tasks', () => {
  it('generates the id on the server and returns the inserted row', async () => {
    selectMock.mockImplementation(() => ({
      from: () => ({
        where: async () => [{ id: 'TK-401' }],
      }),
    }))
    insertMock.mockImplementation(() => ({
      values: () => ({
        returning: async () => [
          {
            id: 'TK-TEN1-002',
            tenantId: 'ten-1',
            title: 'Yeni gorev',
            priority: 'medium',
            done: false,
          },
        ],
      }),
    }))

    const client = testClient(appModule.app) as any
    const response = await client.api.crm.tasks.$post(
      {
        json: {
          title: 'Yeni gorev',
          priority: 'medium',
          done: false,
        },
      },
      {
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      },
    )

    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.data?.id).toBe('TK-TEN1-002')
    expect(body.data?.title).toBe('Yeni gorev')
  })

  it('returns 404 when updating a missing lead', async () => {

    const client = testClient(appModule.app) as any
    const response = await client.api.crm.leads[':id'].$put(
      {
        param: { id: 'LD-404' },
        json: { name: 'Yok' },
      },
      {
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      },
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'Lead not found' })
  })

  it('returns 404 when toggling a missing task', async () => {

    const client = testClient(appModule.app) as any
    const response = await client.api.crm.tasks[':id'].toggle.$patch(
      { param: { id: 'TK-404' } },
      {
        headers: { Authorization: 'Bearer test-token' },
      },
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'Task not found' })
  })
})

describe('CRM mutations', () => {
  it.each([
    ['leads', { name: '  ' }],
    ['leads', { name: 'Ada', status: 'invalid' }],
    ['leads', { name: 'Ada', email: 'invalid' }],
    ['leads', { name: 'Ada', value: -1 }],
    ['deals', { title: 'Sipariş', stage: 'invalid' }],
    ['deals', { title: 'Sipariş', value: 0.001 }],
    ['deals', { title: 'Sipariş', closeDate: '2026-02-29' }],
    ['tasks', { title: 'Ara', due: '2026-13-01' }],
    ['tasks', { title: 'Ara', priority: 'invalid' }],
    ['tasks', { title: 'Ara', relatedId: 'LD-001' }],
    ['tasks', { title: 'Ara', assignedTo: 'invalid' }],
  ])('rejects invalid %s fields without inserting', async (path, data) => {
    expect((await request(path, 'POST', data)).status).toBe(400)
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('accepts sales leads, using the current tenant and creation defaults', async () => {
    mockRole.role = 'sales'
    const result = await request('leads', 'POST', { name: '  Ada  ', tenantId: 'ten-2', value: '125.25' })
    expect(result.status).toBe(201)
    expect(insertedValues).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Ada', tenantId: 'ten-1', status: 'new', value: '125.25',
    }))
  })

  it('only changes the requested deal stage, retaining the amount', async () => {
    mockRole.role = 'sales'
    updateWhere.mockReturnValueOnce({ returning: async () => [{ id: 'DL-101' }] })
    expect((await request('deals/DL-101', 'PUT', { stage: 'won' })).status).toBe(200)
    expect(updateValues).toHaveBeenCalledWith({ stage: 'won', updatedAt: expect.any(Date) })
    expect(new PgDialect().sqlToQuery(updateWhere.mock.calls[0][0]).params).toEqual(['DL-101', 'ten-1'])
  })

  it('uses null for an optional date and keeps completion timestamps consistent', async () => {
    expect((await request('tasks', 'POST', { title: 'Ara', due: '', done: true })).status).toBe(201)
    expect(insertedValues).toHaveBeenCalledWith(expect.objectContaining({
      due: null, done: true, doneAt: expect.any(Date), priority: 'medium',
    }))
    updateWhere.mockReturnValueOnce({ returning: async () => [{ id: 'TK-1' }] })
    expect((await request('tasks/TK-1', 'PUT', { done: false })).status).toBe(200)
    expect(updateValues).toHaveBeenCalledWith({ done: false, doneAt: null, updatedAt: expect.any(Date) })
    expect((await request('tasks/TK-1', 'PUT', { relatedType: 'lead' })).status).toBe(400)
  })

  it.each([
    ['deals', { currentAccountId: 'CA-1' }],
    ['tasks', { assignedTo: '92a9bb1a-3086-4566-820f-aa070ab9ea34' }],
    ['tasks', { relatedType: 'lead', relatedId: 'LD-2' }],
    ['tasks', { relatedType: 'invoice', relatedId: 'FT-12345678-2026-0001' }],
    ['tasks', { relatedType: 'quotation', relatedId: 'TKL-12345678-2026-0001' }],
  ])('checks references inside the tenant before updating %s', async (path, data) => {
    const where = vi.fn(async (_predicate: unknown) => [])
    selectMock.mockReturnValueOnce({ from: () => ({ where }) })
    expect((await request(path + '/row-1', 'PUT', data)).status).toBe(404)
    expect(new PgDialect().sqlToQuery(where.mock.calls[0][0] as any).params).toContain('ten-1')
    expect(dbMock.update).not.toHaveBeenCalled()
  })

  it('allows task completion but limits deletion to managers and admins', async () => {
    mockRole.role = 'sales'
    updateWhere.mockReturnValueOnce({ returning: async () => [{ id: 'TK-1', done: true }] })
    const result = await request('tasks/TK-1/toggle', 'PATCH')
    expect(await result.json()).toMatchObject({ data: { id: 'TK-1', done: true } })
    expect(new PgDialect().sqlToQuery(updateWhere.mock.calls[0][0]).params).toEqual(['TK-1', 'ten-1'])
    expect((await request('tasks/TK-1', 'DELETE')).status).toBe(403)
    expect((await request('leads/LD-1', 'DELETE')).status).toBe(403)
    expect(dbMock.delete).not.toHaveBeenCalled()
    mockRole.role = 'manager'
    dbMock.delete.mockReturnValueOnce({ where: () => ({ returning: async () => [{ id: 'TK-1' }] }) })
    expect((await request('tasks/TK-1', 'DELETE')).status).toBe(200)
  })
})
