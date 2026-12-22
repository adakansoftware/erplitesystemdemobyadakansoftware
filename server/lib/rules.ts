import { HTTPException } from 'hono/http-exception'
import { istanbulDate } from '../../lib/data/follow-up'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { db } from '../db/client'
import {
  currentAccounts,
  financeAccounts,
  invoiceLines,
  invoices,
  products,
  purchaseOrders,
  stockMovements,
  transactions,
  warehouses,
} from '../db/schema'
import { insertWithGeneratedId, nextTransactionId } from './ids'
import { toNumber } from './serializers'

type DbExecutor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>

/**
 * Resolve the tenant's default warehouse instead of falling back to a
 * globally hardcoded id that may belong to another tenant.
 */
export async function resolveDefaultWarehouseId(tenantId?: string | null, exec: DbExecutor = db) {
  if (!tenantId) {
    return null
  }
  const [warehouse] = await exec
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.active, true)))
    .orderBy(asc(warehouses.createdAt), asc(warehouses.id))
    .limit(1)
  return warehouse?.id ?? null
}

export async function getProductStock(productId: string, tenantId?: string) {
  const [result] = await db
    .select({
      qty: sql<string>`coalesce(sum(case when ${stockMovements.type} = 'out' then -${stockMovements.qty} else ${stockMovements.qty} end), 0)`,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.productId, productId),
        ...(tenantId ? [eq(stockMovements.tenantId, tenantId)] : []),
      ),
    )

  return toNumber(result?.qty)
}

type Reservation = {
  ok: true
  warehouseId: string | null
  items: { productId: string; qty: string; unitCost: string }[]
}

// Keep the product locks until the invoice and its movements have both been saved.
export async function ensureStockAvailable(
  lines: Array<{ productId?: string | null; quantity: number | string }>,
  tenantId: string,
  tx: DbExecutor,
  invoiceId?: string,
): Promise<Reservation | { ok: false; productId: string; available: number; missing?: boolean }> {
  const required = new Map<string, number>()
  for (const { productId, quantity } of lines) {
    if (!productId) continue
    const units = Math.round(Number(quantity) * 1000)
    required.set(productId, (required.get(productId) ?? 0) + units)
  }
  const ids = [...required.keys()]
  if (!ids.length) return { ok: true, warehouseId: null, items: [] }

  const locked = await tx.select({ id: products.id, cost: products.costPrice })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), inArray(products.id, ids), eq(products.status, 'active')))
    .orderBy(asc(products.id))
    .for('update')
  const costs = new Map(locked.map(row => [row.id, row.cost]))
  const warehouseId = await resolveDefaultWarehouseId(tenantId, tx)
  const balances = await tx.select({
    productId: stockMovements.productId,
    qty: sql<string>`sum(case when ${stockMovements.type} = 'out' then -${stockMovements.qty} else ${stockMovements.qty} end)`,
  }).from(stockMovements).where(and(
    eq(stockMovements.tenantId, tenantId),
    inArray(stockMovements.productId, ids),
    warehouseId ? eq(stockMovements.warehouseId, warehouseId) : isNull(stockMovements.warehouseId),
    invoiceId ? sql`(${stockMovements.relatedDocType} is distinct from 'invoice' or ${stockMovements.relatedDocId} is distinct from ${invoiceId})` : undefined,
  )).groupBy(stockMovements.productId)

  const stock = new Map(balances.map(row => [row.productId, Number(row.qty)]))
  const items: Reservation['items'] = []
  for (const [productId, units] of required) {
    const unitCost = costs.get(productId)
    if (unitCost === undefined) return { ok: false, productId, available: 0, missing: true }
    const available = stock.get(productId) ?? 0
    if (units <= 0 || units >= 1e15 || units > Math.round(available * 1000)) {
      return { ok: false, productId, available }
    }
    items.push({ productId, qty: (units / 1000).toFixed(3), unitCost })
  }
  return { ok: true, warehouseId, items }
}

export async function removeInvoiceStock(invoiceId: string, tenantId: string, tx: DbExecutor) {
  await tx.delete(stockMovements).where(and(
    eq(stockMovements.tenantId, tenantId),
    eq(stockMovements.relatedDocType, 'invoice'),
    eq(stockMovements.relatedDocId, invoiceId),
  ))
}

export async function createStockOutForInvoice(
  invoiceId: string,
  tenantId: string,
  reservation: Reservation,
  tx: DbExecutor,
  userId?: string,
) {
  await removeInvoiceStock(invoiceId, tenantId, tx)
  if (!reservation.items.length) return
  await tx.insert(stockMovements).values(reservation.items.map(item => ({
    ...item,
    tenantId,
    warehouseId: reservation.warehouseId,
    type: 'out',
    relatedDocType: 'invoice',
    relatedDocId: invoiceId,
    note: 'Fatura kaynaklı stok çıkışı',
    createdBy: userId,
  })))
}

