import { Hono } from 'hono'
import { z } from 'zod'
import { sql } from '../db/client'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { created, fail, ok } from '../lib/http'
import { istanbulDate } from '../../lib/data/follow-up'
import { validVoucher, type EntryLine, type Voucher } from '../../lib/journal'

const date = z.iso.date().refine(d => d >= '1900-01-01' && d <= istanbulDate())
const action = z.discriminatedUnion('kind', [
  z.object({ kind:z.literal('close'), date }),
  z.object({ kind:z.literal('reverse'), date, id:z.uuid() }),
  z.object({
    kind:z.literal('post'), date,
    reference:z.string().trim().min(1).max(80).regex(/^[\p{L}\d][\p{L}\d ./_-]*$/u),
    note:z.string().trim().min(2).max(500),
    lines:z.array(z.object({code:z.string(),side:z.enum(['D','C']),cents:z.string()})).refine(validVoucher),
  }),
])

export const journalRoutes = new Hono()
journalRoutes.use('*', requireRole('admin','manager'))
journalRoutes.get('/', async c => {
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c,403,'Tenant scope required')
  const result = await sql.begin('isolation level repeatable read read only', async tx => {
    const vouchers = await tx<Voucher[]>`select id, number, date::text, reference, note, lines,
      reversal_of as "reversalOf", author from journal_entries where tenant_id=${tenant} order by date desc, number desc`
    const [lock] = await tx`select max(through)::text as last from journal_closings where tenant_id=${tenant}`
    return { vouchers, closedThrough:lock.last }
  })
  return ok(c,result)
})

journalRoutes.post('/', validate(action), async c => {
  const tenant = c.get('tenantId')
  const user = c.get('user')
  const author = user?.id
  if (!tenant || !author) return fail(c,403,'Tenant scope required')
  const body = c.get('validatedBody') as z.infer<typeof action>
  if (body.kind === 'close' && user.role !== 'admin') return fail(c,403,'Forbidden')
  return sql.begin(async tx => {
    // Serialize numbering, closures and corrections within this company.
    await tx`select id from tenants where id=${tenant} for update`
    const [lock] = await tx`select max(through)::text as last from journal_closings where tenant_id=${tenant}`
    if (lock.last && body.date <= lock.last) return fail(c,409,'Bu dönem kapalı.')
    if (body.kind === 'close') {
      await tx`insert into journal_closings(tenant_id,through,author) values (${tenant},${body.date},${author})`
      return created(c,{ closedThrough:body.date })
    }
    let reference:string, note:string, lines:EntryLine[]
    let reversal:string|null = null
    if (body.kind === 'reverse') {
      const [original] = await tx<Voucher[]>`select number, date::text, lines from journal_entries
        where tenant_id=${tenant} and id=${body.id} and reversal_of is null`
      if (!original) return fail(c,404,'Fiş bulunamadı.')
      if (body.date < original.date) return fail(c,422,'Ters kayıt fişten önce olamaz.')
      reversal = body.id
      reference = '#' + original.number
      note = 'Ters kayıt · Fiş ' + original.number
      lines = original.lines.map(l => ({...l, side:l.side === 'D' ? 'C' : 'D'}))
    } else {
      reference = body.reference
      note = body.note
      lines = body.lines
    }
    const [entry] = await tx`insert into journal_entries(tenant_id,number,date,reference,note,lines,reversal_of,author)
      select ${tenant}, coalesce(max(number),0)+1, ${body.date}::date, ${reference}, ${note}, ${JSON.stringify(lines)}::jsonb, ${reversal}::uuid, ${author}::uuid
      from journal_entries where tenant_id=${tenant} on conflict do nothing returning id,number`
    return entry ? created(c,entry) : fail(c,409,'Bu referans veya ters kayıt zaten mevcut.')
  })
})
