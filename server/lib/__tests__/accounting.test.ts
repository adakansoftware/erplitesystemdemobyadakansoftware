import { describe, expect, it } from 'vitest'
import { salesLedger, type Source } from '../../../lib/accounting'

const receipt = { id: 'T1', date: '2026-02-01', kind: 'bank', currency: 'TRY', direction: 'income', amount: '12001' }
const sale: Source = {
  id: 'F1', customer: 'Deneme', issued: '2026-01-31', net: '10001', gross: '12001',
  status: 'paid', payments: [receipt],
}

describe('sales ledger', () => {
  it('balances sales and collections in their respective periods', () => {
    const first = salesLedger([sale], '', sale.issued)
    expect(first.lines.map(l => l.code)).toEqual(['120', '600', '391'])
    expect(first.lines[2].credit).toBe(BigInt(2000))
    const second = salesLedger([sale], receipt.date)
    expect(second.lines.map(l => l.code)).toEqual(['102', '120'])
    for (const period of [first, second]) {
      expect(period.debit).toBe(BigInt(12001))
      expect(period.credit).toBe(period.debit)
    }
    expect(salesLedger([sale]).balance.find(b => b.code === '120')?.net).toBe(BigInt(0))
  })
  it('handles cash and tax-free sales without a zero VAT line', () => {
    const report = salesLedger([{ ...sale, net: sale.gross, payments: [{ ...receipt, kind:'cash' }] }])
    expect(report.lines.map(l => l.code)).toEqual(['120', '600', '100', '120'])
  })
  it.each([[], [receipt, receipt], [{ ...receipt, currency:'USD' }], [{ ...receipt, amount:'1' }],
    [{ ...receipt, direction:'expense' }], [{ ...receipt, date:'2025-01-01' }]].map(payments => ({ payments })))(
    'flags inconsistent receipts without inventing cash movements %#', ({ payments }) => {
      const report = salesLedger([{ ...sale, payments }])
      expect(report.issues).toHaveLength(1)
      expect(report.lines).toHaveLength(3)
      expect(report.debit).toEqual(report.credit)
    })
  it('preserves amounts beyond safe number precision', () => {
    const gross = '9007199254740993'
    const report = salesLedger([{ ...sale, status:'sent', payments:[], gross, net:gross }])
    expect(report.debit).toBe(BigInt(gross))
    expect(report.issues).toHaveLength(0)
  })
})
