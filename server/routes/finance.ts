import { Hono } from 'hono'
import { and, desc, eq, getTableColumns, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { requireActiveAccount } from '../lib/account'
import { financeAccounts, transactions } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { cached, invalidate, tenantCacheKey, tenantCachePattern } from '../lib/cache'
import { insertWithGeneratedId, nextSequenceId, nextTransactionId } from '../lib/ids'
import { created, fail, ok } from '../lib/http'
import { price } from '../lib/inventory'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const financeAccountSchema = z.object({
  name: z.string().trim().min(2).max(255),
  type: z.enum(['cash', 'bank']),
  bankName: z.string().trim().max(100).optional().nullable(),
  iban: z.string().trim().max(34).optional().nullable(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('TRY'),
})

const transactionSchema = z.object({
  date: z.iso.date(),
  description: z.string().trim().min(2).max(500),
  category: z.string().trim().max(100).optional().nullable(),
  financeAccountId: z.string().min(1).max(20),
  type: z.enum(['income', 'expense']),
  amount: price.refine(amount => amount > 0),
  currentAccountId: z.string().min(1).max(20).optional().nullable(),
})

export const financeRoutes = new Hono()

const accountLink = and(
  eq(transactions.financeAccountId, financeAccounts.id),
  eq(transactions.tenantId, financeAccounts.tenantId),
)
const signedAmount = sql`case when ${transactions.type} = 'income' then ${transactions.amount} else -${transactions.amount} end`

financeRoutes.get('/accounts', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const accounts = await db.select({
    ...getTableColumns(financeAccounts),
    balance: sql<number>`coalesce(sum(${signedAmount}), 0)`.mapWith(Number),
  }).from(financeAccounts).leftJoin(transactions, accountLink)
    .where(eq(financeAccounts.tenantId, tenantId))
    .groupBy(financeAccounts.id)
    .orderBy(financeAccounts.name, financeAccounts.id)
  return ok(c, accounts)
})

financeRoutes.post('/accounts', requireRole('admin', 'manager'), validate(financeAccountSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof financeAccountSchema>
  const tenantId = c.get('tenantId')
  let insertedRow: typeof financeAccounts.$inferSelect | undefined
  await insertWithGeneratedId(
    async () =>
      (await db
        .select({ id: financeAccounts.id })
        .from(financeAccounts)
        .where(tenantId ? eq(financeAccounts.tenantId, tenantId) : undefined)).map(
          (item) => item.id,
        ),
    (ids) => nextSequenceId(ids, 'ACC', tenantId),
    async (nextId) => {
      const [row] = await db
        .insert(financeAccounts)
        .values({
          id: nextId,
          tenantId,
          name: body.name,
          type: body.type,
          bankName: body.bankName,
          iban: body.iban,
          currency: body.currency,
        })
        .returning()
      insertedRow = row
    },
  )
  await invalidate(tenantCachePattern('finance:summary', tenantId))
  return created(c, insertedRow)
})

financeRoutes.get('/transactions', async (c) => {
  const tenantId = c.get('tenantId')
  const accountId = c.req.query('accountId')
  const type = c.req.query('type')
  const page = Number(c.req.query('page') ?? 1)
  const limit = Math.min(100, Number(c.req.query('limit') ?? 50))
  const offset = (page - 1) * limit
  if (![page, limit].every(value => Number.isInteger(value) && value > 0) || offset > 2_147_483_647) {
    return fail(c, 400, 'Geçersiz sayfa veya kayıt sayısı.')
  }
  const filters: SQL[] = [
    tenantId ? eq(transactions.tenantId, tenantId) : undefined,
    accountId ? eq(transactions.financeAccountId, accountId) : undefined,
    type ? eq(transactions.type, type) : undefined,
  ].filter((filter): filter is SQL => filter !== undefined)

  const [txs, accounts, countResult] = await Promise.all([
    db
      .select()
      .from(transactions)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(transactions.date), desc(transactions.id))
      .limit(limit)
      .offset(offset),
    db.select().from(financeAccounts).where(tenantId ? eq(financeAccounts.tenantId, tenantId) : undefined),
    db
      .select({ count: sql<string>`count(*)` })
      .from(transactions)
      .where(filters.length ? and(...filters) : undefined),
  ])
  const accountMap = new Map(accounts.map((account) => [account.id, account.name]))
  const total = Number((countResult as Array<{ count: string }>)[0]?.count ?? 0)

  return ok(
    c,
    txs.map((item) => ({
      ...item,
        amount: Number(item.amount),
        account: accountMap.get(item.financeAccountId) ?? item.financeAccountId,
      })),
    { total, page, limit, pages: Math.ceil(total / limit) },
  )
})

