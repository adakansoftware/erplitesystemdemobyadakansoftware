import { Hono } from 'hono'
import { and, desc, eq, ilike, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { db } from '../db/client'
import { companies, contacts, currentAccounts, deals, invoices, leads, purchaseOrders, quotations, tasks, users } from '../db/schema'
import { created, fail, ok } from '../lib/http'
import { insertWithGeneratedId, nextSequenceId } from '../lib/ids'
import { price } from '../lib/inventory'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const title = z.string().trim().min(1).max(255)
const optionalText = (length: number) => z.string().trim().max(length).nullish()
const email = z.union([z.string().trim().email().max(255), z.literal('')]).nullish()
const referenceId = z.string().trim().min(1).max(20).nullish()
const calendarDate = z.union([
  z.iso.date().refine(value => !value.startsWith('0000-')),
  z.literal('').transform(() => null),
]).nullish()

// Only insert defaults on creation. A stage change must preserve amounts and other fields.
const leadSchema = z.object({
  name: title,
  company: optionalText(255),
  source: optionalText(100),
  status: z.enum(['new', 'contacted', 'qualified', 'lost']).optional(),
  value: price.optional(),
  owner: optionalText(255),
  phone: optionalText(30),
  email,
  note: optionalText(10_000),
})

const companySchema = z.object({
  name: title,
  sector: optionalText(100),
  city: optionalText(100),
  phone: optionalText(30),
  email,
  website: optionalText(255),
  currentAccountId: referenceId,
})

const contactSchema = z.object({
  name: title,
  title: optionalText(100),
  companyId: referenceId,
  email,
  phone: optionalText(30),
  note: optionalText(10_000),
})

const dealSchema = z.object({
  title,
  currentAccountId: referenceId,
  stage: z.enum(['lead', 'proposal', 'negotiation', 'won', 'lost']).optional(),
  value: price.optional(),
  owner: optionalText(255),
  closeDate: calendarDate,
  note: optionalText(10_000),
})

const relatedTables = {
  lead: leads,
  deal: deals,
  company: companies,
  contact: contacts,
  currentAccount: currentAccounts,
  invoice: invoices,
  quotation: quotations,
  purchaseOrder: purchaseOrders,
}

const taskSchema = z.object({
  title,
  related: optionalText(255),
  relatedType: z.enum(Object.keys(relatedTables) as (keyof typeof relatedTables)[]).nullish(),
  relatedId: z.string().trim().min(1).max(30).nullish(),
  due: calendarDate,
  priority: z.enum(['high', 'medium', 'low']).optional(),
  owner: optionalText(255),
  assignedTo: z.uuid().nullish(),
  done: z.boolean().optional(),
})

function hasReferencePair({ relatedType, relatedId }: Record<string, unknown>) {
  return (relatedType === undefined && relatedId === undefined) ||
    (relatedType === null && relatedId === null) ||
    Boolean(relatedType && relatedId)
}

type CrmTable = typeof leads | typeof deals | typeof companies | typeof contacts | typeof tasks
type CrmFields = Partial<z.infer<typeof taskSchema> & z.infer<typeof companySchema> &
  z.infer<typeof contactSchema> & z.infer<typeof leadSchema> & z.infer<typeof dealSchema>>

async function checkReferences(tenantId: string, body: CrmFields) {
  if (body.currentAccountId) {
    const [account] = await db.select({ id: currentAccounts.id }).from(currentAccounts)
      .where(and(eq(currentAccounts.id, body.currentAccountId), eq(currentAccounts.tenantId, tenantId),
        eq(currentAccounts.active, true)))
    if (!account) return 'Aktif cari hesap bulunamadı.'
  }
  if (body.companyId) {
    const [company] = await db.select({ id: companies.id }).from(companies)
      .where(and(eq(companies.id, body.companyId), eq(companies.tenantId, tenantId)))
    if (!company) return 'Şirket bulunamadı.'
  }
  if (body.assignedTo) {
    const [user] = await db.select({ id: users.id }).from(users)
      .where(and(eq(users.id, body.assignedTo), eq(users.tenantId, tenantId), eq(users.active, true)))
    if (!user) return 'Aktif kullanıcı bulunamadı.'
  }
  if (body.relatedType && body.relatedId) {
    const table = relatedTables[body.relatedType]
    const [related] = await db.select({ id: table.id }).from(table)
      .where(and(eq(table.id, body.relatedId), eq(table.tenantId, tenantId),
        table === currentAccounts ? eq(currentAccounts.active, true) : undefined))
    if (!related) return 'İlgili kayıt bulunamadı.'
  }
}

function rowValues(body: CrmFields) {
  return {
    ...body,
    ...(body.value === undefined ? {} : { value: String(body.value) }),
    ...(body.done === undefined ? {} : { doneAt: body.done ? new Date() : null }),
  }
}

export const crmRoutes = new Hono()

function crudRoutes(
  base: string,
  table: CrmTable,
  schema: z.ZodObject,
  idPrefix: string,
  searchColumn: AnyPgColumn,
  missing: string,
  defaults: CrmFields = {},
) {
  crmRoutes.get(base, async (c) => {
    const tenantId = c.get('tenantId')
    if (!tenantId) return fail(c, 403, 'Tenant scope required')
    const search = c.req.query('search')?.trim()
    const page = Number(c.req.query('page') ?? 1)
    const limit = Math.min(100, Number(c.req.query('limit') ?? 50))
    const offset = (page - 1) * limit
    if (![page, limit].every(value => Number.isInteger(value) && value > 0) || offset > 2_147_483_647) {
      return fail(c, 400, 'Geçersiz sayfa veya kayıt sayısı.')
    }
    const where = and(eq(table.tenantId, tenantId), search ? ilike(searchColumn, `%${search}%`) : undefined)
    const [items, countResult] = await Promise.all([
      db.select().from(table).where(where).orderBy(desc(table.createdAt), table.id).limit(limit).offset(offset),
      db.select({ count: sql<string>`count(*)` }).from(table).where(where),
    ])
    const total = Number(countResult[0]?.count ?? 0)
    return ok(c, items, { total, page, limit, pages: Math.ceil(total / limit) })
  })

  const createSchema = table === tasks ? schema.refine(hasReferencePair) : schema
  crmRoutes.post(base, validate(createSchema), async (c) => {
    const tenantId = c.get('tenantId')
    if (!tenantId) return fail(c, 403, 'Tenant scope required')
    const body = c.get('validatedBody') as CrmFields
    const missingReference = await checkReferences(tenantId, body)
    if (missingReference) return fail(c, 404, missingReference)
    let insertedRow
    await insertWithGeneratedId(
      async () => (await db.select({ id: table.id }).from(table)
        .where(eq(table.tenantId, tenantId))).map(item => item.id),
      (ids) => nextSequenceId(ids, idPrefix, tenantId),
      async (id) => {
        const values = { ...rowValues({ ...defaults, ...body }), id, tenantId }
        const [row] = await db.insert(table).values(values as CrmTable['$inferInsert']).returning()
        insertedRow = row
      },
    )
    return created(c, insertedRow)
  })

  const patchSchema = schema.partial().refine(body =>
    Object.keys(body).length > 0 && (table !== tasks || hasReferencePair(body)))
  crmRoutes.put(`${base}/:id`, validate(patchSchema), async (c) => {
    const tenantId = c.get('tenantId')
    if (!tenantId) return fail(c, 403, 'Tenant scope required')
    const id = c.req.param('id')
    const body = c.get('validatedBody') as CrmFields
    const missingReference = await checkReferences(tenantId, body)
    if (missingReference) return fail(c, 404, missingReference)
    const [updated] = await db.update(table)
      .set({ ...rowValues(body), updatedAt: new Date() })
      .where(and(eq(table.id, id), eq(table.tenantId, tenantId)))
      .returning({ id: table.id })
    if (!updated) return fail(c, 404, missing)
    return ok(c, updated)
  })
}

crudRoutes('/leads', leads, leadSchema, 'LD', leads.name, 'Lead not found', { status: 'new', value: 0 })
crudRoutes('/companies', companies, companySchema, 'CO', companies.name, 'Company not found')
crudRoutes('/contacts', contacts, contactSchema, 'CN', contacts.name, 'Contact not found')
crudRoutes('/deals', deals, dealSchema, 'DL', deals.title, 'Deal not found', { stage: 'lead', value: 0 })
crudRoutes('/tasks', tasks, taskSchema, 'TK', tasks.title, 'Task not found', { priority: 'medium', done: false })

crmRoutes.delete('/leads/:id', requireRole('admin', 'manager'), async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [deleted] = await db.delete(leads)
    .where(and(eq(leads.id, c.req.param('id')), eq(leads.tenantId, tenantId)))
    .returning({ id: leads.id })
  return deleted ? ok(c, deleted) : fail(c, 404, 'Lead not found')
})

