import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testClient } from 'hono/testing'

const selectMock = vi.hoisted(() => vi.fn())
const insertMock = vi.hoisted(() => vi.fn())
const updateMock = vi.hoisted(() => vi.fn())
const transactionMock = vi.hoisted(() => vi.fn())

vi.mock('../../db/client', () => ({
  db: {
    select: selectMock,
    insert: insertMock,
    update: updateMock,
    delete: vi.fn(),
    transaction: transactionMock,
  },
}))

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
vi.mock('../../lib/event-bus', () => ({ eventBus: { emit: vi.fn() } }))
vi.mock('../../lib/cache', () => ({
  cached: vi.fn(async (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
  invalidate: vi.fn(),
  tenantCacheKey: vi.fn(
    (prefix: string, tenantId?: string | null, ...parts: Array<string | number | null | undefined>) =>
      [prefix, tenantId ?? 'global', ...parts.map((part) => String(part ?? ''))].join(':'),
  ),
  tenantCachePattern: vi.fn(
    (prefix: string, tenantId?: string | null, suffix = '*') =>
      `${prefix}:${tenantId ?? 'global'}:${suffix}`,
  ),
}))
vi.mock('isomorphic-dompurify', () => ({
  default: {
    sanitize(value: string) {
      return value
    },
  },
}))
vi.mock('../../lib/rules', () => ({
  attachProductStocks: vi.fn(async (items: Array<Record<string, unknown>>) =>
    items.map((item) => ({ ...item, totalStock: 8 })),
  ),
  getProductStock: vi.fn(async () => 8),
  resolveDefaultWarehouseId: vi.fn(async () => 'WH-01'),
}))

let appModule: Awaited<typeof import('../../app')>

beforeAll(async () => {
  appModule = await import('../../app')
})

beforeEach(() => {
  selectMock.mockReset()
  insertMock.mockReset()
  updateMock.mockReset()
  transactionMock.mockReset().mockImplementation(async callback =>
    callback({ select: selectMock, insert: insertMock, update: updateMock }),
  )
  insertMock.mockImplementation(() => ({
    values: () => ({
      returning: async () => [],
    }),
  }))
  selectMock
    .mockImplementationOnce(() => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({ limit: () => ({
            offset: async () => [
              {
                id: 'PRD-001',
                name: 'Demo Urun',
                sku: 'SKU-001',
                barcode: '123',
                categoryId: 'cat-1',
                brand: 'Demo',
                unit: 'Adet',
                costPrice: '80',
                salePrice: '100',
                taxRate: '20',
                reorderPoint: 3,
                status: 'active',
                description: 'test',
                createdAt: new Date('2026-06-22'),
                updatedAt: new Date('2026-06-22'),
              },
            ],
          }) }),
        }),
      }),
    }))
    .mockImplementationOnce(() => ({
      from: () => ({
        where: async () => [{ count: '1' }],
      }),
    }))
    .mockImplementationOnce(() => ({
      from: () => ({
        where: async () => [{ id: 'cat-1', name: 'Elektronik' }],
      }),
    }))
})

