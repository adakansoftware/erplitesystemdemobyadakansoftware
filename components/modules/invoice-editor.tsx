'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { ArrowLeft, Check, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useErpCollections } from '@/hooks/use-erp-store'
import { invoiceTotals, type Invoice } from '@/lib/data/invoices'

const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' })
const emptyLine = { product: '', quantity: '1', unitPrice: '', taxRate: '20' }

function dateAfter(date: string, days: number) {
  const next = new Date(date + 'T00:00:00Z')
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

export function InvoiceEditor({ invoice, close }: { invoice?: Invoice; close?: () => void }) {
  const { products, currentAccounts, createInvoice, updateInvoice } = useErpCollections()
  const router = useRouter()
  const [customer, setCustomer] = useState(invoice?.customer ?? '')
  const [issue, setIssue] = useState(() => invoice?.issueDate ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date()))
  const [due, setDue] = useState(() => invoice?.dueDate ?? dateAfter(issue, 30))
  const [note, setNote] = useState(invoice?.note ?? '')
  const [pending, setPending] = useState(false)
  const [lines, setLines] = useState(() => invoice?.lines.length ? invoice.lines.map((line, id) => ({
    id, product: line.product, quantity: String(line.quantity), unitPrice: String(line.unitPrice), taxRate: String(line.taxRate),
  })) : [{ id: 0, ...emptyLine }])
  const nextId = useRef(lines.length)
  const catalog = products.filter((item) => item.status === 'active')
  const items = lines.map(({ product, quantity, unitPrice, taxRate }) => ({
    product: product.trim(), quantity: Number(quantity), unitPrice: Number(unitPrice), taxRate: Number(taxRate),
  }))
  const totals = invoiceTotals(items)

  function change(id: number, patch: Partial<typeof emptyLine>) {
    setLines((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row))
  }

  async function save() {
    if (pending) return
    if (!customer.trim() || items.some((item) => !item.product)) {
      toast.error('Müşteri ve ürün adlarını doldurun.')
      return
    }
    setPending(true)
    try {
      const payload = {
        customer: customer.trim(), issueDate: issue, dueDate: due, note: note.trim(),
        status: 'draft' as const, lines: items, relatedQuotation: invoice?.relatedQuotation,
      }
      const result = invoice ? await updateInvoice(invoice.id, payload) : await createInvoice(payload)
      if (!result) throw new Error('Kayıt doğrulanamadı. Fatura listesini kontrol edin.')
      toast.success('Taslak kaydedildi')
      if (close) close()
      else router.push('/faturalar/' + result.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Kayıt başarısız.')
      setPending(false)
    }
  }

  return (
    <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="icon" aria-label="Geri dön" disabled={pending}
          onClick={() => close ? close() : router.push('/faturalar')}><ArrowLeft /></Button>
        <h1 className="text-2xl font-semibold tracking-tight">{invoice ? invoice.id : 'Yeni fatura'}</h1>
        <span className="rounded-md bg-accent px-2 py-1 text-xs font-medium text-accent-foreground">Taslak</span>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <fieldset disabled={pending} className="min-w-0 divide-y rounded-xl border bg-card text-sm">
          <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_9rem_9rem]">
            <label className="col-span-2 flex flex-col gap-2 font-medium sm:col-span-1">Müşteri
              <Input id="invoice-customer" className="h-10 font-normal" required list="customers" placeholder="Müşteri seç veya adını yaz"
                value={customer} onChange={(event) => setCustomer(event.target.value)} />
            </label>
            <datalist id="customers">{currentAccounts.map((item) => <option key={item.id} value={item.name} />)}</datalist>
            <label className="min-w-0 flex flex-col gap-2 font-medium">Fatura tarihi
              <Input required type="date" className="h-10 font-normal" value={issue} onChange={(event) => {
                const date = event.target.value
                if (date && (!due || due < date || (issue && due === dateAfter(issue, 30)))) setDue(dateAfter(date, 30))
                setIssue(date)
              }} />
            </label>
            <label className="min-w-0 flex flex-col gap-2 font-medium">Vade tarihi
              <Input required type="date" className="h-10 font-normal" min={issue} value={due} onChange={(event) => setDue(event.target.value)} />
            </label>
          </div>
          <div className="p-5">
            <h2 className="mb-4 text-base font-semibold">Ürün ve hizmetler</h2>
            <datalist id="products">{catalog.map((item) => <option key={item.id} value={item.name}>{item.sku}</option>)}</datalist>
            <div className="divide-y">
              {lines.map((row, index) => (
                <div key={row.id} className="grid grid-cols-[1fr_1.4fr_1fr] items-end gap-3 py-4 first:pt-0 lg:grid-cols-[minmax(0,1fr)_4.5rem_7rem_4.5rem_2rem]">
                  <label className="col-span-3 min-w-0 flex flex-col gap-1.5 text-xs text-muted-foreground lg:col-span-1">
                    Ürün / Hizmet
                    <Input required list="products" className="h-10 text-foreground" placeholder="Ürün seç veya yaz" value={row.product}
                      onChange={(event) => {
                        const product = event.target.value
                        const match = catalog.find((item) => item.name === product)
                        change(row.id, match ? { product, unitPrice: String(match.salePrice), taxRate: String(match.taxRate) } : { product })
                      }} />
                  </label>
                  {(['quantity', 'unitPrice', 'taxRate'] as const).map((key) => (
                    <label key={key} className="min-w-0 flex flex-col gap-1.5 text-xs text-muted-foreground">
                      {{ quantity: 'Miktar', unitPrice: 'Birim fiyat (₺)', taxRate: 'KDV (%)' }[key]}
                      <Input required type="number" inputMode="decimal" min={key === 'quantity' ? 0.001 : 0}
                        max={key === 'taxRate' ? 100 : undefined} step={key === 'quantity' ? 0.001 : 0.01}
                        className="h-10 px-2 text-foreground tabular-nums" placeholder="0,00" value={row[key]}
                        onChange={(event) => change(row.id, { [key]: event.target.value })} />
                    </label>
                  ))}
                  <Button type="button" variant="ghost" size="icon" className="mb-1 text-muted-foreground hover:text-destructive"
                    aria-label={(index + 1) + '. satırı sil'} disabled={lines.length === 1}
                    onClick={() => setLines(lines.filter((line) => line.id !== row.id))}><Trash2 /></Button>
                  <p className="col-span-2 text-right text-xs text-muted-foreground lg:col-span-full lg:pr-11">
                    KDV dahil <strong className="ml-1 font-semibold text-foreground tabular-nums">{money.format(invoiceTotals([items[index]]).total)}</strong>
                  </p>
                </div>
              ))}
            </div>
            <Button type="button" variant="outline" className="text-primary" onClick={() => {
              setLines([...lines, { id: nextId.current++, ...emptyLine }])
            }}><Plus />Satır ekle</Button>
          </div>
          <div className="p-5">
            <label className="flex flex-col gap-2 font-medium"><span>Fatura notu <span className="font-normal text-muted-foreground">(isteğe bağlı)</span></span>
              <Textarea className="font-normal" placeholder="Ödeme koşulları veya açıklama" value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
          </div>
        </fieldset>
        <aside className="space-y-4 rounded-xl border bg-card p-5 text-sm tabular-nums xl:sticky xl:top-24">
          <h2 className="text-base font-semibold">Fatura özeti</h2>
          <p className="flex justify-between text-muted-foreground">Ara toplam <span>{money.format(totals.subtotal)}</span></p>
          <p className="flex justify-between text-muted-foreground">KDV <span>{money.format(totals.tax)}</span></p>
          <div aria-live="polite" className="border-t pt-4">
            <p className="text-xs text-muted-foreground">Genel toplam</p>
            <p className="mt-1 break-words text-2xl font-semibold tracking-tight">{money.format(totals.total)}</p>
          </div>
          <Button type="submit" className="h-10 w-full" disabled={pending}><Check />{pending ? 'Kaydediliyor…' : 'Taslağı kaydet'}</Button>
          <p className="text-center text-xs text-muted-foreground">Kaydettiğinizde müşteriye gönderilmez.</p>
        </aside>
      </div>
    </form>
  )
}