crmRoutes.patch('/tasks/:id/toggle', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [updated] = await db.update(tasks)
    .set({
      done: sql`not ${tasks.done}`,
      doneAt: sql`case when ${tasks.done} then null else current_timestamp end`,
      updatedAt: new Date(),
    })
    .where(and(eq(tasks.id, c.req.param('id')), eq(tasks.tenantId, tenantId)))
    .returning({ id: tasks.id, done: tasks.done })
  return updated ? ok(c, updated) : fail(c, 404, 'Task not found')
})

crmRoutes.delete('/tasks/:id', requireRole('admin', 'manager'), async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [deleted] = await db.delete(tasks)
    .where(and(eq(tasks.id, c.req.param('id')), eq(tasks.tenantId, tenantId)))
    .returning({ id: tasks.id })
  return deleted ? ok(c, deleted) : fail(c, 404, 'Task not found')
})

crmRoutes.get('/pipeline', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const items = await db.select({ stage: deals.stage, value: deals.value }).from(deals)
    .where(eq(deals.tenantId, tenantId))
  const grouped: Record<string, { count: number; totalValue: number }> = Object.create(null)
  for (const item of items) {
    grouped[item.stage] ??= { count: 0, totalValue: 0 }
    grouped[item.stage].count++
    grouped[item.stage].totalValue += Number(item.value ?? 0)
  }
  return ok(c, grouped)
})