financeRoutes.post('/transactions', requireRole('admin', 'manager'), validate(transactionSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof transactionSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [financeAccount] = await db.select({ id: financeAccounts.id, currency: financeAccounts.currency }).from(financeAccounts).where(and(
    eq(financeAccounts.id, body.financeAccountId), eq(financeAccounts.tenantId, tenantId), eq(financeAccounts.active, true),
  ))

  if (!financeAccount) return fail(c, 404, 'Finance account not found')
  if (body.currentAccountId && financeAccount.currency !== 'TRY') {
    return fail(c, 422, 'Cari hesaba yalnızca TL hareketleri bağlanabilir.')
  }
  const buildValues = (id: string) => ({
    id,
    date: body.date,
    description: body.description,
    category: body.category,
    financeAccountId: body.financeAccountId,
    type: body.type,
    amount: String(body.amount),
    currentAccountId: body.currentAccountId,
    tenantId,
    createdBy: (c.get('user') as { id?: string } | undefined)?.id,
  })
  let insertedRow: typeof transactions.$inferSelect | undefined
  const id = await insertWithGeneratedId(
    async () =>
      (await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(tenantId ? eq(transactions.tenantId, tenantId) : undefined)).map(
          (item) => item.id,
        ),
    (ids) => nextTransactionId(ids, tenantId),
    nextId => db.transaction(async tx => {
      await requireActiveAccount(tx, tenantId, body.currentAccountId)
      const [row] = await tx.insert(transactions).values(buildValues(nextId)).returning()
      insertedRow = row
    }),
  )
  await invalidate(tenantCachePattern('reports:cashflow', tenantId))
  await audit({
    userId: (c.get('user') as { id?: string } | undefined)?.id,
    action: 'create',
    entity: 'transaction',
    entityId: id,
    newValues: body,
    ip: clientAddress(c),
    userAgent: c.req.header('user-agent'),
  })
  await invalidate(tenantCachePattern('finance:summary', tenantId))
  return created(c, insertedRow)
})

financeRoutes.delete('/transactions/:id', requireRole('admin'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const scope = and(eq(transactions.id, id), eq(transactions.tenantId, tenantId))
  const result = await db.transaction(async tx => {
    const [transaction] = await tx.select().from(transactions).where(scope).for('update')
    if (!transaction) return { code: 404 as const, error: 'Transaction not found' }
    if (transaction.relatedDocType != null || transaction.relatedDocId != null) {
      return { code: 409 as const, error: 'Belgeye bağlı tahsilat doğrudan silinemez.' }
    }
    await requireActiveAccount(tx, tenantId, transaction.currentAccountId)
    await tx.delete(transactions).where(scope)
    return { removed: transaction }
  })
  if (result.code) return fail(c, result.code, result.error)
  await audit({
    userId: c.get('user')?.id, action: 'delete', entity: 'transaction', entityId: id,
    oldValues: result.removed, ip: clientAddress(c), userAgent: c.req.header('user-agent'),
  })
  await invalidate(tenantCachePattern('reports:cashflow', tenantId))
  await invalidate(tenantCachePattern('finance:summary', tenantId))
  return ok(c, { id })
})

financeRoutes.get('/summary', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const summary = await cached(tenantCacheKey('finance:summary', tenantId), 60, async () => {
    const [result] = await db.select({
      totalCash: sql<number>`coalesce(sum(${signedAmount}) filter (where ${financeAccounts.type} = 'cash'), 0)`.mapWith(Number),
      totalBank: sql<number>`coalesce(sum(${signedAmount}) filter (where ${financeAccounts.type} = 'bank'), 0)`.mapWith(Number),
      netPosition: sql<number>`coalesce(sum(${signedAmount}), 0)`.mapWith(Number),
    }).from(financeAccounts).innerJoin(transactions, accountLink)
      .where(and(eq(financeAccounts.tenantId, tenantId), eq(financeAccounts.currency, 'TRY'), eq(financeAccounts.active, true)))
    return result
  })
  return ok(c, summary)
})
