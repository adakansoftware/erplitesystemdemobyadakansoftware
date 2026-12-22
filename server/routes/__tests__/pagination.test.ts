import type { RemoteCallback } from 'drizzle-orm/pg-proxy'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crmRoutes } from '../crm'
import { currentAccountsRoutes } from '../current-accounts'
import { financeRoutes } from '../finance'
import { invoicesRoutes } from '../invoices'
import { productsRoutes } from '../products'
import { purchaseOrdersRoutes } from '../purchase-orders'
import { quotationsRoutes } from '../quotations'
import { usersRoutes } from '../users'

const query = vi.hoisted(() => vi.fn<RemoteCallback>())
vi.mock('../../db/client', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy')
  return { db: drizzle(query) }
})
vi.mock('../../lib/cache', () => ({
  tenantCacheKey: () => 'unused',
  cached: (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
}))
vi.mock('isomorphic-dompurify', () => ({ default: { sanitize: (value: string) => value } }))

const app = new Hono()
app.use('*', async (c, next) => {
  c.set('tenantId', 'tenant-1')
  c.set('user', { role: 'admin', tenantId: 'tenant-1' })
  await next()
})
app.route('/crm', crmRoutes)
app.route('/current-accounts', currentAccountsRoutes)
app.route('/finance', financeRoutes)
app.route('/invoices', invoicesRoutes)
app.route('/products', productsRoutes)
app.route('/purchase-orders', purchaseOrdersRoutes)
app.route('/quotations', quotationsRoutes)
app.route('/users', usersRoutes)

beforeEach(() => {
  query.mockReset().mockImplementation(async sql => ({ rows: sql.includes('count(*)') ? [['241']] : [] }))
})

const lists = [
  '/current-accounts', '/finance/transactions', '/invoices', '/products', '/purchase-orders', '/quotations', '/users',
  '/crm/leads', '/crm/companies', '/crm/contacts', '/crm/deals', '/crm/tasks',
]

describe.each(lists)('%s pagination', path => {
  it('rejects invalid values before querying the database', async () => {
    for (const params of [
      'page=', 'limit=', 'page=0', 'limit=0', 'page=-1', 'limit=-1', 'page=abc', 'limit=abc',
      'page=1.5', 'limit=100.5', 'limit=Infinity', 'page=1e2', 'limit=0x10', 'page=%203',
      'page=1&page=2', 'limit=1&limit=0', 'page=21474838&limit=100',
    ]) {
      const response = await app.request(path + '?' + params)
      expect(response.status, params).toBe(400)
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('defaults to the first 50 items', async () => {
    const response = await app.request(path)
    expect(response.status).toBe(200)
    expect((await response.json()).meta).toEqual({ page: 1, limit: 50, total: 241, pages: 5 })
  })

  it('uses the capped limit for offsets and orders ties by id', async () => {
    const response = await app.request(path + '?page=3&limit=250')
    expect(response.status).toBe(200)
    expect((await response.json()).meta).toEqual({ page: 3, limit: 100, total: 241, pages: 3 })
    const [sql, args] = query.mock.calls.find(([sql]) => sql.includes(' limit '))!
    expect(args.slice(-2)).toEqual([100, 200])
    expect(sql).toMatch(/order by .*"id"(?: asc| desc)? limit /)
    if (path === '/quotations') expect(sql).toMatch(/order by .*"date" desc, .*"id" desc limit /)
  })
})
