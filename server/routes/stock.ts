import { Hono } from 'hono'
import { and, eq, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { productCategories, products, stockMovements, users, warehouses } from '../db/schema'
import { cached, invalidate, tenantCacheKey, tenantCachePattern } from '../lib/cache'
import { eventBus } from '../lib/event-bus'
import { insertWithGeneratedId, nextSequenceId } from '../lib/ids'
import { getProductStock, resolveDefaultWarehouseId } from '../lib/rules'
import { created, fail, ok } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const movementSchema = z.object({
  productId: z.string(),
  barcode: z.string().trim().min(1).max(50).optional(),
  warehouseId: z.string().optional().nullable(),
  type: z.enum(['in', 'out', 'transfer', 'adjustment']),
  qty: z.coerce.number().refine((value) => value !== 0, 'Qty must not be zero'),
  note: z.string().optional().nullable(),
  unitCost: z.coerce.number().optional(),
})

const warehouseSchema = z.object({
  name: z.string().min(2),
  location: z.string().optional().nullable(),
  manager: z.string().optional().nullable(),
  capacity: z.coerce.number().optional(),
})

export const stockRoutes = new Hono()

stockRoutes.get('/movements', async (c) => {
  const tenantId = c.get('tenantId')
  const productId = c.req.query('productId')
  const warehouseId = c.req.query('warehouseId')
  const type = c.req.query('type')

  const filters: SQL[] = [
    tenantId ? eq(stockMovements.tenantId, tenantId) : undefined,
    productId ? eq(stockMovements.productId, productId) : undefined,
    warehouseId ? eq(stockMovements.warehouseId, warehouseId) : undefined,
    type ? eq(stockMovements.type, type) : undefined,
  ].filter((filter): filter is SQL => filter !== undefined)

  const result = await db
    .select()
    .from(stockMovements)
    .where(filters.length ? and(...filters) : undefined)
  const [productItems, warehouseItems, userItems] = await Promise.all([
    db.select().from(products).where(tenantId ? eq(products.tenantId, tenantId) : undefined),
    db.select().from(warehouses).where(tenantId ? eq(warehouses.tenantId, tenantId) : undefined),
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(tenantId ? eq(users.tenantId, tenantId) : undefined),
  ])
  const productMap = new Map(productItems.map((product) => [product.id, product]))
  const warehouseMap = new Map(warehouseItems.map((warehouse) => [warehouse.id, warehouse.name]))
  const userMap = new Map(userItems.map((user) => [user.id, user.name]))

  return ok(
    c,
    result.map((movement) => {
      const product = productMap.get(movement.productId)
      return {
        ...movement,
        qty: Number(movement.qty),
        product: product?.name ?? movement.productId,
        sku: product?.sku ?? '',
        warehouse: movement.warehouseId ? warehouseMap.get(movement.warehouseId) ?? movement.warehouseId : 'Merkez Depo',
        relatedDoc: movement.relatedDocId,
        user: movement.createdBy ? userMap.get(movement.createdBy) ?? 'ERP Lite' : 'ERP Lite',
        date: movement.createdAt.toISOString().slice(0, 10),
      }
    }),
  )
})

stockRoutes.post('/movements', requireRole('admin', 'manager'), validate(movementSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof movementSchema>
  const tenantId = c.get('tenantId')
  if (tenantId) {
    const [product] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, body.productId), eq(products.tenantId, tenantId)))

    if (!product) {
      return fail(c, 404, 'Product not found')
    }

    if (body.warehouseId) {
      const [warehouse] = await db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, body.warehouseId), eq(warehouses.tenantId, tenantId)))

      if (!warehouse) {
        return fail(c, 404, 'Warehouse not found')
      }
    }
  }
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  if ((body.type === 'in' || body.type === 'out') && body.qty < 0.001) return fail(c, 422, 'Miktar pozitif olmalı.')
  const warehouseId = body.warehouseId ?? await resolveDefaultWarehouseId(tenantId)
  const result = await db.transaction(async tx => {
    const [locked] = await tx.select().from(products)
      .where(and(eq(products.id, body.productId), eq(products.tenantId, tenantId))).for('update')
    if (!locked) return { error: 'Ürün bulunamadı.' }
    if (body.barcode) {
      const matches = await tx.select({id: products.id}).from(products).where(and(
        eq(products.tenantId, tenantId), eq(products.status,'active'), eq(products.barcode,body.barcode),
      )).limit(2)
      if (!warehouseId || matches.length !== 1 || matches[0].id !== locked.id) return { error:'Barkod veya depo doğrulanamadı.' }
    }
    if (body.type === 'out') {
      const [stock] = await tx.select({
        qty: sql<string>`coalesce(sum(case when ${stockMovements.type} = 'out' then -${stockMovements.qty} else ${stockMovements.qty} end),0)`,
      }).from(stockMovements).where(and(
        eq(stockMovements.productId, locked.id), eq(stockMovements.tenantId, tenantId),
        warehouseId ? eq(stockMovements.warehouseId, warehouseId) : undefined,
      ))
      if (Number(stock.qty) < body.qty) return { error:'Seçilen depoda yeterli stok yok.' }
    }
    const [movement] = await tx.insert(stockMovements).values({
      tenantId, warehouseId, productId: locked.id, type: body.type, qty: String(body.qty),
      createdBy: c.get('user')?.id, note: body.note,
      unitCost: body.unitCost != null ? String(body.unitCost) : undefined,
    }).returning()
    return { movement }
  })
  if (result.error) return fail(c, 422, result.error)
  const movement = result.movement

  const [product] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.id, body.productId),
        ...(tenantId ? [eq(products.tenantId, tenantId)] : []),
      ),
    )
  const currentStock = await getProductStock(body.productId, tenantId)
  if (product && currentStock <= Number(product.reorderPoint)) {
    eventBus.emit('stock.low', {
      tenantId,
      productId: product.id,
      qty: currentStock,
      threshold: Number(product.reorderPoint),
    })
  }
  await invalidate(tenantCachePattern('products:list', tenantId))
  await invalidate(tenantCachePattern('stock:summary', tenantId))

  return created(c, movement)
})

