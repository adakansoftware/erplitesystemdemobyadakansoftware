import { Hono } from 'hono'
import { and, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { currentAccounts, invoices, transactions } from '../db/schema'
import { price } from '../lib/inventory'
import { calculateCurrentAccountBalance } from '../lib/rules'
import { insertWithGeneratedId, nextSequenceId } from '../lib/ids'
import { created, fail, ok } from '../lib/http'
import { validate } from '../middleware/validate'

const accountSchema = z.object({
  name: z.string().trim().min(2).max(255),
  type: z.enum(['customer', 'supplier']),
  taxNumber: z.string().max(20).optional().nullable(),
  taxOffice: z.string().max(100).optional().nullable(),
  address: z.string().optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  phone: z.string().max(30).optional().nullable(),
  email: z.union([z.string().trim().email().max(255), z.literal('')]).nullish(),
  creditLimit: price.optional(),
})

export const currentAccountsRoutes = new Hono()

function activeAccount(id: string, tenantId: string) {
  return and(
    eq(currentAccounts.id, id),
    eq(currentAccounts.tenantId, tenantId),
    eq(currentAccounts.active, true),
  )
}

currentAccountsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const type = c.req.query('type')
  const search = c.req.query('search')
  const page = Number(c.req.query('page') ?? 1)
  const requestedLimit = Number(c.req.query('limit') ?? 50)
  if (![page, requestedLimit].every(value => Number.isInteger(value) && value > 0 && value <= 2_147_483_647)) {
    return fail(c, 400, 'Geçersiz sayfa veya kayıt sayısı.')
  }
  const limit = Math.min(100, requestedLimit)
  const offset = (page - 1) * limit
  const filters: SQL[] = [
    eq(currentAccounts.tenantId, tenantId),
    type ? eq(currentAccounts.type, type) : undefined,
    search ? ilike(currentAccounts.name, `%${search}%`) : undefined,
    eq(currentAccounts.active, true),
  ].filter((filter): filter is SQL => filter !== undefined)

  const [items, countResult] = await Promise.all([
    db
      .select()
      .from(currentAccounts)
      .where(and(...filters))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<string>`count(*)` })
      .from(currentAccounts)
      .where(and(...filters)),
  ])

  const withBalance = await Promise.all(
    items.map(async (item) => ({
      ...item,
      balance: await calculateCurrentAccountBalance(item.id, tenantId),
    })),
  )
  const total = Number(countResult[0]?.count ?? 0)
  return ok(c, withBalance, { total, page, limit, pages: Math.ceil(total / limit) })
})

currentAccountsRoutes.get('/:id', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [account] = await db.select().from(currentAccounts).where(activeAccount(id, tenantId))
  if (!account) {
    return fail(c, 404, 'Current account not found')
  }

  return ok(c, { ...account, balance: await calculateCurrentAccountBalance(id, tenantId) })
})

currentAccountsRoutes.get('/:id/statement', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [account] = await db
    .select({ id: currentAccounts.id })
    .from(currentAccounts)
    .where(activeAccount(id, tenantId))

  if (!account) {
    return fail(c, 404, 'Current account not found')
  }

  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.currentAccountId, id),
        eq(transactions.tenantId, tenantId),
      ),
    )
  return ok(c, rows)
})

currentAccountsRoutes.post('/', validate(accountSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof accountSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  let insertedRow: typeof currentAccounts.$inferSelect | undefined
  await insertWithGeneratedId(
    async () =>
      (await db
        .select({ id: currentAccounts.id })
        .from(currentAccounts)
        .where(eq(currentAccounts.tenantId, tenantId))).map(
          (item) => item.id,
        ),
    (ids) => nextSequenceId(ids, 'CARI', tenantId),
    async (nextId) => {
      const [row] = await db
        .insert(currentAccounts)
        .values({
          id: nextId,
          tenantId,
          name: body.name,
          type: body.type,
          taxNumber: body.taxNumber,
          taxOffice: body.taxOffice,
          address: body.address,
          city: body.city,
          phone: body.phone,
          email: body.email,
          creditLimit: String(body.creditLimit ?? 0),
        })
        .returning()
      insertedRow = row
    },
  )
  return created(c, insertedRow)
})

currentAccountsRoutes.put('/:id', validate(accountSchema.partial()), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as Partial<z.infer<typeof accountSchema>>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [account] = await db
    .update(currentAccounts)
    .set({
      name: body.name,
      type: body.type,
      taxNumber: body.taxNumber,
      taxOffice: body.taxOffice,
      address: body.address,
      city: body.city,
      phone: body.phone,
      email: body.email,
      creditLimit: body.creditLimit != null ? String(body.creditLimit) : undefined,
      updatedAt: new Date(),
    })
    .where(activeAccount(id, tenantId))
    .returning()
  if (!account) return fail(c, 404, 'Current account not found')
  return ok(c, account)
})

currentAccountsRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const where = activeAccount(id, tenantId)
  return db.transaction(async tx => {
    const [account] = await tx.select({ id: currentAccounts.id }).from(currentAccounts)
      .where(where).for('update')
    if (!account) return fail(c, 404, 'Current account not found')

    const [pending] = await tx.select({ id: invoices.id }).from(invoices).where(and(
      eq(invoices.tenantId, tenantId),
      eq(invoices.currentAccountId, id),
      inArray(invoices.status, ['draft', 'sent', 'overdue']),
    )).limit(1)
    if (pending) return fail(c, 409, 'Taslak veya ödenmemiş faturası olan cari hesap silinemez.')
    const balance = await calculateCurrentAccountBalance(id, tenantId, tx)
    if (balance !== 0) return fail(c, 409, 'Bakiyesi sıfır olmayan cari hesap silinemez.')

    await tx.update(currentAccounts).set({ active: false, updatedAt: new Date() }).where(where)
    return ok(c, { id, active: false })
  })
})
