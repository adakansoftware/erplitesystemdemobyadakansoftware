import { Hono } from 'hono'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db/client'
import {
  deals,
  financeAccounts,
  invoiceLines,
  invoices,
  leads,
  products,
  stockMovements,
  transactions,
} from '../db/schema'
import { cached, tenantCacheKey } from '../lib/cache'
import { fail, ok } from '../lib/http'
import { toNumber } from '../lib/serializers'

function reportMonths(period = 'month') {
  switch (period) {
    case 'month': return 1
    case 'quarter': return 3
    case 'year': return 12
    case 'all': return 0
    default: return null
  }
}

export const reportsRoutes = new Hono()

reportsRoutes.get('/sales-summary', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const period = c.req.query('period') ?? 'month'
  const months = reportMonths(period)
  if (months === null) return fail(c, 400, 'Invalid reporting period')
  const data = await cached(
    tenantCacheKey('reports:sales', tenantId, period),
    300,
    async () => {
      const start = sql`(select max(issue_date) from ${invoices} where tenant_id = ${tenantId}) - make_interval(months => ${months}::int)`
      const totals = db.select({
        id: invoices.id,
        amount: sql<string>`round(sum(${invoiceLines.quantity} * ${invoiceLines.unitPrice} * (1 + ${invoiceLines.taxRate} / 100)), 2)`.as('amount'),
      }).from(invoices).innerJoin(invoiceLines, eq(invoiceLines.invoiceId, invoices.id))
        .where(and(eq(invoices.tenantId, tenantId), inArray(invoices.status, ['sent', 'paid', 'overdue']),
          months ? sql`${invoices.issueDate} >= ${start}` : undefined))
        .groupBy(invoices.id).as('totals')
      const [summary] = await db.select({
        totalRevenue: sql<number>`coalesce(sum(${totals.amount}), 0)`.mapWith(Number),
        invoiceCount: sql<number>`count(*)`.mapWith(Number),
        avgOrderValue: sql<number>`coalesce(round(avg(${totals.amount}), 2), 0)`.mapWith(Number),
      }).from(totals)
      return summary
    },
  )
  return ok(c, data)
})

reportsRoutes.get('/stock-value', async (c) => {
  const tenantId = c.get('tenantId')
  const [productItems, movementItems] = await Promise.all([
    db.select().from(products).where(tenantId ? eq(products.tenantId, tenantId) : undefined),
    db
      .select()
      .from(stockMovements)
      .where(tenantId ? eq(stockMovements.tenantId, tenantId) : undefined),
  ])
  const totalStockValue = productItems.reduce((sum, product) => {
    const stock = movementItems
      .filter((movement) => movement.productId === product.id)
      .reduce(
        (stockSum, movement) =>
          stockSum +
          (movement.type === 'out' ? -toNumber(movement.qty) : toNumber(movement.qty)),
        0,
      )
    return sum + stock * toNumber(product.costPrice)
  }, 0)
  return ok(c, { totalStockValue })
})

reportsRoutes.get('/cash-flow', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const period = c.req.query('period') ?? 'month'
  const months = reportMonths(period)
  if (months === null) return fail(c, 400, 'Invalid reporting period')
  const data = await cached(
    tenantCacheKey('reports:cashflow', tenantId, period),
    300,
    async () => {
      const start = sql`(select max(date) from ${transactions} where tenant_id = ${tenantId}) - make_interval(months => ${months}::int)`
      const rows = await db.select({
        date: transactions.date,
        income: sql<number>`coalesce(sum(${transactions.amount}) filter (where ${transactions.type} = 'income'), 0) * 100`.mapWith(Number),
        expense: sql<number>`coalesce(sum(${transactions.amount}) filter (where ${transactions.type} = 'expense'), 0) * 100`.mapWith(Number),
      }).from(transactions).innerJoin(financeAccounts, eq(financeAccounts.id, transactions.financeAccountId))
        .where(and(eq(transactions.tenantId, tenantId), eq(financeAccounts.tenantId, tenantId),
          eq(financeAccounts.currency, 'TRY'), months ? sql`${transactions.date} >= ${start}` : undefined))
        .groupBy(transactions.date).orderBy(transactions.date)
      return {
        dailySeries: rows.map(({ date, income, expense }) => ({
          date, income: income / 100, expense: expense / 100, net: (income - expense) / 100,
        })),
        totalIncome: rows.reduce((sum, row) => sum + row.income, 0) / 100,
        totalExpense: rows.reduce((sum, row) => sum + row.expense, 0) / 100,
      }
    },
  )
  return ok(c, data)
})

reportsRoutes.get('/crm-funnel', async (c) => {
  const tenantId = c.get('tenantId')
  const [leadItems, dealItems] = await Promise.all([
    db.select().from(leads).where(tenantId ? eq(leads.tenantId, tenantId) : undefined),
    db.select().from(deals).where(tenantId ? eq(deals.tenantId, tenantId) : undefined),
  ])
  const qualifiedCount = leadItems.filter((item) => item.status === 'qualified').length
  const wonDeals = dealItems.filter((item) => item.stage === 'won')
  return ok(c, {
    leadCount: leadItems.length,
    qualifiedCount,
    dealCount: dealItems.length,
    wonCount: wonDeals.length,
    totalWonValue: wonDeals.reduce((sum, item) => sum + toNumber(item.value), 0),
    conversionRate: leadItems.length ? wonDeals.length / leadItems.length : 0,
  })
})