stockRoutes.get('/summary', async (c) => {
  const tenantId = c.get('tenantId')
  const summary = await cached(tenantCacheKey('stock:summary', tenantId), 60, async () => {
    const [items, categories] = await Promise.all([
      db.select().from(products).where(tenantId ? eq(products.tenantId, tenantId) : undefined),
      db.select().from(productCategories).where(tenantId ? eq(productCategories.tenantId, tenantId) : undefined),
    ])
    const categoryMap = new Map(categories.map((category) => [category.id, category.name]))

    return Promise.all(
      items.map(async (item) => ({
        ...item,
        category: item.categoryId ? categoryMap.get(item.categoryId) ?? '' : '',
        supplierPrice: Number(item.costPrice ?? 0),
        stock: await getProductStock(item.id, tenantId),
        totalStock: await getProductStock(item.id, tenantId),
      })),
    )
  })
  return ok(c, summary)
})

stockRoutes.get('/warehouses', async (c) => {
  const tenantId = c.get('tenantId')
  return ok(
    c,
    await db.select().from(warehouses).where(tenantId ? eq(warehouses.tenantId, tenantId) : undefined),
  )
})

stockRoutes.post('/warehouses', validate(warehouseSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof warehouseSchema>
  const tenantId = c.get('tenantId')
  let insertedRow: typeof warehouses.$inferSelect | undefined
  await insertWithGeneratedId(
    async () =>
      (await db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(tenantId ? eq(warehouses.tenantId, tenantId) : undefined)).map(
          (item) => item.id,
        ),
    (ids) => nextSequenceId(ids, 'WH', tenantId),
    async (nextId) => {
      const [row] = await db
        .insert(warehouses)
        .values({
          id: nextId,
          tenantId,
          name: body.name,
          location: body.location,
          manager: body.manager,
          capacity: body.capacity,
        })
        .returning()
      insertedRow = row
    },
  )
  await invalidate(tenantCachePattern('stock:summary', tenantId))
  return created(c, insertedRow)
})
