import type { RemoteCallback } from 'drizzle-orm/pg-proxy'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { currentAccountsRoutes } from '../current-accounts'

const query = vi.hoisted(() => vi.fn<RemoteCallback>())
vi.mock('../../db/client', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy')
  const db = drizzle(query)
  return { db: Object.assign(db, { transaction: (run: (tx: typeof db) => unknown) => run(db) }) }
})
vi.mock('isomorphic-dompurify', () => ({ default: { sanitize: (value: string) => value } }))

const app = new Hono()
app.use('*', async (c, next) => {
  c.set('tenantId', 'tenant-1')
  await next()
})
app.route('/current-accounts', currentAccountsRoutes)
const id = 'CARI-001'
const path = '/current-accounts/' + id
const remove = () => app.request(path, { method: 'DELETE' })
function edit(body: unknown) {
  return app.request(path, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] })
})

describe('Active current accounts', () => {
  it('loads balances with the page, including accounts without transactions', async () => {
    query.mockResolvedValueOnce({ rows: [[id], ['CARI-002']] }).mockResolvedValueOnce({ rows: [['2']] })
    const response = await app.request('/current-accounts?limit=2')
    expect(response.status).toBe(200)
    expect(query).toHaveBeenCalledTimes(2)
    const [sql] = query.mock.calls[0]
    expect(sql).toContain('left join "transactions"')
    expect(sql).toContain('"transactions"."tenant_id" = "current_accounts"."tenant_id"')
    expect(sql).toContain('"transactions"."current_account_id" = "current_accounts"."id"')
    expect(sql).toContain('group by "current_accounts"."id"')
  })

  it.each(['page=abc', 'page=1.5', 'limit=0', 'limit=-1'])('rejects invalid pagination %s', async params => {
    expect((await app.request('/current-accounts?' + params)).status).toBe(400)
    expect(query).not.toHaveBeenCalled()
  })

  it.each([
    ['details', () => app.request(path)],
    ['statement', () => app.request(path + '/statement')],
    ['edit', () => edit({ name: 'Yeni ad' })],
    ['deactivation', remove],
  ] as const)('returns 404 for missing or inactive accounts on %s', async (_, request) => {
    const response = await request()
    expect(response.status).toBe(404)
    expect(query).toHaveBeenCalledTimes(1)
    const [sql, params] = query.mock.calls[0]
    expect(sql).toMatch(/where .*"tenant_id" = .*"active" = /)
    expect(params.slice(-3)).toEqual([id, 'tenant-1', true])
  })

  it('scopes the statement to the active account and tenant', async () => {
    query.mockResolvedValueOnce({ rows: [[id]] })
    const response = await app.request(path + '/statement')
    expect(response.status).toBe(200)
    expect(query.mock.calls[1][0]).toContain('from "transactions"')
    expect(query.mock.calls[1][1]).toEqual([id, 'tenant-1'])
  })

  it.each([{ creditLimit: -1 }, { creditLimit: 1.234 }, { name: '  ' }, { email: 'bad' }])(
    'rejects invalid values %o without a write', async body => {
      expect((await edit(body)).status).toBe(400)
      expect(query).not.toHaveBeenCalled()
    },
  )

  it('leaves an omitted credit limit unchanged', async () => {
    query.mockResolvedValueOnce({ rows: [[id]] })
    expect((await edit({ name: 'Yeni ad' })).status).toBe(200)
    expect(query.mock.calls[0][0].split(' where ')[0]).not.toContain('credit_limit')
  })
})

describe('Current account deactivation', () => {
  it('blocks open invoices while holding the account lock', async () => {
    query.mockResolvedValueOnce({ rows: [[id]] }).mockResolvedValueOnce({ rows: [['FAT-1']] })
    const response = await remove()
    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain('faturası')
    expect(query).toHaveBeenCalledTimes(2)
    expect(query.mock.calls[0][0]).toContain('for update')
    expect(query.mock.calls[1][1]).toEqual(['tenant-1', id, 'draft', 'sent', 'overdue', 1])
  })

  it.each(['-0.01', '0.01'])('blocks a nonzero balance of %s', async balance => {
    query.mockResolvedValueOnce({ rows: [[id]] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [[balance]] })
    const response = await remove()
    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain('Bakiyesi')
    expect(query).toHaveBeenCalledTimes(3)
    expect(query.mock.calls[2][1]).toEqual([id, 'tenant-1'])
  })

  it('deactivates only a settled account with no pending invoices', async () => {
    query.mockResolvedValueOnce({ rows: [[id]] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [['0.00']] })
    const response = await remove()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { id, active: false } })
    const [sql, params] = query.mock.calls[3]
    expect(sql).toContain('update "current_accounts" set "active"')
    expect(params[0]).toBe(false)
    expect(params.slice(-3)).toEqual([id, 'tenant-1', true])
  })
})
