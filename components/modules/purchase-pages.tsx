'use client'

import Link from 'next/link'
import { useAuth } from '@/hooks/use-auth'
import { parseDecimal } from './form-number'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/page-header'
import { DetailList, MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { useErpCollections } from '@/hooks/use-erp-store'
import { purchaseStatusMeta, purchaseTotals } from '@/lib/data/purchases'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'

export function PurchasesPageClient() {
  const { isManager } = useAuth()
  const { purchases } = useErpCollections()
  const openOrders = purchases.filter((item) =>
    ['draft', 'ordered', 'partial'].includes(item.status),
  )
  const receivedTotal = purchases
    .filter((item) => item.status === 'received')
    .reduce((sum, item) => sum + purchaseTotals(item.lines).total, 0)

  return (
    <>
      <PageHeader
        title="Satin Alma"
        description="Tedarik siparisleri, beklenen teslimatlar ve alim hacmi."
      >
        {isManager && (
          <Button render={<Link href="/satin-alma/yeni"><Plus data-icon="inline-start" />Yeni Siparis</Link>} />
        )}
      </PageHeader>

      <MetricGrid
        items={[
          { label: 'Toplam Siparis', value: formatNumber(purchases.length) },
          {
            label: 'Acik Siparis',
            value: formatNumber(openOrders.length),
            badge: 'Takip',
            badgeVariant: 'warning',
          },
          {
            label: 'Teslim Alinan',
            value: formatCurrency(receivedTotal),
            badge: 'Stok',
            badgeVariant: 'success',
          },
          {
            label: 'Kismi Kabul',
            value: formatNumber(
              purchases.filter((item) => item.status === 'partial').length,
            ),
          },
        ]}
      />

      <SectionCard
        title="Siparis Listesi"
        description="Tedarikci bazli satin alma belgeleri"
        contentClassName="px-0"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Siparis</TableHead>
              <TableHead>Tedarikci</TableHead>
              <TableHead>Siparis Tarihi</TableHead>
              <TableHead>Beklenen</TableHead>
              <TableHead className="text-right">Toplam</TableHead>
              <TableHead>Durum</TableHead>
              <TableHead className="pr-6 text-right">Detay</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {purchases.map((purchase) => {
              const meta = purchaseStatusMeta[purchase.status]
              const totals = purchaseTotals(purchase.lines)

              return (
                <TableRow key={purchase.id}>
                  <TableCell className="pl-6 font-medium">{purchase.id}</TableCell>
                  <TableCell>{purchase.supplier}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(purchase.orderDate)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(purchase.expectedDate)}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatCurrency(totals.total)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </TableCell>
                  <TableCell className="pr-6 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      render={<Link href={`/satin-alma/${purchase.id}`}>Incele</Link>}
                    />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </SectionCard>
    </>
  )
}

export function NewPurchasePageClient() {
  const router = useRouter()
  const { createPurchaseOrder } = useErpCollections()
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    supplier: 'Bosch Turkiye Dagitim',
    orderDate: '2024-04-20',
    expectedDate: '2024-04-28',
    note: 'Sezon oncesi tedarik planlamasi icin olusturulan alim belgesi.',
    line1Product: 'Bosch GSR 12V-15 Akulu Vidalama',
    line1Qty: '12',
    line1UnitPrice: '2385',
    line1TaxRate: '20',
    line2Product: 'Bosch Profesyonel Tornavida Seti 40 Parca',
    line2Qty: '30',
    line2UnitPrice: '405',
    line2TaxRate: '20',
  })

  const lines = (['line1', 'line2'] as const).map((key) => ({
    product: form[`${key}Product`],
    qty: parseDecimal(form[`${key}Qty`], 3),
    unitPrice: parseDecimal(form[`${key}UnitPrice`], 2),
    taxRate: parseDecimal(form[`${key}TaxRate`], 2),
  }))
  const validLines = lines.every(({ qty, unitPrice, taxRate }) =>
    qty > 0 && unitPrice >= 0 && taxRate >= 0 && taxRate <= 100,
  )
  const totals = purchaseTotals(validLines ? lines : [])

  function updateField<K extends keyof typeof form>(key: K, value: string) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function handleSave() {
    if (!validLines) {
      toast.error('Miktar pozitif, fiyat sıfır veya üzeri, KDV 0 ile 100 arasında olmalı. Miktarda üç, fiyat ve KDV’de iki ondalık basamak kullanabilirsiniz.')
      return
    }
    setSaving(true)
    try {
      const nextPurchase = await createPurchaseOrder({
        supplier: form.supplier,
        orderDate: form.orderDate,
        expectedDate: form.expectedDate,
        note: form.note,
        status: 'ordered',
        lines,
      })
      if (!nextPurchase) throw new Error('Satın alma siparişi oluşturulamadı.')
      toast.success('Satın alma siparişi oluşturuldu.')
      router.push(`/satin-alma/${nextPurchase.id}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Satın alma siparişi oluşturulamadı.')
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Yeni Satin Alma"
        description="Tedarikciye gidecek siparis belgesini hazirlayin."
      >
        <Button variant="outline" render={<Link href="/satin-alma">Vazgec</Link>} />
        <Button disabled={saving} onClick={() => void handleSave()}>Siparisi Kaydet</Button>
      </PageHeader>

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard
          title="Siparis Bilgileri"
          description="Tedarikci ve teslim tarihleri"
          contentClassName="space-y-4"
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="purchase-supplier">Tedarikci</FieldLabel>
              <Input
                id="purchase-supplier"
                value={form.supplier}
                onChange={(event) => updateField('supplier', event.target.value)}
              />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="purchase-date">Siparis Tarihi</FieldLabel>
                <Input
                  id="purchase-date"
                  value={form.orderDate}
                  onChange={(event) => updateField('orderDate', event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="purchase-expected">Beklenen Tarih</FieldLabel>
                <Input
                  id="purchase-expected"
                  value={form.expectedDate}
                  onChange={(event) =>
                    updateField('expectedDate', event.target.value)
                  }
                />
              </Field>
            </div>
          </FieldGroup>
        </SectionCard>

        <SectionCard
          title="Kalemler"
          description="Tedarik alinacak urun satirlari"
          contentClassName="space-y-4"
        >
          {[
            ['line1Product', 'line1Qty', 'line1UnitPrice', 'line1TaxRate'],
            ['line2Product', 'line2Qty', 'line2UnitPrice', 'line2TaxRate'],
          ].map(([productKey, qtyKey, priceKey, taxKey]) => (
            <div key={productKey} className="space-y-3 rounded-lg border p-4">
              <Input
                value={form[productKey as keyof typeof form]}
                onChange={(event) =>
                  updateField(productKey as keyof typeof form, event.target.value)
                }
              />
              <div className="grid gap-3 md:grid-cols-3">
                <Input
                  value={form[qtyKey as keyof typeof form]}
                  onChange={(event) =>
                    updateField(qtyKey as keyof typeof form, event.target.value)
                  }
                />
                <Input
                  value={form[priceKey as keyof typeof form]}
                  onChange={(event) =>
                    updateField(priceKey as keyof typeof form, event.target.value)
                  }
                />
                <Input
                  value={form[taxKey as keyof typeof form]}
                  onChange={(event) =>
                    updateField(taxKey as keyof typeof form, event.target.value)
                  }
                />
              </div>
            </div>
          ))}
        </SectionCard>

        <SectionCard
          title="Siparis Notu"
          description="Operasyon aciklamasi ve maliyet ozeti"
          contentClassName="space-y-4"
        >
          <Textarea
            value={form.note}
            onChange={(event) => updateField('note', event.target.value)}
          />
          <div className="rounded-lg border p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Ara Toplam</span>
              <span className="font-medium">{formatCurrency(totals.subtotal)}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted-foreground">KDV</span>
              <span className="font-medium">{formatCurrency(totals.tax)}</span>
            </div>
            <div className="mt-4 flex items-center justify-between border-t pt-4">
              <span className="font-medium">Genel Toplam</span>
              <span className="text-base font-semibold">
                {formatCurrency(totals.total)}
              </span>
            </div>
          </div>
        </SectionCard>
      </div>
    </>
  )
}

export function PurchaseDetailPageClient() {
  const { isManager } = useAuth()
  const params = useParams<{ id: string }>()
  const { getPurchaseById, hydrated, receivePurchaseOrder } = useErpCollections()
  const purchase = getPurchaseById(params.id)
  const [receivedForm, setReceivedForm] = useState<Record<string, string>>({})
  const [receiving, setReceiving] = useState(false)

  const canReceive = isManager && purchase && ['draft', 'ordered', 'partial'].includes(purchase.status)

  useEffect(() => {
    if (!purchase) {
      return
    }

    const nextState = purchase.lines.reduce<Record<string, string>>((accumulator, line, index) => {
      const key = line.id ?? `${purchase.id}-${index}`
      accumulator[key] = String(line.receivedQty ?? 0)
      return accumulator
    }, {})
    setReceivedForm(nextState)
  }, [purchase])

  if (hydrated && !purchase) {
    return (
      <SectionCard
        title="Siparis Bulunamadi"
        description="Istenen satin alma belgesi kayitlarda yer almiyor."
      >
        <Button render={<Link href="/satin-alma">Listeye don</Link>} />
      </SectionCard>
    )
  }

  if (!purchase) {
    return null
  }

  const currentPurchase = purchase
  const meta = purchaseStatusMeta[currentPurchase.status]
  const totals = purchaseTotals(currentPurchase.lines)

  async function handleReceive() {
    const payload = currentPurchase.lines.map((line, index) => {
      const lineId = line.id ?? `${currentPurchase.id}-${index}`
      return {
        lineId,
        receivedQty: parseDecimal(receivedForm[lineId] ?? String(line.receivedQty ?? 0), 3),
      }
    })

    if (payload.some((line) => !Number.isFinite(line.receivedQty))) {
      toast.error('Teslim miktarında en fazla üç ondalık basamak kullanın.')
      return
    }

    if (payload.some((line, index) => line.receivedQty < (currentPurchase.lines[index].receivedQty ?? 0))) {
      toast.error('Toplam teslim miktarı önceki teslimattan az olamaz.')
      return
    }

    if (payload.some((line, index) => line.receivedQty > currentPurchase.lines[index].qty)) {
      toast.error('Teslim miktarı sipariş miktarını aşamaz.')
      return
    }

    if (payload.every((line, index) => line.receivedQty === (currentPurchase.lines[index].receivedQty ?? 0))) {
      toast.error('En az bir kalemde teslim miktarını artırın.')
      return
    }

    setReceiving(true)
    try {
      const updated = await receivePurchaseOrder(currentPurchase.id, payload)
      if (!updated) throw new Error('Teslim bilgisi kaydedilemedi.')
      toast.success('Teslim bilgisi kaydedildi.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Teslim bilgisi kaydedilemedi.')
    } finally {
      setReceiving(false)
    }
  }

  return (
    <>
      <PageHeader
        title={currentPurchase.id}
        description={`${currentPurchase.supplier} icin acilan satin alma siparisi.`}
      >
        <Button variant="outline" render={<Link href="/satin-alma">Listeye Don</Link>} />
        {isManager && <Button render={<Link href="/satin-alma/yeni">Yeni Siparis</Link>} />}
      </PageHeader>

      <MetricGrid
        items={[
          { label: 'Tedarikci', value: currentPurchase.supplier },
          {
            label: 'Durum',
            value: meta.label,
            badge: 'Satin Alma',
            badgeVariant: meta.variant,
          },
          { label: 'Beklenen', value: formatDate(currentPurchase.expectedDate) },
          { label: 'Toplam', value: formatCurrency(totals.total) },
        ]}
      />

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard
          title="Belge Ozeti"
          description="Siparis ust bilgi alanlari"
          contentClassName="space-y-4"
        >
          <DetailList
            items={[
              { label: 'Belge No', value: currentPurchase.id },
              { label: 'Tedarikci', value: currentPurchase.supplier },
              { label: 'Siparis Tarihi', value: formatDate(currentPurchase.orderDate) },
              { label: 'Beklenen Tarih', value: formatDate(currentPurchase.expectedDate) },
            ]}
          />
          <div className="rounded-lg border p-4">
            <p className="text-xs text-muted-foreground">Not</p>
            <p className="mt-2 text-sm">{currentPurchase.note || 'Not girilmedi.'}</p>
          </div>
        </SectionCard>

        <SectionCard
          title="Kalemler"
          description="Siparis satirlari"
          contentClassName="space-y-3 xl:col-span-2"
        >
          {currentPurchase.lines.map((line, index) => (
            <div key={`${currentPurchase.id}-${line.product}`} className="rounded-lg border p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{line.product}</p>
                  <p className="text-xs text-muted-foreground">
                    {line.qty} x {formatCurrency(line.unitPrice)} - %{line.taxRate} KDV
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Teslim: {formatNumber(line.receivedQty ?? 0)} / {formatNumber(line.qty)}
                  </p>
                </div>
                <Badge variant="outline">
                  {formatCurrency(line.qty * line.unitPrice * (1 + line.taxRate / 100))}
                </Badge>
              </div>
              {canReceive ? (
                <div className="mt-4 max-w-56">
                  <Field>
                    <FieldLabel htmlFor={`${purchase.id}-${index}-received`}>
                      Toplam teslim alınan
                    </FieldLabel>
                    <Input
                      id={`${currentPurchase.id}-${index}-received`}
                      inputMode="decimal"
                      disabled={receiving}
                      value={receivedForm[line.id ?? `${currentPurchase.id}-${index}`] ?? String(line.receivedQty ?? 0)}
                      onChange={(event) =>
                        setReceivedForm((current) => ({
                          ...current,
                          [line.id ?? `${currentPurchase.id}-${index}`]: event.target.value,
                        }))
                      }
                    />
                  </Field>
                </div>
              ) : null}
            </div>
          ))}
          {canReceive ? (
            <div className="flex justify-end">
              <Button disabled={receiving} onClick={() => void handleReceive()}>Teslimi Kaydet</Button>
            </div>
          ) : null}
        </SectionCard>
      </div>
    </>
  )
}
