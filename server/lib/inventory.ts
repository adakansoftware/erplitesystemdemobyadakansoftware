import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { db } from '../db/client'
import { stockMovements } from '../db/schema'
import { eventBus } from './event-bus'

// Accept numeric form inputs without treating booleans, null or blank strings as quantities.
const numericInput = z.union([z.number(), z.string().trim().min(1)]).transform(Number)
const quantity = z.number().max(999_999_999_999.999).multipleOf(0.001)
export const stockQuantity = numericInput.pipe(quantity.nonnegative())
export const positiveQuantity = numericInput.pipe(quantity.positive())
export const movementQuantity = numericInput.pipe(quantity.min(-999_999_999_999.999))
  .refine(value => value !== 0, 'Qty must not be zero')
export const stockCount = numericInput.pipe(z.number().int().nonnegative().max(2_147_483_647))
export const price = numericInput.pipe(z.number().nonnegative().max(9_999_999_999_999.99).multipleOf(0.01))
export const taxRate = numericInput.pipe(z.number().min(0).max(100).multipleOf(0.01))

// Read after locking the product so concurrent stock changes cannot overdraw a warehouse.
export async function stockBalance(
  tx: Pick<typeof db, 'select'>,
  tenantId: string,
  productId: string,
  warehouseId: string | null,
) {
  const signed = sql`case when ${stockMovements.type} = 'out' then -${stockMovements.qty} else ${stockMovements.qty} end`
  const location = warehouseId ? eq(stockMovements.warehouseId, warehouseId) : isNull(stockMovements.warehouseId)
  const [balance] = await tx.select({
    total: sql<string>`coalesce(sum(${signed}), 0)`,
    available: sql<string>`coalesce(sum(${signed}) filter (where ${location}), 0)`,
  }).from(stockMovements).where(and(
    eq(stockMovements.productId, productId), eq(stockMovements.tenantId, tenantId),
  ))
  return { total: Number(balance.total), available: Number(balance.available) }
}

export function notifyLowStock(tenantId: string, product: { id: string; reorderPoint: number }, qty: number) {
  if (qty <= product.reorderPoint) {
    eventBus.emit('stock.low', { tenantId, productId: product.id, qty, threshold: product.reorderPoint })
  }
}
