import { istanbulDate } from '../../lib/data/follow-up'
import { archiveTestRoutes } from './archive-test'
import { Hono } from 'hono'
import { and, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { requireActiveAccount } from '../lib/account'
import { currentAccounts, invoiceLines, invoices, quotations } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { invalidate, tenantCachePattern } from '../lib/cache'
import { eventBus } from '../lib/event-bus'
import { createDraft, documentRows, salesLines, saveDocument } from '../lib/sales'
import {
  createInvoicePaymentTransaction,
  createStockOutForInvoice,
  ensureStockAvailable,
  removeInvoiceStock,
} from '../lib/rules'
import { created, fail, ok } from '../lib/http'
import { escapeHtml } from '../lib/html'
import { sendMail } from '../lib/mailer'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const invoiceSchema = z.object({
  currentAccountId: z.string().min(1).max(20).optional().nullable(),
  customer: z.string().trim().min(1).max(255),
  issueDate: z.iso.date(),
  dueDate: z.iso.date(),
  note: z.string().optional().nullable(),
  status: z.literal('draft').default('draft'),
  relatedQuotationId: z.string().min(1).max(30).optional().nullable(),
  lines: salesLines,
}).refine(body => body.dueDate >= body.issueDate, {
  path: ['dueDate'], message: 'Vade tarihi fatura tarihinden önce olamaz.',
})

async function invalidateInvoiceData(tenantId: string) {
  await Promise.all(['reports:sales', 'reports:cashflow', 'products:list', 'stock:summary', 'finance:summary']
    .map(key => invalidate(tenantCachePattern(key, tenantId))))
}

export const invoicesRoutes = new Hono()
invoicesRoutes.route('/', archiveTestRoutes)

invoicesRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const status = c.req.query('status')
  const search = c.req.query('search')
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const limit = Math.min(100, Number(c.req.query('limit') ?? 50))
  const offset = (page - 1) * limit
  const filters: SQL[] = [
    eq(invoices.tenantId, tenantId),
    status ? eq(invoices.status, status) : undefined,
    search ? ilike(invoices.customer, `%${search}%`) : undefined,
  ].filter((filter): filter is SQL => filter !== undefined)
  const [items, countResult] = await Promise.all([
    db
      .select()
      .from(invoices)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(invoices.issueDate), desc(invoices.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<string>`count(*)` })
      .from(invoices)
      .where(filters.length ? and(...filters) : undefined),
  ])
  const lines = items.length
    ? await db.select().from(invoiceLines).where(inArray(invoiceLines.invoiceId, items.map((item) => item.id)))
    : []
  const now = istanbulDate()
  const normalized = items.map((item) => ({
    ...item,
    status: item.status === 'sent' && item.dueDate < now ? 'overdue' : item.status,
    relatedQuotation: item.relatedQuotationId,
    lines: lines
      .filter((line) => line.invoiceId === item.id)
      .sort((a, b) => a.lineOrder - b.lineOrder)
      .map((line) => ({
        productId: line.productId,
        product: line.product,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        taxRate: Number(line.taxRate),
      })),
  }))
  const total = Number(countResult[0]?.count ?? 0)
  return ok(c, normalized, { total, page, limit, pages: Math.ceil(total / limit) })
})

invoicesRoutes.get('/:id', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.id, id),
        eq(invoices.tenantId, tenantId),
      ),
    )
  if (!invoice) return fail(c, 404, 'Invoice not found')
  const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id))
  return ok(c, {
    ...invoice,
    relatedQuotation: invoice.relatedQuotationId,
    lines: lines
      .sort((a, b) => a.lineOrder - b.lineOrder)
      .map((line) => ({
        productId: line.productId,
        product: line.product,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        taxRate: Number(line.taxRate),
      })),
  })
})

invoicesRoutes.post('/', requireRole('admin', 'manager'), validate(invoiceSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof invoiceSchema>
  const user = c.get('user') as { id?: string } | undefined
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  if (body.relatedQuotationId) return fail(c, 422, 'Teklif için faturaya çevir işlemini kullanın.')
  const { lines, ...header } = body
  const result = await saveDocument(tx => createDraft(tx, tenantId, { ...header, createdBy: user?.id }, lines))
  if (!result.ok) {
    return result.missing ? fail(c, 404, 'Product not found') : fail(c, 422, 'Insufficient stock', result)
  }
  const id = result.invoiceId
  await invalidateInvoiceData(tenantId)
  await audit({
    userId: user?.id,
    action: 'create',
    entity: 'invoice',
    entityId: id,
    newValues: body,
    ip: clientAddress(c),
    userAgent: c.req.header('user-agent'),
  })
  eventBus.emit('invoice.created', { invoiceId: id, userId: user?.id })
  return created(c, { id })
})

const invoiceStatusSchema = z.object({
  status: z.enum(['draft', 'sent', 'paid', 'overdue', 'cancelled']),
  financeAccountId: z.string().trim().min(1).max(20).optional(),
})

