import { describe, it, expect } from 'vitest'
import { parseAmount, validVoucher, trialBalance, type Voucher } from '../../../lib/journal'

const voucher:Voucher = {id:'1',number:1,date:'2024-02-01',author:'user',reference:'A',note:'Test',reversalOf:null,
  lines:[{code:'100',side:'D',cents:'12001'},{code:'600',side:'C',cents:'10001'},{code:'391',side:'C',cents:'2000'}]}
describe('manual journal', () => {
  it('accepts both decimal separators without rounding excess digits', () => {
    expect(parseAmount('123,45')).toBe('12345')
    expect(parseAmount('123.4')).toBe('12340')
    expect(parseAmount('123.456')).toBe('')
    expect(parseAmount('-1')).toBe('')
  })
  it('rejects mismatched totals, unknown accounts and empty entries', () => {
    expect(validVoucher(voucher.lines)).toBe(true)
    expect(validVoucher(voucher.lines.slice(0,2))).toBe(false)
    expect(validVoucher(voucher.lines.map(l => ({...l,code:'999'})))).toBe(false)
    expect(validVoucher([])).toBe(false)
  })
  it('separates opening balances from period results', () => {
    const report = trialBalance([voucher],'2024-02-01','2024-02-01')
    expect(report.assets).toBe(report.liabilities + report.equity + report.result)
    const later = trialBalance([voucher],'2024-03-01','')
    expect(later.result).toBe(BigInt(0))
    expect(later.rows.find(r => r.code === '100')?.opening).toBe(BigInt(12001))
  })
})