// Each receipt appends only the newly delivered units. Prior movements keep their actor, date and warehouse.
export async function createStockInForPurchaseOrder(
  order: { id: string; tenantId: string; warehouseId?: string | null },
  lines: Array<{ productId?: string | null; unitPrice: string | number; receivedQty: number }>,
  userId: string | undefined,
  tx: DbExecutor,
) {
  const items = lines.flatMap(line => line.productId && line.receivedQty > 0 ? [{
    productId: line.productId, qty: String(line.receivedQty), unitCost: String(line.unitPrice),
  }] : [])
  if (!items.length) return
  const [warehouse] = await tx.select({id: warehouses.id}).from(warehouses)
    .where(and(eq(warehouses.tenantId, order.tenantId), eq(warehouses.active, true),
      order.warehouseId ? eq(warehouses.id, order.warehouseId) : undefined))
    .orderBy(asc(warehouses.createdAt), asc(warehouses.id)).limit(1).for('share')
  if (!warehouse) throw new HTTPException(409, {message:'Teslim için aktif bir depo gerekli.'})
  if (!order.warehouseId) {
    await tx.update(purchaseOrders).set({warehouseId: warehouse.id})
      .where(and(eq(purchaseOrders.id, order.id), eq(purchaseOrders.tenantId, order.tenantId)))
  }
  await tx.insert(stockMovements).values(items.map(item => ({
    ...item, tenantId: order.tenantId, warehouseId: warehouse.id, type: 'in',
    relatedDocType: 'purchase_order', relatedDocId: order.id,
    note: 'Satın alma teslimi', createdBy: userId,
  })))
}

export async function createInvoicePaymentTransaction(
  invoiceId: string,
  userId?: string,
  exec: DbExecutor = db,
  financeAccountId?: string,
) {
  const [invoice] = await exec.select().from(invoices).where(eq(invoices.id, invoiceId))
  if (!invoice) {
    return 0
  }

  // Round once in PostgreSQL using exact decimal arithmetic.
  const [payment] = await exec.select({
    total: sql<string>`round(sum(${invoiceLines.quantity} * ${invoiceLines.unitPrice} * (1 + ${invoiceLines.taxRate} / 100)), 2)`,
  }).from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId))
  const total = Number(payment?.total ?? 0)
  if (total <= 0 || total >= 1e13) return 0

  if (!invoice.tenantId) return null
  const accounts = await exec
    .select({ id: financeAccounts.id })
    .from(financeAccounts)
    .where(
      and(
        financeAccountId ? eq(financeAccounts.id, financeAccountId) : eq(financeAccounts.type, 'bank'),
        eq(financeAccounts.currency, 'TRY'),
        eq(financeAccounts.active, true),
        eq(financeAccounts.tenantId, invoice.tenantId),
      ),
    ).limit(2).for('share')
  // Legacy callers may omit the target only when the bank is unambiguous.
  if (accounts.length !== 1) return null
  const [account] = accounts

  await insertWithGeneratedId(
    async () =>
      (await exec
        .select({ id: transactions.id })
        .from(transactions)
        .where(invoice.tenantId ? eq(transactions.tenantId, invoice.tenantId) : undefined)).map(
        (item) => item.id,
      ),
    (ids) => nextTransactionId(ids, invoice.tenantId),
    (nextId) =>
      exec.insert(transactions).values({
        id: nextId,
        tenantId: invoice.tenantId,
        date: istanbulDate(),
        description: `${invoice.customer} - Fatura tahsilati`,
        category: 'Tahsilat',
        financeAccountId: account.id,
        type: 'income',
        amount: payment.total,
        relatedDocType: 'invoice',
        relatedDocId: invoice.id,
        currentAccountId: invoice.currentAccountId,
        createdBy: userId,
      }),
    1,
  )

  return total
}

export const currentAccountBalance = sql<string>`coalesce(sum(case when ${transactions.type} = 'income' then ${transactions.amount} else -${transactions.amount} end), 0)`.mapWith(Number)

export async function calculateCurrentAccountBalance(
  currentAccountId: string,
  tenantId?: string,
  exec: DbExecutor = db,
) {
  const [result] = await exec
    .select({
      balance: currentAccountBalance,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.currentAccountId, currentAccountId),
        ...(tenantId ? [eq(transactions.tenantId, tenantId)] : []),
      ),
    )

  return toNumber(result?.balance)
}

export async function attachProductStocks<T extends { id: string; tenantId?: string | null }>(items: T[]) {
  if (!items.length) return []

  const idsByTenant = new Map<string | null, string[]>()
  for (const item of items) {
    const tenantId = item.tenantId ?? null
    const ids = idsByTenant.get(tenantId)
    if (ids) ids.push(item.id)
    else idsByTenant.set(tenantId, [item.id])
  }

  const scopes = Array.from(idsByTenant, ([tenantId, ids]) => and(
    tenantId === null ? isNull(stockMovements.tenantId) : eq(stockMovements.tenantId, tenantId),
    inArray(stockMovements.productId, ids),
  ))
  const balances = await db.select({
    tenantId: stockMovements.tenantId,
    productId: stockMovements.productId,
    qty: sql<string>`sum(case when ${stockMovements.type} = 'out' then -${stockMovements.qty} else ${stockMovements.qty} end)`,
  }).from(stockMovements).where(or(...scopes)).groupBy(stockMovements.tenantId, stockMovements.productId)

  const totals = new Map(balances.map(row => [`${row.tenantId}:${row.productId}`, toNumber(row.qty)]))
  return items.map(item => ({
    ...item,
    totalStock: totals.get(`${item.tenantId ?? null}:${item.id}`) ?? 0,
  }))
}
