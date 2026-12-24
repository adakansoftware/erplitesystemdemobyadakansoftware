'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page-header'
import { SectionCard } from '@/components/shared/module-primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { api } from '@/lib/api/client'
import type { Product } from '@/lib/data/products'
import { lira } from '@/lib/journal'

type BasketItem = { id:string; name:string; quantity:number; price:number; tax:number }
export default function CounterPage() {
  const {isManager} = useAuth()
  const {products,financeAccounts,hydrated,error} = useErpCollections()
  const cache = useQueryClient()
  const [search,setSearch] = useState('')
  const [customer,setCustomer] = useState('Perakende müşteri')
  const [account,setAccount] = useState('')
  const [items,setItems] = useState<BasketItem[]>([])
  const [last,setLast] = useState('')
  const [busy,setBusy] = useState(false)
  const [uncertain,setUncertain] = useState(false)
  const request = useRef('')
  const scanner = useRef<HTMLInputElement>(null)
  if (!isManager) return <p>Hızlı satış yetkiniz yok.</p>
  const catalog = products.filter(p => p.status === 'active')
  const wallets = financeAccounts.filter(a => a.active && a.currency === 'TRY')
  const query = search.trim().toLocaleLowerCase('tr')
  const options = catalog.filter(p => [p.name,p.sku,p.barcode].some(s => s.toLocaleLowerCase('tr').includes(query)))
  const net = items.reduce((sum,p) => sum+BigInt(Math.round(p.price*100))*BigInt(p.quantity),BigInt(0))
  const tax = (items.reduce((sum,p) => sum+BigInt(Math.round(p.price*100))*BigInt(p.quantity)*BigInt(Math.round(p.tax*100)),BigInt(0))+BigInt(5000))/BigInt(10000)
  function change(id:string, quantity:number) {
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 999999) return
    setItems(items.map(i => i.id === id ? {...i,quantity} : i).filter(i => i.quantity))
  }
  function add(p:Product) {
    if (!p.salePrice || p.stock <= 0) return toast.error('Fiyatı veya stoku olmayan ürün eklenemez.')
    const row = items.find(i => i.id === p.id)
    if (row) change(p.id,row.quantity+1)
    else if (items.length < 100) setItems([...items,{id:p.id,name:p.name,price:p.salePrice,tax:p.taxRate,quantity:1}])
    else return toast.error('Sepet en çok 100 ürün içerebilir.')
    setSearch('')
    scanner.current?.focus()
  }
  async function pay() {
    if (busy || !items.length || !account) return
    if (!uncertain && !confirm(lira(net+tax)+' tahsil edildi mi? Fatura, stok çıkışı ve tahsilat kaydı oluşturulacak.')) return
    request.current ||= crypto.randomUUID()
    setBusy(true)
    try {
      const {id} = await api.post<{id:string}>('/invoices/counter',{
        requestId:request.current,customer,financeAccountId:account,items,
      })
      request.current = ''
      setUncertain(false)
      setLast(id)
      setItems([])
      setCustomer('Perakende müşteri')
      setAccount('')
      toast.success('Satış kaydedildi.')
      void cache.invalidateQueries()
    } catch (e) {
      if (!(e instanceof Error && 'status' in e && [400,403,409,422].includes(Number(e.status)))) setUncertain(true)
      toast.error(e instanceof Error ? e.message : 'İşlem doğrulanamadı.')
    } finally { setBusy(false) }
  }
  return <>
    <PageHeader title="Hızlı Satış" description="Tahsil edilmiş TL satışlarını kaydedin. Bu ekran karttan para çekmez ve e-belge göndermez."/>
    {last && <Link className="text-primary underline" href={'/faturalar/'+encodeURIComponent(last)}>Son faturayı aç · {last}</Link>}
    {!hydrated || error ? <p role="status">{error ? 'Ürünler veya hesaplar alınamadı.' : 'Katalog yükleniyor…'}</p> :
    <div className="grid items-start gap-5 xl:grid-cols-2">
      <SectionCard title="Ürün bul" description="Barkod veya stok kodunu okutun ve Enter tuşuna basın.">
        <fieldset disabled={busy || uncertain}>
          <form onSubmit={e => {
            e.preventDefault()
            const matches = catalog.filter(p => query && [p.barcode,p.sku].some(s => s.toLocaleLowerCase('tr') === query))
            if (matches.length === 1) add(matches[0])
            else toast.error(matches.length ? 'Birden fazla eşleşme var. Ürünü listeden seçin.' : 'Barkod veya stok kodu bulunamadı.')
          }}>
            <Input ref={scanner} aria-label="Barkod veya stok kodu" placeholder="Barkod, stok kodu veya ürün adı" value={search} onChange={e => setSearch(e.target.value)}/>
          </form>
          <div className="mt-3 max-h-[55vh] overflow-auto">
            {options.slice(0,60).map(p => <button key={p.id} type="button" onClick={() => add(p)} className="flex w-full items-center justify-between gap-4 border-b p-3 text-left text-sm hover:bg-muted">
              <span>{p.name}<small className="block text-muted-foreground">{p.sku} · Stok {p.stock} {p.unit}</small></span>
              <span className="shrink-0 tabular-nums">{lira(BigInt(Math.round(p.salePrice*100)))}</span>
            </button>)}
            {!options.length && <p>Ürün bulunamadı.</p>}
            {options.length > 60 && <p>İlk 60 ürün gösteriliyor. Aramanızı daraltın.</p>}
          </div>
        </fieldset>
      </SectionCard>
      <SectionCard title="Sepet" description="Birim fiyatlar KDV hariçtir. Satış deposundaki stok kayıt sırasında kontrol edilir.">
        <fieldset disabled={busy || uncertain} className="space-y-3 text-sm">
          <label>Müşteri<Input value={customer} maxLength={255} onChange={e => setCustomer(e.target.value)}/></label>
          {items.map(p => <div key={p.id} className="flex flex-wrap items-center gap-2 border-b py-2">
            <span className="min-w-32 flex-1">{p.name}<small className="block">{lira(BigInt(Math.round(p.price*100)))} · %{p.tax} KDV</small></span>
            <Button variant="outline" aria-label="Azalt" onClick={() => change(p.id,p.quantity-1)}>−</Button>
            <span className="min-w-7 text-center">{p.quantity}</span>
            <Button variant="outline" aria-label="Artır" onClick={() => change(p.id,p.quantity+1)}>+</Button>
            <Button variant="ghost" onClick={() => change(p.id,0)}>Sil</Button>
          </div>)}
          {!items.length && <p className="py-6 text-center text-muted-foreground">Sepet boş</p>}
          <select className="h-10 w-full rounded-lg border bg-background px-2" aria-label="Tahsilat hesabı" value={account} onChange={e => setAccount(e.target.value)}>
            <option value="">TL kasa veya banka hesabı seçin</option>
            {wallets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </fieldset>
        <div className="my-4 rounded-lg bg-muted p-4 text-sm tabular-nums">
          Ara toplam {lira(net)} · KDV {lira(tax)}
          <p className="mt-2 text-xl font-semibold">Toplam {lira(net+tax)}</p>
        </div>
        {uncertain && <p role="alert">Sonuç doğrulanamadı. Sayfayı yenilemeden aynı işlem koduyla tekrar deneyin.</p>}
        <Button className="w-full" disabled={busy || !items.length || !customer.trim() || !wallets.some(a => a.id === account)} onClick={pay}>
          {busy ? 'Kaydediliyor…' : uncertain ? 'Aynı işlemi tekrar dene' : 'Tahsilatı kaydet'}
        </Button>
      </SectionCard>
    </div>}
  </>
}