invoicesRoutes.put('/:id/status', requireRole('admin', 'manager'), validate(invoiceStatusSchema), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as z.infer<typeof invoiceStatusSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const result = await saveDocument(async tx => {
    const [invoice] = await tx.select().from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId))).for('update')
    if (!invoice) return { error: 'Invoice not found', code: 404 as const }
    if (invoice.status === body.status) return { unchanged: true }
    const allowed = invoice.status === 'draft' ? ['sent', 'cancelled']
      : ['sent', 'overdue'].includes(invoice.status) ? ['paid', 'cancelled'] : []
    if (!allowed.includes(body.status)) return { error: 'Geçersiz fatura durum değişikliği.', code: 409 as const }

    const userId = c.get('user')?.id
    if (body.status !== 'cancelled') await requireActiveAccount(tx, tenantId, invoice.currentAccountId)
    if (body.status === 'sent') {
      const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id))
      if (!lines.length) return { error: 'Fatura satırı gerekli.', code: 422 as const }
      const stock = await ensureStockAvailable(lines, tenantId, tx, id)
      if (!stock.ok) return { error: 'Ürün bulunamadı veya stok yetersiz.', code: 422 as const }
      await createStockOutForInvoice(id, tenantId, stock, tx, userId)
    } else if (body.status === 'cancelled') {
      await removeInvoiceStock(id, tenantId, tx)
    }
    const amount = body.status === 'paid' ? await createInvoicePaymentTransaction(id, userId, tx, body.financeAccountId) : 0
    if (amount === null) return { error: 'Tahsilat için aktif bir TL kasa veya banka hesabı seçin.', code: 409 as const }
    if (body.status === 'paid' && !amount) return { error: 'Geçersiz tahsilat tutarı.', code: 422 as const }
    await tx.update(invoices).set({ status: body.status, updatedAt: new Date() }).where(eq(invoices.id, invoice.id))
    return { amount, invoice }
  })
  if (result.code) return fail(c, result.code, result.error)
  if (result.unchanged) return ok(c, { id, status: body.status })
  await invalidateInvoiceData(tenantId)
  if (body.status === 'paid') {
    const { amount: total, invoice } = result
    const [account] = invoice?.currentAccountId
      ? await db
          .select()
          .from(currentAccounts)
          .where(
            and(
              eq(currentAccounts.id, invoice.currentAccountId),
              eq(currentAccounts.tenantId, tenantId),
            ),
          )
      : [null]

    eventBus.emit('invoice.paid', {
      invoiceId: id,
      amount: total,
      userId: (c.get('user') as { id?: string } | undefined)?.id,
    })

    if (invoice && account?.email) {
      await sendMail(
        account.email,
        `Tahsilat Makbuzu - ${invoice.id}`,
        `<p>Sayin ${escapeHtml(invoice.customer)}, ${escapeHtml(invoice.id)} numarali faturanin odemesi tahsil edildi.</p>`,
      ).catch(() => console.error('Payment receipt email failed'))
    }
  }
  return ok(c, { id, status: body.status })
})

invoicesRoutes.put('/:id', requireRole('admin', 'manager'), validate(invoiceSchema), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as z.infer<typeof invoiceSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const result = await db.transaction(async tx => {
    const [invoice] = await tx.select().from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId))).for('update')
    if (!invoice) return { code: 404 as const, error: 'Invoice not found' }
    if (invoice.status !== 'draft') return { code: 422 as const, error: 'Only draft invoices can be updated' }
    if (body.relatedQuotationId !== undefined && body.relatedQuotationId !== invoice.relatedQuotationId) {
      return { code: 409 as const, error: 'Faturaya bağlı teklif değiştirilemez.' }
    }
    await requireActiveAccount(tx, tenantId, body.currentAccountId === undefined ? invoice.currentAccountId : body.currentAccountId)
    const stock = await ensureStockAvailable(body.lines, tenantId, tx, id)
    if (!stock.ok) {
      return stock.missing ? { code: 404 as const, error: 'Product not found' }
        : { code: 422 as const, error: 'Insufficient stock', stock }
    }
    const { lines, ...header } = body
    await tx.update(invoices).set({ ...header, updatedAt: new Date() }).where(eq(invoices.id, id))
    await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id))
    await tx.insert(invoiceLines).values(documentRows(lines).map(line => ({ ...line, invoiceId: id })))
    await createStockOutForInvoice(id, tenantId, stock, tx, c.get('user')?.id)
  })
  if (result) return fail(c, result.code, result.error, result.stock)
  await invalidateInvoiceData(tenantId)
  return ok(c, { id })
})

invoicesRoutes.delete('/:id', requireRole('admin', 'manager'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const result = await db.transaction(async tx => {
    const [invoice] = await tx.select().from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId))).for('update')
    if (!invoice) return { code: 404 as const, error: 'Invoice not found' }
    if (invoice.status !== 'draft') return { code: 422 as const, error: 'Only draft invoices can be deleted' }
    await removeInvoiceStock(id, tenantId, tx)
    await tx.update(quotations).set({ convertedToInvoiceId: null, updatedAt: new Date() })
      .where(and(eq(quotations.tenantId, tenantId), eq(quotations.convertedToInvoiceId, id)))
    await tx.delete(invoices).where(eq(invoices.id, id))
  })
  if (result) return fail(c, result.code, result.error)
  await invalidateInvoiceData(tenantId)
  return ok(c, { id })
})
