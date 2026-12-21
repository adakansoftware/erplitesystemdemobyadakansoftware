import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { invoiceLines, invoices } from '../db/schema'
import { isUniqueViolation, nextDocumentId } from './ids'
import { requireActiveAccount } from './account'
import { positiveQuantity, price, taxRate } from './inventory'
import { createStockOutForInvoice, ensureStockAvailable } from './rules'

export const salesLines = z.array(z.object({
  productId: z.string().trim().min(1).max(20).nullish(),
  product: z.string().trim().min(1).max(255),
  quantity: positiveQuantity,
  unitPrice: price,
  taxRate: taxRate.default(20),
})).min(1).max(500).refine(
  lines => lines.reduce((sum, line) => sum + line.quantity * line.unitPrice * (1 + line.taxRate / 100), 0) < 1e13,
  'Belge toplamı işlem sınırını aşıyor.',
)

type Lines = z.infer<typeof salesLines>
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

export function documentRows(lines: Lines) {
  return lines.map((line, lineOrder) => ({
    ...line,
    quantity: String(line.quantity),
    unitPrice: String(line.unitPrice),
    taxRate: String(line.taxRate),
    lineOrder,
  }))
}

// A unique-key conflict aborts a PostgreSQL transaction. Retry the whole operation.
export async function saveDocument<T>(operation: (tx: Transaction) => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(operation)
    } catch (error) {
      if (attempt >= 3 || !isUniqueViolation(error)) throw error
    }
  }
}

export async function createDraft(
  tx: Transaction,
  tenantId: string,
  header: Pick<typeof invoices.$inferInsert, 'customer' | 'currentAccountId' | 'issueDate' |
    'dueDate' | 'note' | 'relatedQuotationId' | 'createdBy'>,
  lines: Lines,
) {
  await requireActiveAccount(tx, tenantId, header.currentAccountId)
  const stock = await ensureStockAvailable(lines, tenantId, tx)
  if (!stock.ok) return stock
  const ids = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.tenantId, tenantId))
  const invoiceId = nextDocumentId(ids.map(item => item.id), 'FT', tenantId)
  await tx.insert(invoices).values({ ...header, id: invoiceId, tenantId, status: 'draft' })
  await tx.insert(invoiceLines).values(documentRows(lines).map(line => ({ ...line, invoiceId })))
  await createStockOutForInvoice(invoiceId, tenantId, stock, tx, header.createdBy ?? undefined)
  return { ok: true as const, invoiceId }
}
