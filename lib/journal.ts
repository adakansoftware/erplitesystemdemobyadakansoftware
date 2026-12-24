export const chart: Record<string, string> = {
  '100':'Kasa', '101':'Alınan çekler', '102':'Bankalar', '103':'Verilen çekler',
  '120':'Alıcılar', '121':'Alacak senetleri', '150':'İlk madde ve malzeme',
  '151':'Yarı mamuller', '152':'Mamuller', '153':'Ticari mallar', '191':'İndirilecek KDV',
  '255':'Demirbaşlar', '257':'Birikmiş amortismanlar', '300':'Banka kredileri',
  '320':'Satıcılar', '321':'Borç senetleri', '335':'Personele borçlar',
  '360':'Ödenecek vergi ve fonlar', '391':'Hesaplanan KDV', '500':'Sermaye',
  '600':'Yurt içi satışlar', '610':'Satıştan iadeler', '621':'Satılan ticari mallar maliyeti',
  '646':'Kambiyo kârları', '656':'Kambiyo zararları', '760':'Pazarlama giderleri',
  '770':'Genel yönetim giderleri', '780':'Finansman giderleri',
}
export type EntryLine = { code:string; side:'D'|'C'; cents:string }
export type Voucher = {
  id:string; date:string; reference:string; note:string; lines:EntryLine[]
  reversalOf:string|null; author:string; number:number
}
export type Book = { vouchers:Voucher[]; closedThrough:string|null }
export function parseAmount(raw:string) {
  if (!/^\d{1,13}([.,]\d{1,2})?$/.test(raw)) return ''
  const [whole, fraction=''] = raw.split(/[.,]/)
  return BigInt(whole + fraction.padEnd(2,'0')).toString()
}
export function lira(amount:bigint) {
  const digits = (amount < 0 ? -amount : amount).toString().padStart(3,'0')
  return (amount < 0 ? '−' : '') + BigInt(digits.slice(0,-2)).toLocaleString('tr-TR') + ',' + digits.slice(-2) + ' ₺'
}
export function validVoucher(lines:EntryLine[]) {
  return lines.length >= 2 && lines.length <= 100 && new Set(lines.map(l => l.code)).size >= 2 &&
    lines.every(l => Object.hasOwn(chart,l.code) && /^[1-9]\d{0,14}$/.test(l.cents) && ['D','C'].includes(l.side)) &&
    lines.reduce((total,l) => total + (l.side === 'D' ? BigInt(l.cents) : -BigInt(l.cents)), BigInt(0)) === BigInt(0)
}
export function trialBalance(entries:Voucher[], from:string, to:string) {
  const zero = BigInt(0)
  const rows = Object.entries(chart).map(([code,name]) => ({code,name,opening:zero,debit:zero,credit:zero,closing:zero}))
  const index = new Map(rows.map(row => [row.code,row]))
  for (const v of entries) {
    if (to && v.date > to) continue
    for (const line of v.lines) {
      const row = index.get(line.code)
      if (!row) throw new Error('Tanımsız hesap')
      const value = BigInt(line.cents)
      const signed = line.side === 'D' ? value : -value
      row.closing += signed
      if (v.date < from) row.opening += signed
      else if (line.side === 'D') row.debit += value
      else row.credit += value
    }
  }
  const sum = (pattern:RegExp) => rows.filter(r => pattern.test(r.code)).reduce((n,r) => n+r.closing,zero)
  const result = rows.filter(r => /^[67]/.test(r.code)).reduce((n,r) => n+r.credit-r.debit,zero)
  return {rows, assets:sum(/^[12]/), liabilities:-sum(/^[34]/), equity:-sum(/^5/), result}
}
