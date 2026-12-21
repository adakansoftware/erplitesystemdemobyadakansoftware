import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stockRoutes } from '../stock'

const transaction = vi.hoisted(() => vi.fn())
const select = vi.fn()
const insert = vi.fn()
const values = vi.fn()

vi.mock('../../db/client', () => ({ db: { transaction } }))
vi.mock('../../lib/cache', () => ({ invalidate: vi.fn(), tenantCachePattern: vi.fn() }))
vi.mock('../../lib/event-bus', () => ({ eventBus: { emit: vi.fn() } }))
vi.mock('../../lib/rules', () => ({
  getProductStock: vi.fn(async () => 2),
  resolveDefaultWarehouseId: vi.fn(async () => 'WH-01'),
}))
vi.mock('isomorphic-dompurify', () => ({ default: { sanitize: (value: string) => value } }))

const app = new Hono()
app.use('*', async (c, next) => {
  c.set('tenantId', 'ten-1')
  c.set('user', { id: 'usr-1', tenantId: 'ten-1', role: 'manager' })
  await next()
})
app.route('/stock', stockRoutes)
const transfer = {
  productId: 'PRD-001', type: 'transfer', warehouseId: 'WH-01', destinationWarehouseId: 'WH-02', qty: 2.125,
}
function move(body: unknown) {
  return app.request('/stock/movements', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  transaction.mockReset().mockImplementation(async callback => callback({ select, insert }))
  select.mockReset()
  insert.mockReset().mockReturnValue({ values })
  values.mockReset().mockImplementation(rows => ({ returning: async () => Array.isArray(rows) ? rows : [rows] }))
})

function arrangeStock(warehouses: string[], available: string) {
  const lock = vi.fn(async () => [{ id: transfer.productId, reorderPoint: 1 }])
  select.mockReturnValueOnce({ from: () => ({ where: () => ({ for: lock }) }) })
    .mockReturnValueOnce({ from: () => ({ where: async () => warehouses.map(id => ({ id })) }) })
    .mockReturnValueOnce({ from: () => ({ where: async () => [{ total: '100', available }] }) })
  return lock
}

describe('Stock movements', () => {
  it('writes both transfer legs in one insert under a product lock', async () => {
    const lock = arrangeStock(['WH-01', 'WH-02'], '2.125')
    const response = await move(transfer)
    expect(response.status).toBe(201)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(lock).toHaveBeenCalledWith('update')
    expect(lock).toHaveBeenCalledBefore(insert)
    expect(insert).toHaveBeenCalledTimes(1)
    const [source, destination] = values.mock.calls[0][0]
    expect(source).toMatchObject({ type: 'transfer', warehouseId: 'WH-01', qty: '-2.125' })
    expect(destination).toMatchObject({ type: 'transfer', warehouseId: 'WH-02', qty: '2.125' })
    expect(source.relatedDocId).toBeTruthy()
    expect(source.relatedDocId).toBe(destination.relatedDocId)
  })

  it('rejects a missing destination without debiting the source', async () => {
    arrangeStock(['WH-01'], '3')
    expect((await move(transfer)).status).toBe(404)
    expect(insert).not.toHaveBeenCalled()
  })

  it.each(['transfer', 'out', 'adjustment'])('checks warehouse balance for %s', async type => {
    arrangeStock(type === 'transfer' ? ['WH-01', 'WH-02'] : ['WH-01'], '2.124')
    const response = await move({
      ...transfer, type,
      qty: type === 'adjustment' ? -transfer.qty : transfer.qty,
      destinationWarehouseId: type === 'transfer' ? 'WH-02' : undefined,
    })
    expect(response.status).toBe(422)
    expect(insert).not.toHaveBeenCalled()
  })

  it.each([
    { change: { destinationWarehouseId: 'WH-01' }, status: 422 },
    { change: { destinationWarehouseId: undefined }, status: 422 },
    { change: { qty: -1 }, status: 422 },
    { change: { type: 'in' }, status: 422 },
    { change: { qty: 0 }, status: 400 },
    { change: { qty: 1.2345 }, status: 400 },
    { change: { qty: 1_000_000_000_000 }, status: 400 },
    { change: { unitCost: -1 }, status: 400 },
  ])('rejects invalid transfer fields $change before writing', async ({ change, status }) => {
    expect((await move({ ...transfer, ...change })).status).toBe(status)
    expect(transaction).not.toHaveBeenCalled()
  })
})
