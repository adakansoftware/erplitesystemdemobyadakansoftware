'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api/client'
import { useAuth } from '@/hooks/use-auth'
import { istanbulDate } from '@/lib/data/follow-up'
import { chart, lira, parseAmount, trialBalance, validVoucher, type Book, type EntryLine } from '@/lib/journal'

const initial = () => [{code:'102',amount:'',side:'D' as const},{code:'120',amount:'',side:'C' as const}]
type Row = {code:string; amount:string; side:EntryLine['side']}
const select = 'h-9 min-w-0 rounded-lg border bg-background px-2'

export default function JournalPage() {
  const {currentUser,isManager,isAdmin} = useAuth()
  const today = istanbulDate()
  const [date,setDate] = useState(today)
  const [reference,setReference] = useState('')
  const [note,setNote] = useState('')
  const [rows,setRows] = useState<Row[]>(initial)
  const [busy,setBusy] = useState(false)
  const [from,setFrom] = useState('')
  const [to,setTo] = useState(today)
  const [showAll,setShowAll] = useState(false)
  const book = useQuery({
    queryKey:['journal',currentUser?.tenantId,currentUser?.id], enabled:isManager,
    queryFn:({signal}) => api.get<Book>('/journal',signal),
  })
  const balance = useMemo(() => trialBalance(book.data?.vouchers ?? [],from,to),[book.data,from,to])
  if (!isManager) return <p>Bu sayfaya erişim yetkiniz yok.</p>
  if (book.isError) return <Button onClick={() => void book.refetch()}>Defter alınamadı. Tekrar dene</Button>
  if (!book.data) return <p role="status">Defter açılıyor…</p>
  const {vouchers,closedThrough} = book.data
  const reversed = new Set(vouchers.map(v => v.reversalOf))
  const lines = rows.map(r => ({code:r.code,side:r.side,cents:parseAmount(r.amount)}))
  const total = (side:string) => lines.reduce((n,l) => n + BigInt(l.side === side && l.cents || '0'), BigInt(0))
  const invalid = !date || date > today || (!!closedThrough && date <= closedThrough)
  const patch = (index:number, changes:Partial<Row>) => setRows(rows.map((r,i) => i === index ? {...r,...changes} : r))
  async function save(payload:Record<string,unknown>) {
    if (busy) return
    setBusy(true)
    try {
      await api.post('/journal',{...payload,date})
      if (payload.kind === 'post') { setRows(initial()); setReference(''); setNote('') }
      toast.success('Defter güncellendi.')
      await book.refetch()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Kayıt başarısız.') }
    finally { setBusy(false) }
  }
  return <>
    <PageHeader title="Muhasebe fişleri" description="Manuel TL defteri. Satış önizlemesi bu deftere otomatik aktarılmaz.">
      <Button variant="outline" render={<Link href="/muhasebe">Satış önizlemesi</Link>} />
    </PageHeader>
    <SectionCard title="Yeni fiş" description={closedThrough ? closedThrough+' dahil önceki tarihler kapalı.' : 'İşlem tarihi ters kayıt ve dönem kapatma için de kullanılır.'}>
      <fieldset disabled={busy} className="space-y-3 text-sm">
        <div className="grid gap-3 md:grid-cols-[180px_1fr_2fr]">
          <label>İşlem tarihi<Input type="date" max={today} value={date} onChange={e => setDate(e.target.value)} /></label>
          <label>Belge referansı<Input maxLength={80} placeholder="Örn. BNK-001" value={reference} onChange={e => setReference(e.target.value)} /></label>
          <label>Açıklama<Input maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label>
        </div>
        {rows.map((r,i) => <div key={i} className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1fr_1fr_auto]">
          <select className={select} aria-label={'Hesap '+(i+1)} value={r.code} onChange={e => patch(i,{code:e.target.value})}>
            {Object.entries(chart).map(([code,name]) => <option key={code} value={code}>{code} · {name}</option>)}
          </select>
          <select className={select} aria-label={'Yön '+(i+1)} value={r.side} onChange={e => patch(i,{side:e.target.value as Row['side']})}>
            <option value="D">Borç</option><option value="C">Alacak</option>
          </select>
          <Input aria-label={'Tutar '+(i+1)} inputMode="decimal" placeholder="0,00" value={r.amount} onChange={e => patch(i,{amount:e.target.value})}/>
          <Button variant="outline" disabled={rows.length <= 2} onClick={() => setRows(rows.filter((_,j) => i !== j))}>Kaldır</Button>
        </div>)}
        {invalid && <p role="alert">Açık dönemde, bugünü geçmeyen bir tarih seçin.</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={rows.length >= 100} onClick={() => setRows([...rows,{code:'391',side:'C',amount:''}])}>Satır ekle</Button>
          <span className="flex-1 tabular-nums">Borç {lira(total('D'))} · Alacak {lira(total('C'))} · Fark {lira(total('D')-total('C'))}</span>
          <Button disabled={invalid || !validVoucher(lines) || !reference.trim() || note.trim().length < 2}
            onClick={() => void save({kind:'post',reference,note,lines})}>Fişi kaydet</Button>
        </div>
      </fieldset>
    </SectionCard>
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label>Dönem başı<Input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label>Dönem sonu<Input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      <Button variant="outline" onClick={() => setShowAll(!showAll)}>{showAll ? 'Hareketli hesaplar' : 'Tüm hesap planı'}</Button>
    </div>
    {to && from > to ? <p role="alert">Tarih aralığını düzeltin.</p> : <>
      <MetricGrid items={[
        {label:'Varlıklar',value:lira(balance.assets)}, {label:'Borçlar',value:lira(balance.liabilities)},
        {label:'Özkaynak hesapları',value:lira(balance.equity)}, {label:'Dönem sonucu',value:lira(balance.result)},
      ]}/>
      <SectionCard title="Mizan" description="Devir ve kapanışta eksi işareti alacak bakiyesini gösterir.">
        <Table><TableHeader><TableRow>{['Hesap','Devir','Borç','Alacak','Kapanış'].map(h => <TableHead className="text-right first:text-left" key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{balance.rows.filter(r => showAll || r.opening || r.debit || r.credit).map(r =>
            <TableRow key={r.code}><TableCell>{r.code} · {r.name}</TableCell>
              {[r.opening,r.debit,r.credit,r.closing].map((n,i) => <TableCell className="text-right tabular-nums" key={i}>{lira(n)}</TableCell>)}
            </TableRow>)}</TableBody>
        </Table>
        {!vouchers.length && <p className="py-4 text-sm">Henüz fiş kaydedilmedi.</p>}
      </SectionCard>
      <SectionCard title="Yevmiye" description="Ayrıntılar için fişi açın. Ters kayıt, asıl fişi koruyarak borç ve alacak yönlerini değiştirir.">
        {vouchers.filter(v => v.date >= from && (!to || v.date <= to)).map(v => <details key={v.id} className="border-b py-3 text-sm">
          <summary className="cursor-pointer">#{v.number} · {v.date} · {v.reference} · {v.note} {reversed.has(v.id) && '· Ters kaydı var'}</summary>
          {v.lines.map((l,i) => <p key={i} className="my-2">{l.code} {chart[l.code]} · {l.side === 'D' ? 'Borç' : 'Alacak'} {lira(BigInt(l.cents))}</p>)}
          {!reversed.has(v.id) && !v.reversalOf && <Button variant="outline" disabled={busy || invalid || date < v.date}
            onClick={() => { if (confirm(v.reference+' için '+date+' tarihinde ters kayıt oluşturulsun mu?')) void save({kind:'reverse',id:v.id}) }}>Ters kayıt oluştur</Button>}
        </details>)}
      </SectionCard>
    </>}
    {isAdmin && <SectionCard title="Dönem kilidi" description="Yalnızca manuel defteri kapatır. Seçili işlem tarihine kadar yeni fiş girilemez. Uygulamada geri açma işlemi yoktur.">
      <Button disabled={busy || invalid} variant="outline" onClick={() => {
        if (prompt('Kalıcı kapatma için işlem tarihini yazın ('+date+').') === date) void save({kind:'close'})
      }}>{date} dahil dönemi kapat</Button>
    </SectionCard>}
  </>
}