describe('GET /api/products', () => {
  it('returns 401 without a token', async () => {
    const client = testClient(appModule.app) as any
    const response = await client.api.products.$get()

    expect(response.status).toBe(401)
  })

  it('returns 200 with a valid token', async () => {
    const client = testClient(appModule.app) as any
    const response = await client.api.products.$get(
      {},
      {
        headers: { Authorization: 'Bearer test-token' },
      },
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toHaveLength(1)
    expect(body.data[0]?.stock).toBe(8)
  })
})

describe('POST /api/products', () => {
  it('generates a sequential id on the server', async () => {
    selectMock.mockReset()
    selectMock
      .mockImplementationOnce(() => ({
        from: () => ({
          where: async () => [],
        }),
      }))
      .mockImplementationOnce(() => ({
        from: () => ({
          where: async () => [],
        }),
      }))
    insertMock.mockImplementation(() => ({
      values: () => ({
        returning: async () => [
          {
            id: 'PRD-TEN1-001',
            tenantId: 'ten-1',
            name: 'Yeni Urun',
            sku: 'SKU-NEW',
          },
        ],
      }),
    }))

    const client = testClient(appModule.app) as any
    const response = await client.api.products.$post(
      {
        json: {
          name: 'Yeni Urun',
          sku: 'SKU-NEW',
          costPrice: 10,
          salePrice: 20,
          taxRate: 20,
          reorderPoint: 0,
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
    expect(body.data?.id).toBe('PRD-TEN1-001')
    expect(body.data?.id).not.toMatch(/^PRD-\d{13}$/)
  })
})

describe('PUT /api/products/:id', () => {
  it('returns 404 for a missing product', async () => {
    selectMock.mockReset().mockReturnValueOnce({
      from: () => ({ where: () => ({ for: async () => [] }) }),
    })

    const client = testClient(appModule.app) as any
    const response = await client.api.products[':id'].$put(
      {
        param: { id: 'PRD-404' },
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
  })
})

describe('DELETE /api/products/:id', () => {
  it('returns 404 for a missing product', async () => {
    selectMock.mockReset()
    selectMock.mockImplementation(() => ({
      from: () => ({
        where: async () => [],
      }),
    }))

    const client = testClient(appModule.app) as any
    const response = await client.api.products[':id'].$delete(
      { param: { id: 'PRD-404' } },
      {
        headers: { Authorization: 'Bearer test-token' },
      },
    )

    expect(response.status).toBe(404)
  })
})

describe('Product card and inventory changes', () => {
  const headers = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }
  const product = { id: 'PRD-001', name: 'Kalem', sku: 'KLM', costPrice: '3.25', reorderPoint: 1 }
  const save = (body: unknown) => appModule.app.request('/api/products/PRD-001', {
    method: 'PUT', headers, body: JSON.stringify(body),
  })
  const create = (fields: object) => appModule.app.request('/api/products', {
    method: 'POST', headers, body: JSON.stringify({ name: product.name, sku: product.sku, ...fields }),
  })
  function mockExistingProduct(total = '8.1', available = '4.1') {
    selectMock.mockReset().mockReturnValueOnce({
      from: () => ({ where: () => ({ for: async () => [product] }) }),
    }).mockReturnValueOnce({
      from: () => ({ where: async () => [{ total, available }] }),
    })
    const set = vi.fn(() => ({ where: () => ({ returning: async () => [product] }) }))
    updateMock.mockReturnValue({ set })
    return set
  }
  it('writes opening stock together with its product', async () => {
    selectMock.mockReset().mockReturnValue({ from: () => ({ where: async () => [] }) })
    const values = vi.fn(() => ({ returning: async () => [product] }))
    insertMock.mockReturnValue({ values })
    expect((await create({ openingStock: 2.25, costPrice: 3.25 })).status).toBe(201)
    expect(transactionMock).toHaveBeenCalledTimes(1)
    expect(values).toHaveBeenNthCalledWith(2, expect.objectContaining({
      productId: product.id, warehouseId: 'WH-01', qty: '2.25', type: 'in', unitCost: '3.25',
    }))
  })

  it.each([
    { openingStock: -1 }, { openingStock: 0.0001 }, { openingStock: true },
    { salePrice: 5.005 }, { reorderPoint: 2147483648 }, { status: 'unsupported' },
  ])('rejects invalid product values %o', async (fields) => {
    expect((await create(fields)).status).toBe(400)
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('keeps fields omitted by an archive update unchanged', async () => {
    const set = mockExistingProduct()
    expect((await save({ status: 'archived' })).status).toBe(200)
    expect(set).toHaveBeenCalledWith(expect.objectContaining({
      status: 'archived', costPrice: undefined, salePrice: undefined, unit: undefined,
      taxRate: undefined, reorderPoint: undefined,
    }))
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('updates stock at database precision in the same transaction', async () => {
    mockExistingProduct()
    const values = vi.fn()
    insertMock.mockReturnValue({ values })
    const response = await save({ stockAdjustment: { expectedStock: 8.1, newStock: 7.9 } })
    expect(response.status).toBe(200)
    expect(transactionMock).toHaveBeenCalledTimes(1)
    expect(values).toHaveBeenCalledWith(expect.objectContaining({
      productId: product.id, warehouseId: 'WH-01', qty: '0.2', type: 'out',
    }))
  })

  it.each([[9, 7, 409], [8.1, 3, 422]])(
    'rejects stale or overdrawn edits without updating the card', async (expectedStock, newStock, code) => {
      mockExistingProduct()
      expect((await save({ name: 'Kalem 2', stockAdjustment: { expectedStock, newStock } })).status).toBe(code)
      expect(updateMock).not.toHaveBeenCalled()
      expect(insertMock).not.toHaveBeenCalled()
    },
  )
})
