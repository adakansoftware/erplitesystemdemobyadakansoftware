import { istanbulDate } from '../../lib/data/follow-up'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '../db/client'
import {
  currentAccounts,
  financeAccounts,
  invoiceLines,
  invoices,
  products,
  purchaseOrderLines,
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

export async function createStockInForPurchaseOrder(
  purchaseOrderId: string,
  userId?: string,
  exec: DbExecutor = db,
) {
  const [purchaseOrder] = await exec
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, purchaseOrderId))
  if (!purchaseOrder) {
    return
  }

  await exec
    .delete(stockMovements)
    .where(
      and(
        eq(stockMovements.relatedDocType, 'purchase_order'),
        eq(stockMovements.relatedDocId, purchaseOrderId),
        ...(purchaseOrder.tenantId ? [eq(stockMovements.tenantId, purchaseOrder.tenantId)] : []),
      ),
    )

  const lines = await exec
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, purchaseOrderId))

  const defaultWarehouseId =
    purchaseOrder.warehouseId ?? (await resolveDefaultWarehouseId(purchaseOrder.tenantId, exec))

  for (const line of lines) {
    if (!line.productId || Number(line.receivedQty ?? 0) <= 0) {
      continue
    }
    await exec.insert(stockMovements).values({
      tenantId: purchaseOrder.tenantId,
      productId: line.productId,
      warehouseId: defaultWarehouseId,
      type: 'in',
      qty: String(line.receivedQty),
      unitCost: String(line.unitPrice),
      relatedDocType: 'purchase_order',
      relatedDocId: purchaseOrderId,
      note: 'Satin alma kaynakli stok girisi',
      createdBy: userId,
    })
  }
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

export async function calculateCurrentAccountBalance(
  currentAccountId: string,
  tenantId?: string,
  exec: DbExecutor = db,
) {
  const [result] = await exec
    .select({
      balance: sql<string>`coalesce(sum(case when ${transactions.type} = 'income' then ${transactions.amount} else -${transactions.amount} end), 0)`,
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
  return Promise.all(
    items.map(async (item) => ({
      ...item,
      totalStock: await getProductStock(item.id, item.tenantId ?? undefined),
    })),
  )
}
