import { Hono } from 'hono'
import { and, eq, gte, isNull, lte } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { employees,employeeLeaves } from '../db/schema'
import { ok,created,fail } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const action = z.discriminatedUnion('kind',[
  z.object({kind:z.literal('add'),code:z.string().trim().toUpperCase().min(1).max(30),
    name:z.string().trim().min(2).max(150),department:z.string().trim().min(1).max(100),joined:z.iso.date()}),
  z.object({kind:z.literal('active'),id:z.uuid(),active:z.boolean()}),
  z.object({kind:z.literal('leave'),employeeId:z.uuid(),start:z.iso.date(),end:z.iso.date()}),
  z.object({kind:z.literal('cancel'),id:z.uuid()}),
])
export const personnelRoutes = new Hono()
personnelRoutes.use('*',requireRole('admin'))
personnelRoutes.get('/',async c => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c,403,'Tenant scope required')
  const people = await db.select().from(employees).where(eq(employees.tenantId,tenantId)).orderBy(employees.name)
  const leaves = await db.select().from(employeeLeaves).where(and(
    eq(employeeLeaves.tenantId,tenantId),isNull(employeeLeaves.cancelledBy),
  )).orderBy(employeeLeaves.start)
  return ok(c,{people,leaves})
})
personnelRoutes.post('/',validate(action),async c => {
  const tenantId = c.get('tenantId'), author = c.get('user')?.id
  if (!tenantId || !author) return fail(c,403,'Tenant scope required')
  const body = c.get('validatedBody') as z.infer<typeof action>
  if (body.kind === 'add') {
    const {name,department,code,joined} = body
    const [person] = await db.insert(employees).values({tenantId,name,department,code,joined})
      .onConflictDoNothing().returning({id:employees.id})
    return person ? created(c,person) : fail(c,409,'Bu sicil numarası kayıtlı.')
  }
  if (body.kind === 'active') {
    const [person] = await db.update(employees).set({active:body.active}).where(and(
      eq(employees.tenantId,tenantId),eq(employees.id,body.id),
    )).returning({id:employees.id})
    return person ? ok(c,person) : fail(c,404,'Personel bulunamadı.')
  }
  if (body.kind === 'cancel') {
    const [leave] = await db.update(employeeLeaves).set({cancelledBy:author}).where(and(
      eq(employeeLeaves.tenantId,tenantId),eq(employeeLeaves.id,body.id),isNull(employeeLeaves.cancelledBy),
    )).returning({id:employeeLeaves.id})
    return leave ? ok(c,leave) : fail(c,404,'İzin bulunamadı.')
  }
  const {employeeId,start,end} = body
  return db.transaction(async tx => {
    const [person] = await tx.select().from(employees).where(and(
      eq(employees.id,employeeId),eq(employees.tenantId,tenantId),eq(employees.active,true),
    )).for('update')
    if (!person) return fail(c,404,'Aktif personel bulunamadı.')
    if (start < person.joined || end < start) return fail(c,422,'İşe giriş ve izin tarihlerini kontrol edin.')
    const [conflict] = await tx.select().from(employeeLeaves).where(and(
      eq(employeeLeaves.employeeId,employeeId),eq(employeeLeaves.tenantId,tenantId),
      isNull(employeeLeaves.cancelledBy),lte(employeeLeaves.start,end),gte(employeeLeaves.end,start),
    )).limit(1)
    if (conflict) return fail(c,409,'Bu tarihlerde kayıtlı izin var.')
    const [leave] = await tx.insert(employeeLeaves).values({employeeId,tenantId,start,end,author}).returning({id:employeeLeaves.id})
    return created(c,leave)
  })
})
