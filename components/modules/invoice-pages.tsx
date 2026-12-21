'use client'

import { useAuth } from '@/hooks/use-auth'
import { useListFilter } from '@/hooks/use-list-filter'
import { dueWindow, istanbulDate } from '@/lib/data/follow-up'
import { useInvoices } from '@/hooks/queries/use-invoices'
import { InvoiceEditor } from './invoice-editor'
import { ArchiveTest } from './archive-test'
import { ExcelExport } from './excel-actions'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, Printer, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/page-header'
import {
  SectionCard,
} from '@/components/shared/module-primitives'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useAppSettings } from '@/hooks/use-app-settings'
import { useErpCollections } from '@/hooks/use-erp-store'
import { invoiceStatusMeta, invoiceTotals } from '@/lib/data/invoices'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'

export function InvoicesPageClient() {
  const { isManager } = useAuth()
  const { data: invoices = [], isLoading, isError, refetch } = useInvoices()
  const paidTotal = invoices
    .filter((item) => item.status === 'paid')
    .reduce((sum, item) => sum + invoiceTotals(item.lines).total, 0)
  const receivableTotal = invoices
    .filter((item) => ['sent', 'overdue'].includes(item.status))
    .reduce((sum, item) => sum + invoiceTotals(item.lines).total, 0)

  const [query, setQuery] = useState('')
  const [status, setStatus] = useListFilter('durum', [...Object.keys(invoiceStatusMeta), 'open', 'week'])
  const isDue = dueWindow(istanbulDate())
  const byDueDate = ['overdue', 'week', 'open'].includes(status)
  const matches = invoices.filter((item) =>
    (status === 'week' ? isDue(item) : status === 'open' ? ['sent', 'overdue'].includes(item.status) : !status || item.status === status) &&
    [item.id, item.customer].some((text) => text.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')))
  ).sort((a, b) => byDueDate ? a.dueDate.localeCompare(b.dueDate) : b.issueDate.localeCompare(a.issueDate))

  if (isLoading) return <p role="status">Faturalar yükleniyor…</p>
  if (isError) return <div role="alert">Faturalar yüklenemedi. <Button variant="outline" onClick={() => void refetch()}>Tekrar dene</Button></div>

  return (
    <>
      <PageHeader title="Faturalar">
        <ExcelExport name="faturalar" sheets={() => [{
          title:'Faturalar', headers:['Belge','Müşteri','Tarih','Vade','Durum','Ara toplam','KDV (₺)','Toplam'],
          rows:matches.map(row => {
            const sum = invoiceTotals(row.lines)
            return [row.id,row.customer,row.issueDate,row.dueDate,invoiceStatusMeta[row.status].label,sum.subtotal,sum.tax,sum.total]
          }),
        }]} />
        {isManager && <Button size="lg" render={<Link href="/faturalar/yeni"><Plus />Yeni fatura</Link>} />}
      </PageHeader>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-4">
        {[
          ['Fatura sayısı', formatNumber(invoices.length)],
          ['Tahsil edilen', formatCurrency(paidTotal)],
          ['Açık alacak', formatCurrency(receivableTotal)],
          ['Vadesi geçen', formatNumber(invoices.filter((item) => item.status === 'overdue').length)],
        ].map(([label, value]) => (
          <div key={label} className="bg-card p-4">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] md:text-xl">{value}</dd>
          </div>
        ))}
      </dl>
      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <SearchInput className="min-w-40 flex-1 sm:max-w-sm" placeholder="Müşteri veya fatura no ara" value={query} onChange={setQuery} inputClassName="h-9" />
          <select aria-label="Fatura durumu" className="h-9 rounded-lg border bg-card px-2 text-sm" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Tüm durumlar</option>
            <option value="open">Açık faturalar</option>
            <option value="week">Vade · Önümüzdeki 7 gün</option>
            {Object.entries(invoiceStatusMeta).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}
          </select>
          {(status || query) && <Button size="sm" variant="ghost" onClick={() => { setQuery(''); setStatus('') }}>Temizle</Button>}
          <span className="ml-auto text-xs text-muted-foreground" role="status">
            {matches.length} kayıt{(status || query) && ' · ' + formatCurrency(matches.reduce((sum, item) => sum + invoiceTotals(item.lines).total, 0))}
          </span>
        </div>
        <Table>
          <TableHeader className="bg-muted/60">
            <TableRow>
              <TableHead className="pl-4">Müşteri</TableHead>
              <TableHead className="hidden lg:table-cell">Tarih</TableHead>
              <TableHead className="hidden sm:table-cell">Vade</TableHead>
              <TableHead>Durum</TableHead>
              <TableHead className="pr-4 text-right">Toplam</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {matches.map((invoice) => {
              const meta = invoiceStatusMeta[invoice.status]
              return (
                <TableRow key={invoice.id}>
                  <TableCell className="max-w-[34vw] py-3 pl-4">
                    <Link href={'/faturalar/' + invoice.id} className="block font-medium hover:text-primary">
                      <span className="block truncate">{invoice.customer}</span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">{invoice.id}</span>
                      <span className="block text-xs font-normal text-muted-foreground sm:hidden">Vade {formatDate(invoice.dueDate)}</span>
                    </Link>
                    {invoice.relatedQuotation && <Link href={'/teklifler/' + invoice.relatedQuotation} className="text-xs text-primary">{invoice.relatedQuotation}</Link>}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">{formatDate(invoice.issueDate)}</TableCell>
                  <TableCell className="hidden sm:table-cell">{formatDate(invoice.dueDate)}</TableCell>
                  <TableCell><Badge variant={meta.variant}>{meta.label}</Badge></TableCell>
                  <TableCell className="pr-4 text-right font-medium tabular-nums">
                    <Link href={'/faturalar/' + invoice.id}>{formatCurrency(invoiceTotals(invoice.lines).total)}</Link>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {!matches.length && <p className="p-8 text-center text-sm text-muted-foreground">{invoices.length ? 'Filtreye uygun fatura yok.' : 'Henüz fatura yok.'}</p>}
      </section>
    </>
  )
}

export function NewInvoicePageClient() {
  return <InvoiceEditor />
}

export function InvoiceDetailPageClient() {
  const { isManager } = useAuth()
  const params = useParams<{ id: string }>()
  const { getInvoiceById, hydrated, updateInvoiceStatus } = useErpCollections()
  const { settings } = useAppSettings()
  const invoice = getInvoiceById(params.id)
  const [isEditing, setIsEditing] = useState(false)
  if (hydrated && !invoice) {
    return (
      <SectionCard
        title="Fatura Bulunamadı"
      >
        <Button render={<Link href="/faturalar">Fatura listesine don</Link>} />
      </SectionCard>
    )
  }

  if (!invoice) {
    return null
  }

  const currentInvoice = invoice
  const meta = invoiceStatusMeta[currentInvoice.status]
  const totals = invoiceTotals(currentInvoice.lines)
  const draftEditable = isManager && currentInvoice.status === 'draft'
  if (isEditing && draftEditable) {
    return <InvoiceEditor key={invoice.id} invoice={invoice} close={() => setIsEditing(false)} />
  }

  async function handleStatusChange(status: typeof currentInvoice.status) {
    const updated = await updateInvoiceStatus(currentInvoice.id, status).catch((error: Error) => {
      toast.error(error.message)
      return false
    })
    if (updated === false) return

    if (!updated) {
      toast.error('Fatura durumu guncellenemedi')
      return
    }

    toast.success('Fatura durumu guncellendi')
    setIsEditing(false)
  }

  return (
    <>
      <div className="print-document print-only rounded-lg border p-6">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-lg font-semibold">{settings.companyName}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {settings.companyAddress}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {settings.taxOffice} / {settings.taxNumber}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {settings.phone} - {settings.email}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">{invoice.id}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Müşteri: {invoice.customer}
            </p>
          </div>
        </div>
      </div>
      <Link href="/faturalar" className="flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-primary">
        <ArrowLeft className="size-4" /> Faturalar
      </Link>
      <PageHeader title={currentInvoice.id}>
        {draftEditable && (
          <Button variant="outline" onClick={() => setIsEditing(true)}>
            Düzenle
          </Button>
        )}
        <Button variant="outline" onClick={() => window.print()}><Printer /> Yazdır / PDF</Button>
        <ArchiveTest key={currentInvoice.id} id={currentInvoice.id} />
        {isManager && <Button render={<Link href="/faturalar/yeni"><Plus />Yeni fatura</Link>} />}
      </PageHeader>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <article className="min-w-0 rounded-xl border bg-card p-5 sm:p-7">
            <div className="flex flex-wrap justify-between gap-5">
              <div>
                <p className="text-xs text-muted-foreground">Müşteri</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight">{currentInvoice.customer}</h2>
                {currentInvoice.relatedQuotation && <Link className="text-sm text-primary" href={'/teklifler/' + currentInvoice.relatedQuotation}>Teklif {currentInvoice.relatedQuotation}</Link>}
              </div>
              <div className="flex gap-5 text-sm">
                <div><p className="mb-1 text-xs text-muted-foreground">Düzenleme</p>{formatDate(currentInvoice.issueDate)}</div>
                <div><p className="mb-1 text-xs text-muted-foreground">Vade</p>{formatDate(currentInvoice.dueDate)}</div>
              </div>
            </div>
            <div className="mt-7 flex justify-between border-b pb-2 text-xs font-medium text-muted-foreground">
              <span>Ürün / Hizmet</span><span>KDV hariç tutar</span>
            </div>
            {currentInvoice.lines.map((line, index) => (
              <div key={index} className="flex items-center justify-between gap-3 border-b py-4 text-sm">
                <div>
                  <p className="font-medium">{line.product}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{line.quantity} × {formatCurrency(line.unitPrice)} · KDV %{line.taxRate}</p>
                </div>
                <span className="font-medium tabular-nums">{formatCurrency(line.quantity * line.unitPrice)}</span>
              </div>
            ))}
            {currentInvoice.note && <p className="mt-7 border-l-2 border-primary/40 pl-3 text-sm text-muted-foreground">{currentInvoice.note}</p>}
          </article>
          <aside className="flex flex-col gap-4 rounded-xl border bg-card p-5 text-sm tabular-nums">
            <div className="flex items-center justify-between font-medium">Fatura durumu <Badge variant={meta.variant}>{meta.label}</Badge></div>
            <p className="flex justify-between text-muted-foreground">Ara toplam <span>{formatCurrency(totals.subtotal)}</span></p>
            <p className="flex justify-between text-muted-foreground">KDV <span>{formatCurrency(totals.tax)}</span></p>
            <div className="border-t pt-4">
              <p className="text-xs text-muted-foreground">Genel toplam</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight">{formatCurrency(totals.total)}</p>
            </div>
        {draftEditable ? (
          <Button
            variant="default"
            onClick={() => void handleStatusChange('sent')}
          >
            Gönderildi olarak işaretle
          </Button>
        ) : null}
        {isManager && (currentInvoice.status === 'sent' || currentInvoice.status === 'overdue') ? (
          <Button onClick={() => void handleStatusChange('paid')}>Tahsil edildi</Button>
        ) : null}
        {isManager && currentInvoice.status !== 'paid' && currentInvoice.status !== 'cancelled' ? (
          <Button
            variant="ghost" className="text-destructive"
            onClick={() => void handleStatusChange('cancelled')}
          >
            Faturayı iptal et
          </Button>
        ) : null}
          </aside>
        </div>
    </>
  )
}
