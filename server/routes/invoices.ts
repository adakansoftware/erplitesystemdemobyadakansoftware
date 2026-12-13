import { istanbulDate } from '../../lib/data/follow-up'
import { archiveTestRoutes } from './archive-test'
import { Hono } from 'hono'
import { and, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { currentAccounts, invoiceLines, invoices, products, quotations } from '../db/schema'
import { audit } from '../lib/audit'
import { invalidate, tenantCachePattern } from '../lib/cache'
import { eventBus } from '../lib/event-bus'
import { insertWithGeneratedId, isUniqueViolation, nextDocumentId } from '../lib/ids'
import {
  createInvoicePaymentTransaction,
  createStockOutForInvoice,
  ensureStockAvailable,
  getProductStock,
} from '../lib/rules'
import { created, fail, ok } from '../lib/http'
import { escapeHtml } from '../lib/html'
import { sendMail } from '../lib/mailer'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const lineSchema = z.object({
  productId: z.string().optional().nullable(),
  product: z.string(),
  quantity: z.coerce.number(),
  unitPrice: z.coerce.number(),
  taxRate: z.coerce.number().default(20),
})

const invoiceSchema = z.object({
  currentAccountId: z.string().optional().nullable(),
  customer: z.string(),
  issueDate: z.string(),
  dueDate: z.string(),
  note: z.string().optional().nullable(),
  status: z.string().default('draft'),
  relatedQuotationId: z.string().optional().nullable(),
  lines: z.array(lineSchema).min(1),
})

export const invoicesRoutes = new Hono()
invoicesRoutes.route('/', archiveTestRoutes)

invoicesRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  const status = c.req.query('status')
  const search = c.req.query('search')
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const limit = Math.min(100, Number(c.req.query('limit') ?? 50))
  const offset = (page - 1) * limit
  const filters: SQL[] = [
    tenantId ? eq(invoices.tenantId, tenantId) : undefined,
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
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.id, id),
        ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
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

invoicesRoutes.post('/', validate(invoiceSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof invoiceSchema>
  const user = c.get('user') as { id?: string } | undefined
  const tenantId = c.get('tenantId')
  if (tenantId && body.currentAccountId) {
    const [account] = await db
      .select({ id: currentAccounts.id })
      .from(currentAccounts)
      .where(and(eq(currentAccounts.id, body.currentAccountId), eq(currentAccounts.tenantId, tenantId)))
    if (!account) {
      return fail(c, 404, 'Current account not found')
    }
  }
  if (tenantId && body.relatedQuotationId) {
    const [quotation] = await db
      .select({ id: quotations.id })
      .from(quotations)
      .where(and(eq(quotations.id, body.relatedQuotationId), eq(quotations.tenantId, tenantId)))
    if (!quotation) {
      return fail(c, 404, 'Quotation not found')
    }
  }
  for (const line of body.lines) {
    if (!tenantId || !line.productId) {
      continue
    }
    const [product] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, line.productId), eq(products.tenantId, tenantId)))
    if (!product) {
      return fail(c, 404, 'Product not found')
    }
  }
  const stockCheck = await ensureStockAvailable(
    body.lines.map((line) => ({
      productId: line.productId ?? null,
      quantity: line.quantity,
    })),
    tenantId,
  )
  if (!stockCheck.ok) {
    return fail(c, 422, 'Insufficient stock', stockCheck)
  }

  let id: string | undefined
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      id = await db.transaction(async (tx) => {
        const invoiceId = await insertWithGeneratedId(
          async () =>
            (await tx
              .select({ id: invoices.id })
              .from(invoices)
              .where(tenantId ? eq(invoices.tenantId, tenantId) : undefined)).map((item) => item.id),
          (ids) => nextDocumentId(ids, 'FT', tenantId),
          async (nextId) => {
            await tx.insert(invoices).values({
              id: nextId,
              tenantId,
              currentAccountId: body.currentAccountId,
              customer: body.customer,
              issueDate: body.issueDate,
              dueDate: body.dueDate,
              status: body.status,
              note: body.note,
              relatedQuotationId: body.relatedQuotationId,
            })
          },
        )
        await tx.insert(invoiceLines).values(
          body.lines.map((line, index) => ({
            invoiceId,
            productId: line.productId,
            product: line.product,
            quantity: String(line.quantity),
            unitPrice: String(line.unitPrice),
            taxRate: String(line.taxRate),
            lineOrder: index,
          })),
        )
        await createStockOutForInvoice(invoiceId, user?.id, tx)
        return invoiceId
      })
      break
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }
      lastError = error
    }
  }
  if (!id) {
    throw lastError
  }
  await invalidate(tenantCachePattern('reports:sales', tenantId))
  await invalidate(tenantCachePattern('reports:cashflow', tenantId))
  await invalidate(tenantCachePattern('products:list', tenantId))
  await audit({
    userId: user?.id,
    action: 'create',
    entity: 'invoice',
    entityId: id,
    newValues: body,
    ip: c.req.header('x-forwarded-for'),
    userAgent: c.req.header('user-agent'),
  })
  eventBus.emit('invoice.created', { invoiceId: id, userId: user?.id })
  return created(c, { id })
})

const invoiceStatusSchema = z.object({
  status: z.enum(['draft', 'sent', 'paid', 'overdue', 'cancelled']),
})

