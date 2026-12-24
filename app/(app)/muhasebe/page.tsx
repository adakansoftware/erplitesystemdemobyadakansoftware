'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { accounts, salesLedger, type Source } from '@/lib/accounting'
import { formatDate } from '@/lib/ui-meta'

function money(amount: bigint) {
  const digits = amount.toString().padStart(3, '0')
  return BigInt(digits.slice(0, -2)).toLocaleString('tr-TR') + ',' + digits.slice(-2) + ' ₺'
}

export default function AccountingPage() {
  const { currentUser, isManager } = useAuth()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [tab, setTab] = useState('balance')
  const [page, setPage] = useState(0)
  const query = useQuery({
    queryKey: ['sales-ledger', currentUser?.tenantId, currentUser?.id],
    enabled: isManager,
    queryFn: ({ signal }) => api.get<Source[]>('/reports/sales-ledger', signal),
  })
  const report = useMemo(() => salesLedger(query.data ?? [], from, to), [query.data, from, to])
  const sheets = useMemo(() => [
    { title: 'Mizan', headers: ['Kod', 'Hesap', 'Borç', 'Alacak', 'Borç bakiye', 'Alacak bakiye'],
      rows: report.balance.map(b => [b.code, accounts[b.code], b.debit, b.credit,
        b.net > 0 ? b.net : BigInt(0), b.net < 0 ? -b.net : BigInt(0)]) },
    { title: 'Yevmiye', headers: ['Tarih', 'Fatura', 'Belge', 'Müşteri', 'Hesap', 'Borç', 'Alacak'],
      rows: report.lines.map(l => [l.date, l.invoice, l.document, l.customer, l.code + ' · ' + accounts[l.code], l.debit, l.credit]) },
    { title: 'Kontrol', headers: ['Fatura tarihi', 'Fatura', 'Kontrol nedeni'],
      rows: report.issues.map(i => [i.date, i.invoice, i.reason]) },
  ], [report])
  const sheet = sheets[tab === 'balance' ? 0 : tab === 'journal' ? 1 : 2]
  const invalid = !!(to && from && from > to)
  async function exportReport() {
    try {
      const { downloadExcel } = await import('@/lib/excel')
      await downloadExcel('Satis-onizleme-' + (from || 'ilk') + '-' + (to || 'son'), sheets.map(s => ({
        ...s, rows: s.rows.map(row => row.map(v => typeof v !== 'bigint' ? v :
          v.toString().length > 15 ? money(v) : Number(v) / 100)),
      })))
    } catch { toast.error('Excel dosyası oluşturulamadı.') }
  }
  if (!isManager) return <p>Bu rapora yalnızca yönetici ve müdürler erişebilir.</p>
  return <>
    <PageHeader title="Muhasebe" description="Satış ve tahsilat önizlemesi · TL">
      <Button render={<Link href="/muhasebe/defter">Fişler ve mizan</Link>} />
      <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw />Yenile</Button>
      <Button disabled={!query.isSuccess || invalid} onClick={exportReport}><Download />Excel indir</Button>
    </PageHeader>
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label>Başlangıç<Input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(0) }} /></label>
      <label>Bitiş<Input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(0) }} /></label>
      <Button variant="ghost" onClick={() => { setFrom(''); setTo(''); setPage(0) }}>Tüm tarihler</Button>
    </div>
    {invalid ? <p role="alert">Başlangıç tarihi bitişten sonra olamaz.</p>
      : query.isError ? <p role="alert">Rapor alınamadı. Yenile düğmesiyle tekrar deneyin.</p>
      : query.isPending ? <p role="status">Hesaplar hazırlanıyor…</p> : <>
      <MetricGrid items={[
        { label: 'Toplam borç', value: money(report.debit) },
        { label: 'Toplam alacak', value: money(report.credit) },
        { label: 'Yevmiye satırı', value: String(report.lines.length) },
        { label: 'Kontrol gereken fatura', value: String(report.issues.length) },
      ]} />
      <SectionCard title="Dönem hareketleri" description="Yurt içi satış varsayımıyla hesaplanır. Açılış bakiyesi, alışlar ve bağımsız kasa hareketleri kapsam dışıdır. Resmî deftere kayıt yapılmaz.">
        <Tabs value={tab} onValueChange={v => { setTab(v); setPage(0) }}>
          <TabsList aria-label="Rapor seçimi">
            <TabsTrigger value="balance">Mizan</TabsTrigger>
            <TabsTrigger value="journal">Yevmiye</TabsTrigger>
            <TabsTrigger value="issues">Kontrol ({report.issues.length})</TabsTrigger>
          </TabsList>
        </Tabs>
        {report.issues.length > 0 && <p className="my-3 text-sm text-amber-700">Kontrol listesindeki sorunlu hareketler toplamlara dahil edilmedi.</p>}
        <Table>
          <TableHeader><TableRow>{sheet.headers.map(h => <TableHead key={h} className={/Borç|Alacak/.test(h) ? 'text-right' : ''}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {sheet.rows.slice(page * 50, page * 50 + 50).map((row, index) =>
              <TableRow key={index}>{row.map((v, j) =>
                <TableCell key={j} className={typeof v === 'bigint' ? 'text-right tabular-nums' : ''}>
                  {typeof v === 'bigint' ? (v ? money(v) : '—') : sheet.headers[j] === 'Fatura'
                    ? <Link className="text-primary underline" href={'/faturalar/' + encodeURIComponent(v)}>{v}</Link>
                    : j === 0 && tab !== 'balance' ? formatDate(v) : v}
                </TableCell>)}</TableRow>)}
          </TableBody>
        </Table>
        {!sheet.rows.length && <p className="py-8 text-center text-sm text-muted-foreground">{tab === 'issues' ? 'Kontrol gereken fatura yok.' : 'Bu dönemde hareket yok.'}</p>}
        {sheet.rows.length > 50 && <div className="flex items-center justify-end gap-3 text-sm">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Önceki</Button>
          {page + 1} / {Math.ceil(sheet.rows.length / 50)}
          <Button variant="outline" disabled={(page + 1) * 50 >= sheet.rows.length} onClick={() => setPage(page + 1)}>Sonraki</Button>
        </div>}
      </SectionCard>
    </>}
  </>
}
