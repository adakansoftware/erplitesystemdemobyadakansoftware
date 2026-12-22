import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const selectMock = vi.hoisted(() => vi.fn())
const insertMock = vi.hoisted(() => vi.fn())
const updateMock = vi.hoisted(() => vi.fn())
const transactionMock = vi.hoisted(() => vi.fn())
const createStockInMock = vi.hoisted(() => vi.fn())
const emitMock = vi.hoisted(() => vi.fn())

const dbMock = {
  select: selectMock,
  insert: insertMock,
  update: updateMock,
  delete: vi.fn(),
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

      c.set('user', { id: 'usr-1', role: 'admin', tenantId: 'ten-1' })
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
  tenantCachePattern: vi.fn(
    (prefix: string, tenantId?: string | null, suffix = '*') =>
      `${prefix}:${tenantId ?? 'global'}:${suffix}`,
  ),
}))
vi.mock('../../lib/event-bus', () => ({ eventBus: { emit: emitMock } }))
vi.mock('../../lib/rules', () => ({
  createStockInForPurchaseOrder: createStockInMock,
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
  selectMock.mockReset()
  insertMock.mockReset()
  emitMock.mockReset()
  updateMock.mockReset()
  transactionMock.mockReset()
  createStockInMock.mockReset()
  updateMock.mockImplementation(() => ({ set: () => ({ where: async () => undefined }) }))
  transactionMock.mockImplementation(async (fn: (tx: typeof dbMock) => Promise<unknown>) =>
    fn(dbMock),
  )
})

const order = { id: 'SPA-001', tenantId: 'ten-1', warehouseId: 'WH-01', status: 'ordered' }
const line = { id: 'PL-1', purchaseOrderId: order.id, productId: 'PRD-001', unitPrice: '6.80', quantity: '10', receivedQty: '0' }
const headers = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }

function lockOrder(status?: string) {
  const lock = vi.fn(async () => status ? [{ ...order, status }] : [])
  selectMock.mockReturnValueOnce({ from: () => ({ where: () => ({ for: lock }) }) })
  return lock
}

function selectRows(rows: unknown[]) {
  selectMock.mockReturnValueOnce({ from: () => ({ where: async () => rows }) })
}

function receive(lines: Array<{ lineId: string; receivedQty: number }>) {
  return appModule.app.request('/api/purchase-orders/SPA-001/receive', {
    method: 'POST', headers, body: JSON.stringify({ lines }),
  })
}