invoicesRoutes.put('/:id/status', requireRole('admin', 'manager'), validate(invoiceStatusSchema), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as { status: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' }
  const tenantId = c.get('tenantId')
  const [existingInvoice] = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.id, id),
        ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
      ),
    )
  if (!existingInvoice) {
    return fail(c, 404, 'Invoice not found')
  }
  if (existingInvoice.status === body.status) return ok(c, { id, status: body.status })
  if (['paid','cancelled'].includes(existingInvoice.status)) return fail(c, 409, 'Fatura kapatılmış.')
  const result = await db.transaction(async tx => {
    const [locked] = await tx.select().from(invoices).where(and(
      eq(invoices.id, id), eq(invoices.status, existingInvoice.status),
      ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
    )).for('update')
    if (!locked) return { error: 'Fatura değişti. Listeyi yenileyin.' }
    const amount = body.status === 'paid' ? await createInvoicePaymentTransaction(id, c.get('user')?.id, tx) : 0
    if (amount === null) return { error: 'Tahsilat için aktif TL banka hesabı gerekli.' }
    await tx.update(invoices).set({ status: body.status, updatedAt: new Date() }).where(eq(invoices.id, locked.id))
    return { amount }
  })
  if (result.error) return fail(c, 409, result.error)
  if (body.status === 'paid') {
    const total = result.amount!
    const [invoice] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, id),
          ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
        ),
      )
    const [account] = invoice?.currentAccountId
      ? await db
          .select()
          .from(currentAccounts)
          .where(
            and(
              eq(currentAccounts.id, invoice.currentAccountId),
              ...(tenantId ? [eq(currentAccounts.tenantId, tenantId)] : []),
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
      )
    }
  }
  await invalidate(tenantCachePattern('reports:cashflow', tenantId))
  await invalidate(tenantCachePattern('finance:summary', tenantId))
  return ok(c, { id, status: body.status })
})

invoicesRoutes.put('/:id', validate(invoiceSchema), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as z.infer<typeof invoiceSchema>
  const tenantId = c.get('tenantId')
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.id, id),
        ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
      ),
    )

  if (!invoice) {
    return fail(c, 404, 'Invoice not found')
  }

  if (invoice.status !== 'draft') {
    return fail(c, 422, 'Only draft invoices can be updated')
  }
  if (tenantId && body.currentAccountId) {
    const [account] = await db
      .select({ id: currentAccounts.id })
      .from(currentAccounts)
      .where(and(eq(currentAccounts.id, body.currentAccountId), eq(currentAccounts.tenantId, tenantId)))
    if (!account) {
      return fail(c, 404, 'Current account not found')
    }
  }
  if (tenantId && body.relatedQuotationId) {
    const [quotation] = await db
      .select({ id: quotations.id })
      .from(quotations)
      .where(and(eq(quotations.id, body.relatedQuotationId), eq(quotations.tenantId, tenantId)))
    if (!quotation) {
      return fail(c, 404, 'Quotation not found')
    }
  }

  const existingLines = await db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, id))

  const reservedQuantities = existingLines.reduce<Record<string, number>>((accumulator, line) => {
    if (!line.productId) {
      return accumulator
    }

    accumulator[line.productId] =
      (accumulator[line.productId] ?? 0) + Number(line.quantity)
    return accumulator
  }, {})

  for (const line of body.lines) {
    if (!line.productId) {
      continue
    }
    if (tenantId) {
      const [product] = await db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.id, line.productId), eq(products.tenantId, tenantId)))
      if (!product) {
        return fail(c, 404, 'Product not found')
      }
    }

    const stock = await getProductStock(line.productId, tenantId)
    const available = stock + (reservedQuantities[line.productId] ?? 0)
    if (available < line.quantity) {
      return fail(c, 422, 'Insufficient stock', {
        ok: false,
        productId: line.productId,
        available,
      })
    }
  }

  await db
    .update(invoices)
    .set({
      currentAccountId: body.currentAccountId,
      customer: body.customer,
      issueDate: body.issueDate,
      dueDate: body.dueDate,
      status: body.status,
      note: body.note,
      relatedQuotationId: body.relatedQuotationId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(invoices.id, id),
        ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
      ),
    )

  await db.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id))
  await db.insert(invoiceLines).values(
    body.lines.map((line, index) => ({
      invoiceId: id,
      productId: line.productId,
      product: line.product,
      quantity: String(line.quantity),
      unitPrice: String(line.unitPrice),
      taxRate: String(line.taxRate),
      lineOrder: index,
    })),
  )

  await createStockOutForInvoice(id)
  await invalidate(tenantCachePattern('reports:sales', tenantId))
  await invalidate(tenantCachePattern('reports:cashflow', tenantId))
  await invalidate(tenantCachePattern('products:list', tenantId))
  return ok(c, { id })
})

invoicesRoutes.delete('/:id', requireRole('admin', 'manager'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.id, id),
        ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
      ),
    )
  if (!invoice) {
    return fail(c, 404, 'Invoice not found')
  }
  if (invoice.status !== 'draft') {
    return fail(c, 422, 'Only draft invoices can be deleted')
  }
  await db.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id))
  await db
    .delete(invoices)
    .where(
      and(
        eq(invoices.id, id),
        ...(tenantId ? [eq(invoices.tenantId, tenantId)] : []),
      ),
    )
  await invalidate(tenantCachePattern('reports:sales', tenantId))
  await invalidate(tenantCachePattern('reports:cashflow', tenantId))
  return ok(c, { id })
})
