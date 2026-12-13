import { createHash, randomUUID } from 'node:crypto'
import { and, asc, desc, eq } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { db } from '../db/client'
import { auditLogs, invoiceLines, invoices } from '../db/schema'
import { fail, ok } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const commandSchema = z.object({
  action: z.enum(['send', 'cancel']),
  revision: z.string().length(40),
})
type Command = z.infer<typeof commandSchema>
const eventSchema = z.object({
  reference: z.string(),
  status: z.enum(['accepted', 'cancelled']),
  timestamp: z.string(),
})
const linesSchema = z.array(z.object({
  product: z.string().trim().min(1),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().nonnegative(),
  taxRate: z.coerce.number().min(0).max(100),
})).min(1)

const entity = 'invoice_archive_test'

async function archiveTest(c: Context, command?: Command) {
  const tenantId = c.get('tenantId')
  const user = c.get('user') as { id: string }
  const id = c.req.param('id')!
  if (!tenantId) return fail(c, 403, 'İşletme seçilmedi.')

  return db.transaction(async (tx) => {
    // Serialize test events for this invoice without modifying the accounting record.
    const [invoice] = await tx.select().from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId))).for('update')
    if (!invoice) return fail(c, 404, 'Fatura bulunamadı.')
    const rows = await tx.select().from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.lineOrder))
    const parsed = linesSchema.safeParse(rows)
    if (!invoice.customer.trim() || !parsed.success) {
      return fail(c, 422, 'Müşteri, ürün, miktar, fiyat ve KDV bilgilerini kontrol edin.')
    }
    const lines = parsed.data
    const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
    const tax = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice * (line.taxRate / 100), 0)
    const preview = {
      id, customer: invoice.customer, date: invoice.issueDate, lines,
      subtotal, tax, total: subtotal + tax, blocked: invoice.status === 'cancelled',
    }
    // Separate histories for each tenant and document version. Store only test receipts.
    const key = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 40)
    const entityId = key([tenantId, id, invoice.createdAt, invoice.customer, invoice.issueDate, invoice.dueDate, invoice.note, lines])
    const [last] = await tx.select({ value: auditLogs.newValues }).from(auditLogs)
      .where(and(eq(auditLogs.entity, entity), eq(auditLogs.entityId, entityId)))
      .orderBy(desc(auditLogs.createdAt)).limit(1)
    const receipt = last ? eventSchema.parse(last.value) : null
    const revision = key([entityId, preview.blocked, receipt])
    if (!command) return ok(c, { ...preview, revision, receipt })
    if (command.revision !== revision) {
      return fail(c, 409, 'Fatura veya test durumu değişti. Önizlemeyi yenileyin.')
    }
    const send = command.action === 'send'
    if (send && preview.blocked) return fail(c, 409, 'İptal edilmiş fatura gönderilemez.')
    if (send === (receipt?.status === 'accepted')) {
      return fail(c, 409, send ? 'Test gönderimi zaten yapıldı.' : 'Aktif test gönderimi yok.')
    }
    const event = {
      reference: send ? 'TEST-' + randomUUID() : receipt!.reference,
      status: send ? 'accepted' : 'cancelled',
      timestamp: new Date().toISOString(),
    }
    await tx.insert(auditLogs).values({
      userId: user.id, entity, entityId, action: send ? 'create' : 'update',
      newValues: { ...event, invoiceId: id },
      createdAt: new Date(event.timestamp),
    })
    return ok(c, { ...preview, revision: key([entityId, preview.blocked, event]), receipt: event })
  })
}

export const archiveTestRoutes = new Hono()
archiveTestRoutes.get('/:id/e-arsiv/test', (c) => archiveTest(c))
archiveTestRoutes.post('/:id/e-arsiv/test', requireRole('admin', 'manager'), validate(commandSchema),
  (c) => archiveTest(c, c.get('validatedBody') as Command))
