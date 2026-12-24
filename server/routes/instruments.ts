import { Hono } from 'hono'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { instruments } from '../db/schema'
import { created, fail, ok } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const rate = z.string().regex(/^\d{1,9}([.,]\d{1,6})?$/).transform(v => v.replace(',','.')).refine(v => Number(v)>0)
const open = z.object({
  serial:z.string().trim().min(1).max(80),
  kind:z.enum(['check','note']), direction:z.enum(['receive','pay']),
  party:z.string().trim().min(1).max(255), due:z.iso.date(),
  amount:z.string().regex(/^\d{1,13}([.,]\d{1,2})?$/).transform(v => v.replace(',','.')).refine(v => Number(v)>0),
  currency:z.enum(['TRY','USD','EUR','GBP']),rate,
}).refine(row => row.currency !== 'TRY' || Number(row.rate) === 1)
const close = z.object({id:z.uuid(),status:z.enum(['settled','returned','cancelled']),rate})

export const instrumentRoutes = new Hono()
instrumentRoutes.use('*',requireRole('admin','manager'))
instrumentRoutes.get('/',async c => {
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c,403,'Tenant scope required')
  const rows = await db.select({
    id:instruments.id,serial:instruments.serial,kind:instruments.kind,direction:instruments.direction,
    amount:instruments.amount,currency:instruments.currency,rate:instruments.rate,due:instruments.due,
    party:instruments.party,status:instruments.status,closingRate:instruments.closingRate,
    difference:sql<string|null>`((round(${instruments.amount}*${instruments.closingRate},2) -
      round(${instruments.amount}*${instruments.rate},2)) * (case when ${instruments.direction}='receive' then 1 else -1 end))::text`,
  }).from(instruments).where(eq(instruments.tenantId,tenant)).orderBy(instruments.due,instruments.serial)
  return ok(c,rows)
})
instrumentRoutes.post('/',validate(open),async c => {
  const tenantId = c.get('tenantId'), author = c.get('user')?.id
  if (!tenantId || !author) return fail(c,403,'Tenant scope required')
  const body = c.get('validatedBody') as z.infer<typeof open>
  const [row] = await db.insert(instruments).values({...body,tenantId,author}).onConflictDoNothing().returning({id:instruments.id})
  return row ? created(c,row) : fail(c,409,'Bu seri numarası kayıtlı.')
})
instrumentRoutes.post('/close',validate(close),async c => {
  const tenant = c.get('tenantId'), closedBy = c.get('user')?.id
  if (!tenant || !closedBy) return fail(c,403,'Tenant scope required')
  const {id,status,rate} = c.get('validatedBody') as z.infer<typeof close>
  const [row] = await db.update(instruments).set({
    closedAt:new Date(),closedBy,status,
    closingRate:status === 'settled' ? sql`case when ${instruments.currency}='TRY' then 1 else ${rate}::numeric end` : null,
  }).where(and(eq(instruments.tenantId,tenant),eq(instruments.id,id),eq(instruments.status,'open'))).returning({id:instruments.id})
  return row ? ok(c,row) : fail(c,409,'Açık kayıt bulunamadı.')
})
