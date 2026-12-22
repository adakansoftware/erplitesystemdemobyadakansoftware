import { DatabaseSync } from 'node:sqlite'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { productCategories, products, stockMovements } from '../../db/schema'
import { attachProductStocks } from '../../lib/rules'
import { stockRoutes } from '../stock'

const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/client', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy')
  return { db: drizzle(query) }
})
vi.mock('../../lib/cache', () => ({
  tenantCacheKey: vi.fn(),
  cached: (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
}))
vi.mock('isomorphic-dompurify', () => ({ default: { sanitize: (value: string) => value } }))

let memory: DatabaseSync
beforeEach(() => {
  // Execute the generated aggregates locally, without a PostgreSQL connection.
  memory = new DatabaseSync(':memory:')
  for (const table of [products, productCategories, stockMovements]) {
    const columns = Object.values(getTableColumns(table)).map(column => `"${column.name}"`)
    memory.exec(`create table "${getTableName(table)}" (${columns.join(', ')})`)
  }
  memory.exec(`
    insert into products (id, tenant_id, category_id, cost_price)
      values ('A', 'one', 'cat', '3.50'), ('B', 'one', null, '0'), ('C', 'two', null, '0');
    insert into product_categories (id, tenant_id, name) values ('cat', 'one', 'Kitap');
    insert into stock_movements (product_id, tenant_id, type, qty) values
      ('A', 'one', 'in', 10), ('A', 'one', 'out', 2.125), ('A', 'one', 'adjustment', -1),
      ('A', 'one', 'transfer', -3), ('A', 'one', 'transfer', 3),
      ('A', 'two', 'in', 200), ('B', 'two', 'in', 300), ('C', 'two', 'in', 4);
  `)
  query.mockReset().mockImplementation(async (sql: string, params: string[]) => {
    const statement = memory.prepare(sql.replace(/\$\d+/g, '?'))
    statement.setReturnArrays(true)
    return { rows: statement.all(...params) }
  })
})
afterEach(() => memory.close())

describe('Product stock batches', () => {
  it('preserves order, isolated tenant balances and zero stock with one query', async () => {
    const rows = await attachProductStocks([
      { id: 'C', tenantId: 'two' }, { id: 'B', tenantId: 'one' }, { id: 'A', tenantId: 'one' },
    ])
    expect(rows.map(item => item.totalStock)).toEqual([4, 0, 6.875])
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('skips the query for empty product pages', async () => {
    expect(await attachProductStocks([])).toEqual([])
    expect(query).not.toHaveBeenCalled()
  })

  it('keeps unassigned stock separate even for identical product IDs', async () => {
    memory.exec("insert into stock_movements (product_id, tenant_id, type, qty) values ('A', null, 'in', 5)")
    const rows = await attachProductStocks([
      { id: 'A', tenantId: null }, { id: 'A', tenantId: 'one' }, { id: 'A', tenantId: 'two' },
    ])
    expect(rows.map(item => item.totalStock)).toEqual([5, 6.875, 200])
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('uses one stock query for both summary quantities across all products', async () => {
    const app = new Hono()
    app.use('*', async (c, next) => {
      c.set('tenantId', 'one')
      await next()
    })
    app.route('/stock', stockRoutes)
    const response = await app.request('/stock/summary')
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data).toHaveLength(2)
    expect(data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'A', category: 'Kitap', supplierPrice: 3.5, stock: 6.875, totalStock: 6.875 }),
      expect.objectContaining({ id: 'B', category: '', stock: 0, totalStock: 0 }),
    ]))
    expect(query).toHaveBeenCalledTimes(3)
  })
})
