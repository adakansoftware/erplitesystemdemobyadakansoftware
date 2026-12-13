import { describe, expect, it } from 'vitest'
import { invoiceSeries } from '../../../lib/data/invoice-series'
import type { Invoice } from '../../../lib/data/invoices'

function row(issueDate: string, status: Invoice['status']): Invoice {
  return {
    issueDate, status, customer: 'Test', id: '1', dueDate: issueDate, note: '',
    lines: [{ product: 'Test', quantity: 2, unitPrice: 100, taxRate: 20 }],
  }
}

describe('invoice charts', () => {
  it('skips drafts and cancellations when selecting the last month', () => {
    expect(invoiceSeries([row('2026-03-01', 'draft'), row('2026-04-01', 'cancelled')], 3)).toBeNull()
  })

  it('groups by invoice date across years and fills gaps with zero', () => {
    const summary = invoiceSeries([
      row('2025-11-30', 'paid'), row('2025-12-01', 'paid'), row('2026-02-01', 'sent'),
      row('2026-02-11', 'overdue'), row('2026-02-12', 'draft'), row('2026-03-01', 'cancelled'),
    ], 3)!
    expect(summary.series.map(({ key, total }) => [key, total])).toEqual([
      ['2025-12', 240], ['2026-01', 0], ['2026-02', 480],
    ])
    expect(summary.amounts).toEqual({ paid: 240, sent: 240, overdue: 240 })
    expect(summary.total).toBe(720)
  })
})