describe('POST /api/purchase-orders/:id/receive', () => {
  it('locks the order and creates stock movements inside the transaction', async () => {
    const lock = lockOrder('ordered')
    selectRows([line])
    const response = await receive([{ lineId: line.id, receivedQty: 10 }])
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ data: { status: 'received' } })
    expect(lock).toHaveBeenCalledWith('update')
    expect(transactionMock).toHaveBeenCalledTimes(1)
    expect(transactionMock).toHaveBeenCalledBefore(lock)
    expect(createStockInMock).toHaveBeenCalledWith(
      { id: order.id, warehouseId: 'WH-01', tenantId: 'ten-1' },
      [{ productId: line.productId, unitPrice: '6.80', receivedQty: 10 }], 'usr-1', dbMock,
    )
    expect(emitMock).toHaveBeenCalledTimes(1)
  })

  it('returns 404 when the order was not found under lock', async () => {
    lockOrder()
    expect((await receive([])).status).toBe(404)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it('adds only the change in a cumulative delivery, rounded to stock units', async () => {
    lockOrder('partial')
    selectRows([{ ...line, receivedQty: '0.1' }])
    expect((await receive([{lineId:line.id,receivedQty:0.3}])).status).toBe(200)
    expect(createStockInMock.mock.calls[0][1]).toEqual([
      { productId:line.productId, unitPrice:'6.80', receivedQty:0.2 },
    ])
  })

  it('preserves omitted lines and makes retrying a cumulative receipt idempotent', async () => {
    const pending = { ...line, id: 'PL-2' }
    const payload = [{ lineId: line.id, receivedQty: 10 }]
    lockOrder('ordered')
    selectRows([line, pending])
    expect(await (await receive(payload)).json()).toMatchObject({ data: { status: 'partial' } })
    lockOrder('partial')
    selectRows([{ ...line, receivedQty: '10' }, pending])
    expect(await (await receive(payload)).json()).toMatchObject({ data: { status: 'partial' } })
    expect(createStockInMock).toHaveBeenCalledTimes(1)
    expect(emitMock).toHaveBeenCalledTimes(1)
    expect(updateMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    { name: 'empty', lines: [], code: 422 },
    { name: 'duplicate', lines: [5, 6], code: 422 },
    { name: 'stale', lines: [2], code: 409 },
    { name: 'over-delivered', lines: [11], code: 422 },
    { name: 'negative', lines: [-1], code: 400 },
    { name: 'over-precision', lines: [4.0001], code: 400 },
  ])('rejects $name quantities without writing stock', async ({ lines, code }) => {
    lockOrder('partial')
    selectRows([{ ...line, receivedQty: '3' }])
    const response = await receive(lines.map(receivedQty => ({ lineId: line.id, receivedQty })))
    expect(response.status).toBe(code)
    expect(updateMock).not.toHaveBeenCalled()
    expect(createStockInMock).not.toHaveBeenCalled()
    expect(emitMock).not.toHaveBeenCalled()
  })

  it('rejects cancelled orders, unrelated lines and all-zero initial receipts', async () => {
    lockOrder('cancelled')
    expect((await receive([{ lineId: line.id, receivedQty: 1 }])).status).toBe(409)
    lockOrder('ordered')
    selectRows([line])
    expect((await receive([{ lineId: 'missing', receivedQty: 1 }])).status).toBe(404)
    lockOrder('ordered')
    selectRows([line])
    expect((await receive([{ lineId: line.id, receivedQty: 0 }])).status).toBe(422)
    expect(updateMock).not.toHaveBeenCalled()
  })
})

describe('Purchase order creation and status changes', () => {
  const input = {
    supplier: 'Demo', orderDate: '2026-12-13', status: 'received',
    lines: [{ productId: line.productId, product: 'Ürün', quantity: 3.5, unitPrice: 50 }],
  }
  it('creates a received order with lines and matching stock in one transaction', async () => {
    selectRows([{ id: line.productId }])
    selectRows([])
    const values = vi.fn()
    insertMock.mockReturnValue({ values })
    const response = await appModule.app.request('/api/purchase-orders', {
      method: 'POST', headers, body: JSON.stringify(input),
    })
    expect(response.status).toBe(201)
    const { data } = await response.json()
    expect(transactionMock).toHaveBeenCalledTimes(1)
    expect(values).toHaveBeenNthCalledWith(2, [expect.objectContaining({
      purchaseOrderId: data.id, receivedQty: '3.5',
    })])
    expect(createStockInMock).toHaveBeenCalledWith(
      expect.objectContaining({id:data.id,tenantId:'ten-1'}),
      [expect.objectContaining({productId:line.productId,receivedQty:3.5})], 'usr-1', dbMock,
    )
  })

  it('rejects inconsistent status and quantity before inserting the order', async () => {
    const response = await appModule.app.request('/api/purchase-orders', {
      method: 'POST', headers, body: JSON.stringify({ ...input, status: 'partial' }),
    })
    expect(response.status).toBe(422)
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('rejects delivery dates before the order date', async () => {
    const response = await appModule.app.request('/api/purchase-orders', {
      method:'POST', headers, body:JSON.stringify({ ...input, expectedDate:'2026-12-12' }),
    })
    expect(response.status).toBe(422)
    expect(insertMock).not.toHaveBeenCalled()
  })

  it.each([['ordered', 'received'], ['partial', 'cancelled'], ['received', 'draft'], ['cancelled', 'ordered']])(
    'does not allow direct status overrides from %s to %s', async (from, status) => {
      lockOrder(from)
      const response = await appModule.app.request('/api/purchase-orders/SPA-001/status', {
        method: 'PUT', headers, body: JSON.stringify({ status }),
      })
      expect(response.status).toBe(409)
      expect(updateMock).not.toHaveBeenCalled()
    },
  )
})
