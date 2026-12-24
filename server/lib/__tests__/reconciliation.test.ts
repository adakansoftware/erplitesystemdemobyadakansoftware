import { describe, it, expect } from 'vitest'
import { compareMovements, parseStatement } from '../../../lib/reconciliation'

describe('bank statement', () => {
  const header = 'Tarih;Tutar;Açıklama\r\n'
  const row = parseStatement(header+'2024-01-01;-100,49;Kart')[0]
  it('recognizes exact signed amounts and rejects invalid dates', () => {
    expect(row.cents).toBe(BigInt(-10049))
    expect(() => parseStatement(header+'2025-02-29;1;X')).toThrow()
    expect(() => parseStatement(header+'2025-02-28;1.000,00;X')).toThrow()
    expect(compareMovements([row],[row])[0].status).toBe('Olası eşleşme')
  })
  it('keeps duplicates, unmatched and opposite movements separate', () => {
    expect(compareMovements([row,row],[row])[0].status).toBe('Çoklu kayıt')
    expect(compareMovements([row],[{...row,cents:-row.cents}]).map(r => r.status)).toEqual(['Yalnız banka','Yalnız ERP'])
  })
})
