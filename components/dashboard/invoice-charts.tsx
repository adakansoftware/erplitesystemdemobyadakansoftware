'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Area, AreaChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartContainer } from '@/components/ui/chart'
import { invoiceSeries } from '@/lib/data/invoice-series'
import type { Invoice } from '@/lib/data/invoices'
import { formatCurrency } from '@/lib/ui-meta'

const groups = [
  { key: 'paid', label: 'Ödendi', color: 'var(--primary)' },
  { key: 'sent', label: 'Vadesi gelmedi', color: '#7296dd' },
  { key: 'overdue', label: 'Gecikmiş', color: '#e69048' },
] as const
const compact = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 })

export function InvoiceCharts({ invoices }: { invoices: Invoice[] }) {
  const [months, setMonths] = useState(6)
  const summary = useMemo(() => invoiceSeries(invoices, months), [invoices, months])
  if (!summary) return (
    <div className="rounded-xl border bg-card p-5 text-sm">
      <h2 className="mb-1 font-semibold">Satış ve tahsilat</h2>
      <p className="text-muted-foreground">Grafikler ilk gönderilmiş veya ödenmiş faturayla oluşur. <Link className="text-primary underline" href="/faturalar">Faturalara git</Link></p>
    </div>
  )
  const { series, amounts, total } = summary
  const start = series[0]
  const end = series[series.length - 1]
  const paid = total ? amounts.paid / total * 100 : 0
  const open = total ? (amounts.paid + amounts.sent) / total * 100 : 0
  const ring = total ? 'conic-gradient(var(--primary) 0 ' + paid + '%, #7296dd 0 ' + open + '%, #e69048 0)' : 'var(--muted)'
  return (
    <section aria-label="Fatura analizi" className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,32%)]">
      <div className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Aylık satışlar</h2>
            <p className="mt-1 text-xs text-muted-foreground">{start.label} {start.year} – {end.label} {end.year} · KDV dahil</p>
          </div>
          <div role="group" aria-label="Grafik dönemi" className="flex rounded-lg bg-muted p-1 text-xs">
            {[3, 6, 12].map((n) => (
              <button key={n} aria-pressed={months === n} onClick={() => setMonths(n)}
                className="cursor-pointer rounded-md px-3 py-1.5 font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm">{n} ay</button>
            ))}
          </div>
        </div>
        <div className="my-4 flex flex-wrap items-center justify-between gap-2">
          <strong className="text-xl font-semibold tracking-tight tabular-nums">{formatCurrency(total)}</strong>
          <div className="flex gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-primary" />Satış</span>
            <span className="flex items-center gap-1.5"><i className="w-4 border-t-2 border-dashed border-[#7296dd]" />Ödenen</span>
          </div>
        </div>
        <ChartContainer config={{}} className="aspect-auto h-52 w-full">
          <AreaChart data={series} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
            <defs>
              <linearGradient id="sales-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.23} />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 4" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={10} minTickGap={12} />
            <YAxis width={52} tickLine={false} axisLine={false} tickFormatter={(value) => compact.format(value)} />
            <Tooltip content={({ active, payload }) => {
              const point = payload?.[0]?.payload as typeof start | undefined
              return active && point ? (
                <div className="space-y-1 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-sm">
                  <strong>{point.label} {point.year}</strong>
                  <p>Satış {formatCurrency(point.total)}</p>
                  <p>Ödenen {formatCurrency(point.paid)}</p>
                </div>
              ) : null
            }} />
            <Area type="monotone" dataKey="total" name="Satış" stroke="var(--primary)" strokeWidth={2.5} fill="url(#sales-fill)" isAnimationActive={false} />
            <Area type="monotone" dataKey="paid" name="Ödenen" stroke="#7296dd" strokeWidth={2} strokeDasharray="5 5" fill="none" isAnimationActive={false} />
          </AreaChart>
        </ChartContainer>
        <p className="mt-2 text-xs text-muted-foreground">Fatura tarihine göre hesaplanır. Taslaklar ve iptaller hariç.</p>
        <table className="sr-only">
          <caption>Aylık fatura tutarları</caption>
          <thead><tr><th>Ay</th><th>Satış</th><th>Ödenen</th></tr></thead>
          <tbody>{series.map((point) => <tr key={point.key}><th>{point.key}</th><td>{formatCurrency(point.total)}</td><td>{formatCurrency(point.paid)}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="flex flex-col rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Tahsilat durumu</h2>
        <p className="mt-1 text-xs text-muted-foreground">Seçili dönemin fatura tutarları</p>
        <div className="mx-auto my-5 size-40 rounded-full p-4" style={{ background: ring }}>
          <div className="flex size-full flex-col items-center justify-center rounded-full bg-card">
            <strong className="text-2xl font-semibold tracking-tight">{total ? (paid / 100).toLocaleString('tr-TR', { style: 'percent', maximumFractionDigits: 1 }) : '—'}</strong>
            <span className="text-xs text-muted-foreground">Ödendi</span>
          </div>
        </div>
        <dl className="mt-auto space-y-3 text-sm">
          {groups.map(({ key, color, label }) => (
            <div key={key} className="flex flex-wrap justify-between gap-1">
              <dt className="flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full" style={{ background: color }} />{label}</dt>
              <dd className="font-medium tabular-nums">{formatCurrency(amounts[key])}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
