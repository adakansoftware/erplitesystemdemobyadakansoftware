'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { ArrowLeft, Pencil, Plus, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { PageHeader } from '@/components/shared/page-header'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAppSettings } from '@/hooks/use-app-settings'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { lineTotal, quotationStatusMeta, quotationTotals, type QuotationStatus } from '@/lib/data/quotations'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'
import { DocumentEditor } from './document-editor'
import { ExcelExport } from './excel-actions'
import { searchText } from './product-filter'

function QuotationLoadError({ retry }: { retry: () => Promise<unknown> }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
      Teklifler güncellenemedi.
      <Button variant="outline" onClick={() => void retry()}>Tekrar dene</Button>
    </div>
  )
}

export function QuotationsPageClient() {
  const { quotations, hydrated, collectionErrors, refreshQuotations } = useErpCollections()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const failed = collectionErrors.quotations

  if (!hydrated) return <p role="status">Teklifler yükleniyor…</p>
  if (failed && !quotations.length) return <QuotationLoadError retry={refreshQuotations} />

  const terms = searchText(query).split(/\s+/).filter(Boolean)
  const rows = quotations.map(item => ({ item, totals: quotationTotals(item.lines) }))
  const matches = rows.filter(({ item }) => {
    if (status && item.status !== status) return false
    if (!terms.length) return true
    const text = searchText([
      item.id, item.customer, item.currentAccountId, item.relatedInvoice,
      ...item.lines.flatMap(line => [line.product, line.productId]),
    ].join(' '))
    return terms.every(term => text.includes(term))
  }).sort((a, b) => b.item.date.localeCompare(a.item.date) || b.item.id.localeCompare(a.item.id))

  return (
    <>
      <PageHeader title="Teklifler">
        <ExcelExport name="teklifler" sheets={() => [{
          title: 'Teklifler',
          headers: ['Teklif', 'Müşteri', 'Cari kodu', 'Tarih', 'Geçerlilik', 'Durum', 'Ara toplam', 'KDV (₺)', 'Toplam', 'Fatura'],
          rows: matches.map(({ item, totals }) => [
            item.id, item.customer, item.currentAccountId ?? '', item.date, item.validUntil,
            quotationStatusMeta[item.status].label, totals.subtotal, totals.tax, totals.total, item.relatedInvoice ?? '',
          ]),
        }]} />
        <Button size="lg" render={<Link href="/teklifler/yeni"><Plus />Yeni teklif</Link>} />
      </PageHeader>
      {failed && <QuotationLoadError retry={refreshQuotations} />}
      <MetricGrid items={[
        { label: 'Tüm teklifler', value: formatNumber(rows.length) },
        { label: 'Kabul edilen', value: formatNumber(quotations.filter(item => item.status === 'accepted').length) },
        { label: 'Bekleyen', value: formatNumber(quotations.filter(item => ['sent', 'draft'].includes(item.status)).length) },
        { label: 'Teklif toplamı', value: formatCurrency(rows.reduce((sum, row) => sum + row.totals.total, 0)) },
      ]} />
      <section className="overflow-hidden rounded-xl border bg-card" aria-label="Teklif listesi">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <SearchInput ariaLabel="Teklif ara" placeholder="Teklif no, müşteri veya ürün ara"
            value={query} onChange={setQuery} className="min-w-48 flex-1 sm:max-w-sm" inputClassName="h-9" />
          <select aria-label="Teklif durumu" className="h-9 rounded-lg border bg-card px-2 text-sm"
            value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">Tüm durumlar</option>
            {Object.entries(quotationStatusMeta).map(([value, meta]) => (
              <option key={value} value={value}>{meta.label}</option>
            ))}
          </select>
          {(query || status) && <Button variant="ghost" onClick={() => { setQuery(''); setStatus('') }}>Temizle</Button>}
          <span role="status" className="ml-auto text-xs text-muted-foreground">
            {matches.length} kayıt{(query || status) && ' · ' + formatCurrency(matches.reduce((sum, row) => sum + row.totals.total, 0))}
          </span>
        </div>
        {matches.length ? (
          <Table>
            <TableHeader className="bg-muted/60">
              <TableRow>
                <TableHead className="pl-4">Müşteri</TableHead>
                <TableHead className="hidden lg:table-cell">Teklif tarihi</TableHead>
                <TableHead className="hidden sm:table-cell">Geçerlilik</TableHead>
                <TableHead>Durum</TableHead>
                <TableHead className="pr-4 text-right">Toplam</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {matches.map(({ item, totals }) => {
                const meta = quotationStatusMeta[item.status]
                return (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-[35vw] whitespace-normal py-3 pl-4">
                      <p className="truncate font-medium">{item.customer}</p>
                      <Link href={'/teklifler/' + item.id} className="inline-block break-words text-xs text-primary hover:underline">
                        {item.id}
                      </Link>
                      <p className="text-xs text-muted-foreground sm:hidden">{formatDate(item.validUntil)} tarihine kadar</p>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground lg:table-cell">{formatDate(item.date)}</TableCell>
                    <TableCell className="hidden sm:table-cell">{formatDate(item.validUntil)}</TableCell>
                    <TableCell>
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                      {item.relatedInvoice && <Link className="mt-1 block text-xs text-primary hover:underline"
                        href={'/faturalar/' + item.relatedInvoice}>{item.relatedInvoice}</Link>}
                    </TableCell>
                    <TableCell className="pr-4 text-right font-medium tabular-nums">{formatCurrency(totals.total)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {quotations.length ? 'Filtreye uygun teklif yok.' : 'Henüz teklif yok.'}
          </p>
        )}
      </section>
    </>
  )
}

export function NewQuotationPageClient() {
  return <DocumentEditor kind="quotation" />
}

export function QuotationDetailPageClient() {
  const { isManager } = useAuth()
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const { settings } = useAppSettings()
  const {
    convertQuotationToInvoice, getQuotationById, updateQuotationStatus, refreshQuotations,
    hydrated, collectionErrors, getProductById, getCurrentAccountById,
  } = useErpCollections()
  const currentQuotation = getQuotationById(params.id)
  const [isEditing, setIsEditing] = useState(false)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  if (!hydrated && !currentQuotation) return <p role="status">Teklif yükleniyor…</p>
  if (collectionErrors.quotations) return <QuotationLoadError retry={refreshQuotations} />
  if (!currentQuotation) {
    return (
      <SectionCard title="Teklif bulunamadı">
        <Button render={<Link href="/teklifler">Teklif listesine dön</Link>} />
      </SectionCard>
    )
  }

  const { id, customer, currentAccountId, status, lines, relatedInvoice } = currentQuotation
  const meta = quotationStatusMeta[status]
  const totals = quotationTotals(lines)
  const draft = status === 'draft' && !relatedInvoice
  const sent = status === 'sent' && !relatedInvoice
  const canConvert = isManager && !relatedInvoice && ['draft', 'sent', 'accepted'].includes(status)
  const email = currentAccountId && getCurrentAccountById(currentAccountId)?.email

  if (isEditing && draft) {
    return <DocumentEditor key={id} kind="quotation" quotation={currentQuotation} close={() => setIsEditing(false)} />
  }

  async function apply(action: QuotationStatus | 'convert') {
    if (busy.current) return
    busy.current = true
    setPending(true)
    try {
      if (action === 'convert') {
        const invoice = await convertQuotationToInvoice(id)
        if (!invoice?.id) throw new Error('Fatura bilgisi alınamadı. Teklifi yenileyin.')
        toast.success('Teklif faturaya dönüştürüldü.')
        router.push('/faturalar/' + invoice.id)
      } else {
        const updated = await updateQuotationStatus(id, action)
        if (updated?.id !== id) throw new Error('Teklif durumu doğrulanamadı. Teklifi yenileyin.')
        toast.success('Teklif durumu güncellendi.')
      }
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Teklif işlemi tamamlanamadı.')
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <>
      <div className="print-document print-only rounded-lg border p-6">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-lg font-semibold">{settings.companyName}</p>
            <p className="mt-1 text-sm">{settings.companyAddress}</p>
            <p className="mt-1 text-sm">{[settings.taxOffice, settings.taxNumber].filter(Boolean).join(' / ')}</p>
            <p className="mt-1 text-sm">{[settings.phone, settings.email].filter(Boolean).join(' · ')}</p>
          </div>
          <p className="text-right text-lg font-semibold">Teklif · {id}</p>
        </div>
      </div>
      <Link href="/teklifler" className="flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-primary print:hidden">
        <ArrowLeft className="size-4" /> Teklifler
      </Link>
      <PageHeader title={id} className="print:hidden">
        {draft && <Button variant="outline" disabled={pending} onClick={() => setIsEditing(true)}><Pencil />Düzenle</Button>}
        <Button variant="outline" onClick={() => window.print()}><Printer />Yazdır / PDF</Button>
        <Button render={<Link href="/teklifler/yeni"><Plus />Yeni teklif</Link>} />
      </PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] print:block">
        <article className="min-w-0 rounded-xl border bg-card p-5 sm:p-7">
          <div className="flex flex-wrap justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Müşteri</p>
              <h2 className="mt-1 break-words text-lg font-semibold">{customer}</h2>
              {currentAccountId && <Link className="text-xs text-primary hover:underline print:hidden"
                href={'/cari-hesaplar/' + currentAccountId}>{currentAccountId}</Link>}
            </div>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Teklif tarihi</dt><dd>{formatDate(currentQuotation.date)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Geçerlilik</dt><dd>{formatDate(currentQuotation.validUntil)}</dd>
              </div>
            </dl>
          </div>
          <div className="mt-6 flex justify-between gap-3 border-b pb-3 text-sm font-medium">
            <span>Ürün ve hizmetler</span>
            <span>KDV dahil</span>
          </div>
          <ul className="divide-y">
            {lines.map((line, index) => (
              <li key={index} className="flex break-inside-avoid flex-wrap items-center justify-between gap-3 py-4 text-sm">
                <div className="min-w-0">
                  <p className="break-words font-medium">{line.product}</p>
                  {line.productId && <p className="text-xs text-muted-foreground">
                    {getProductById(line.productId)?.sku || line.productId}
                  </p>}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatNumber(line.quantity)} × {formatCurrency(line.unitPrice)} · KDV %{formatNumber(line.taxRate)}
                  </p>
                </div>
                <span className="font-medium tabular-nums">{formatCurrency(lineTotal(line))}</span>
              </li>
            ))}
          </ul>
          {currentQuotation.note && <p className="mt-5 whitespace-pre-line break-words border-l-2 border-primary/40 pl-3 text-sm">
            {currentQuotation.note}
          </p>}
        </article>
        <aside className="flex break-inside-avoid flex-col gap-4 rounded-xl border bg-card p-5 text-sm tabular-nums print:mt-4">
          <div className="flex items-center justify-between font-medium">Teklif durumu <Badge variant={meta.variant}>{meta.label}</Badge></div>
          <p className="flex justify-between text-muted-foreground">Ara toplam <span>{formatCurrency(totals.subtotal)}</span></p>
          <p className="flex justify-between text-muted-foreground">KDV <span>{formatCurrency(totals.tax)}</span></p>
          <div className="border-t pt-4">
            <p className="text-xs text-muted-foreground">Genel toplam</p>
            <p className="mt-1 break-words text-2xl font-semibold tracking-tight">{formatCurrency(totals.total)}</p>
          </div>
          {relatedInvoice && <Link className="text-primary hover:underline print:hidden"
            href={'/faturalar/' + relatedInvoice}>Bağlı fatura · {relatedInvoice}</Link>}
          {canConvert && <Button disabled={pending} onClick={() => void apply('convert')}>Faturaya çevir</Button>}
          {draft && (
            <div className="grid gap-2 print:hidden">
              <Button variant="outline" aria-describedby="quotation-notification" disabled={pending} onClick={() => void apply('sent')}>Gönderildi olarak işaretle</Button>
              <p id="quotation-notification" className="break-words text-xs text-muted-foreground">
                {email ? 'E-posta ayarları etkinse ' + email + ' adresine bildirim gönderilir.' :
                  'Kayıtlı e-posta adresi yoksa yalnızca teklif durumu değişir.'}
              </p>
            </div>
          )}
          {sent && (
            <div className="flex flex-wrap gap-2 print:hidden">
              <Button className="flex-1" variant="outline" disabled={pending} onClick={() => void apply('accepted')}>Kabul edildi</Button>
              <Button className="flex-1" variant="outline" disabled={pending} onClick={() => void apply('rejected')}>Reddedildi</Button>
            </div>
          )}
          {sent && <Button variant="ghost" disabled={pending} onClick={() => void apply('expired')}>Süresi doldu</Button>}
        </aside>
      </div>
    </>
  )
}
