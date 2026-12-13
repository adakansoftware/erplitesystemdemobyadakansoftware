import { createHash } from 'node:crypto'
import { and, eq, inArray, lte, sql } from 'drizzle-orm'
import { db } from '../db/client'
import { auditLogs, currentAccounts, invoices, tenants, users } from '../db/schema'
import { istanbulDate } from '../../lib/data/follow-up'
import { escapeHtml } from './html'
import { sendMail } from './mailer'
import { logger } from './logger'
import { z } from 'zod'

export async function remind(today = istanbulDate(), deliver = sendMail, external = process.env.CUSTOMER_REMINDERS === '1') {
  if (deliver === sendMail && !process.env.SMTP_HOST) return 0
  const day = Date.parse(today)
  const cutoff = new Date(day + 3 * 86400000).toISOString().slice(0, 10)
  const rows = await db.select({ invoice: invoices, email: currentAccounts.email }).from(invoices)
    .innerJoin(tenants, and(eq(tenants.id, invoices.tenantId),eq(tenants.active,true)))
    .leftJoin(currentAccounts, and(eq(currentAccounts.id, invoices.currentAccountId), eq(currentAccounts.tenantId, invoices.tenantId), eq(currentAccounts.active, true)))
    .where(and(inArray(invoices.status, ['sent','overdue']), lte(invoices.dueDate, cutoff)))
  const admins = await db.select().from(users).where(and(eq(users.active, true), eq(users.role, 'admin')))
  let sent = 0
  async function once(tenant: string, id: string, email: string, html: string) {
    if (!z.email().safeParse(email).success) return
    const entityId = createHash('sha256').update(JSON.stringify([today,tenant,id,email])).digest('hex').slice(0,40)
    try {
      await db.transaction(async (tx) => {
        const entity = 'payment_reminder'
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${entityId}))`)
        const exists = await tx.select({ id: auditLogs.id }).from(auditLogs)
          .where(and(eq(auditLogs.entity, entity),eq(auditLogs.entityId, entityId))).limit(1)
        if (exists.length) return
        await deliver(email,'Fatura vade hatırlatması',html)
        await tx.insert(auditLogs).values({ entity, entityId, action:'create', newValues:{ tenant, id, today } })
        sent++
      })
    } catch { logger.error('Hatırlatma gönderilemedi', id) }
  }
  const summaries = new Map<string, string[]>()
  for (const { invoice, email } of rows) {
    if (!invoice.tenantId) continue
    const days = (Date.parse(invoice.dueDate) - day) / 86400000
    const label = days < 0 ? 'Vadesi geçti' : days === 0 ? 'Bugün' : days + ' gün kaldı'
    const line = escapeHtml(invoice.id) + ' · ' + escapeHtml(invoice.dueDate) + ' · ' + label
    const group = summaries.get(invoice.tenantId) ?? []
    group.push('<li>' + escapeHtml(invoice.customer) + ' · ' + line + '</li>')
    summaries.set(invoice.tenantId, group)
    if (external && email && [3,0,-1,-7].includes(days)) {
      await once(invoice.tenantId, invoice.id, email, '<p>' + line + '</p><p>Ödeme yaptıysanız bu mesajı dikkate almayın.</p>')
    }
  }
  for (const admin of admins) {
    const group = admin.tenantId && summaries.get(admin.tenantId)
    if (admin.tenantId && group) await once(admin.tenantId, 'summary', admin.email, '<ul>' + group.join('') + '</ul>')
  }
  return sent
}
