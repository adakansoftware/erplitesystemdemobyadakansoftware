import { parseAmount } from './journal'

export type Movement = {date:string; cents:bigint; description:string}

export function parseStatement(input:string) {
  const lines = input.trim().split(/\r?\n/)
  if (lines.length > 10001) throw new Error('En fazla 10.000 satır karşılaştırılabilir.')
  if (lines[0]?.trim().toLocaleLowerCase('tr') !== 'tarih;tutar;açıklama') throw new Error('Beklenen başlık: Tarih;Tutar;Açıklama')
  if (lines.length < 2) throw new Error('Ekstre boş.')
  return lines.slice(1).map((line,i) => {
    const [date,amount,...rest] = line.split(';').map(s => s.trim())
    const value = parseAmount((amount || '').replace(/^[+-]/,''))
    const time = Date.parse(date)
    if (!rest.length || !value || value === '0' || !Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== date)
      throw new Error((i+2)+'. satırdaki tarih veya tutar geçersiz.')
    return {date,cents:BigInt(value)*(amount.startsWith('-') ? BigInt(-1) : BigInt(1)),description:rest.join(';')}
  })
}

export function compareMovements(bank:Movement[], ledger:Movement[]) {
  const groups = new Map<string,{bank:Movement[];ledger:Movement[]}>()
  for (const side of ['bank','ledger'] as const) {
    for (const row of side === 'bank' ? bank : ledger) {
      const key = row.date+'/'+row.cents
      const group = groups.get(key) ?? {bank:[],ledger:[]}
      group[side].push(row)
      groups.set(key,group)
    }
  }
  return Array.from(groups.values()).map(g => ({
    ...g, date:(g.bank[0] ?? g.ledger[0]).date, cents:(g.bank[0] ?? g.ledger[0]).cents,
    status:!g.bank.length ? 'Yalnız ERP' : !g.ledger.length ? 'Yalnız banka' :
      g.bank.length === 1 && g.ledger.length === 1 ? 'Olası eşleşme' : 'Çoklu kayıt',
  })).sort((a,b) => b.date.localeCompare(a.date))
}
