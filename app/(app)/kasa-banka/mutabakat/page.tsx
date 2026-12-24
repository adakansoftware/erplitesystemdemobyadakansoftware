'use client'

import { useState } from 'react'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { compareMovements, parseStatement, type Movement } from '@/lib/reconciliation'
import { lira } from '@/lib/journal'

export default function ReconcilePage() {
  const {isManager} = useAuth()
  const {transactions,financeAccounts,collectionErrors,hydrated} = useErpCollections()
  const [account,setAccount] = useState('')
  const [bank,setBank] = useState<Movement[]>([])
  const [from,setFrom] = useState('')
  const [to,setTo] = useState('')
  const [error,setError] = useState('')
  const [all,setAll] = useState(false)
  if (!isManager) return <p>Bu sayfa için yönetici yetkisi gerekiyor.</p>
  if (!hydrated || collectionErrors.transactions || collectionErrors.financeAccounts) return <p>Finans verileri hazır değil.</p>
  const inRange = (row:{date:string}) => row.date >= from && row.date <= to
  const statement = bank.filter(inRange)
  const ledger = transactions.filter(t => t.financeAccountId === account && inRange(t)).map(t => ({
    date:t.date,cents:BigInt(Math.round(t.amount*100)) * BigInt(t.type === 'income' ? 1 : -1),
    description:t.id+' · '+t.description,
  }))
  const groups = compareMovements(statement,ledger)
  const pending = groups.filter(g => g.status !== 'Olası eşleşme')
  const total = (rows:Movement[]) => rows.reduce((n,r) => n+r.cents,BigInt(0))
  return <>
    <PageHeader title="Ekstre mutabakatı" description="TL banka hareketlerini tarih ve işaretli tutara göre karşılaştırın. Dosya tarayıcıda işlenir, kayıtlar değişmez."/>
    <SectionCard title="Banka ekstresi" description="UTF-8 CSV başlığı Tarih;Tutar;Açıklama olmalı. Örnek satır 2026-01-15;-125,50;Ödeme">
      <div className="grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4">
        <label>Banka hesabı<select className="block h-9 w-full rounded-lg border bg-background" value={account} onChange={e => {setAccount(e.target.value);setBank([]);setError('')}}>
          <option value="">Hesap seçin</option>
          {financeAccounts.filter(a => a.type === 'bank' && a.currency === 'TRY').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
        <label>CSV dosyası<Input key={account} type="file" accept=".csv" disabled={!account} onChange={async e => {
          const file = e.target.files?.[0]
          setBank([]); setError('')
          if (!file) return
          try {
            if (file.size > 2000000) throw new Error('Dosya sınırı 2 MB.')
            const parsed = parseStatement(await file.text()).sort((a,b) => a.date.localeCompare(b.date))
            setFrom(parsed[0].date); setTo(parsed[parsed.length-1].date); setBank(parsed)
          } catch (err) { setError(err instanceof Error ? err.message : 'Dosya okunamadı.') }
        }}/></label>
        <label>Başlangıç<Input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
        <label>Bitiş<Input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      </div>
      {error && <p role="alert">{error}</p>}
    </SectionCard>
    {bank.length > 0 && (!from || !to || from > to ? <p role="alert">Geçerli bir dönem seçin.</p> : <>
      <MetricGrid items={[{label:'Ekstre net hareket',value:lira(total(statement))},{label:'ERP net hareket',value:lira(total(ledger))},
        {label:'Fark',value:lira(total(statement)-total(ledger))},{label:'İncelenecek grup',value:String(pending.length)}]}/>
      <SectionCard title="Karşılaştırma" description="Aynı gün ve aynı tutardaki birden fazla hareket elle incelenmelidir."
        action={<Button variant="outline" onClick={() => setAll(!all)}>{all ? 'Farkları göster' : 'Tümünü göster'}</Button>}>
        <Table><TableHeader><TableRow>{['Tarih','Tutar','Ekstre','ERP','Durum'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{(all ? groups : pending).map(g => <TableRow key={g.date+'/'+g.cents}>
            <TableCell>{g.date}</TableCell><TableCell>{lira(g.cents)}</TableCell>
            {[g.bank,g.ledger].map((side,i) => <TableCell key={i}>{side.map((r,j) => <p key={j}>{r.description}</p>)}</TableCell>)}
            <TableCell>{g.status}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
        {!groups.length ? <p>Dönemde hareket yok.</p> : !pending.length && <p>Tarih ve tutar farkı bulunamadı.</p>}
      </SectionCard>
    </>)}
  </>
}
