'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page-header'
import { SectionCard } from '@/components/shared/module-primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { api } from '@/lib/api/client'

const style = 'min-w-0 h-9 rounded-lg border px-2 bg-background'
const empty = () => ({id:'',qty:'1'})
type Part = ReturnType<typeof empty>
export default function ProductionPage() {
  const {isManager} = useAuth()
  const {products,warehouses,stockMovements,refreshInventory,hydrated,collectionErrors} = useErpCollections()
  const cache = useQueryClient()
  const [batch,setBatch] = useState('')
  const [warehouseId,setWarehouse] = useState('')
  const [inputs,setInputs] = useState([empty()])
  const [output,setOutput] = useState(empty)
  const [busy,setBusy] = useState(false)
  if (!isManager) return <p>Yönetici yetkisi gerekiyor.</p>
  if (!hydrated || collectionErrors.warehouses || collectionErrors.stockMovements) return <p>Depo verileri hazır değil.</p>
  const catalog = products.filter(p => p.status === 'active')
  const convert = (r:Part) => ({id:r.id,qty:Number(r.qty.replace(',','.'))})
  const records = stockMovements.filter(m => m.relatedDoc?.startsWith('UR-'))
  function part(label:string,row:Part,update:(v:Part)=>void) {
    return <div className="grid flex-1 grid-cols-[minmax(0,1fr)_100px] gap-2">
      <select required className={style} aria-label={label} value={row.id} onChange={e => update({...row,id:e.target.value})}>
        <option value="">Ürün seçin</option>
        {catalog.map(p => <option key={p.id} value={p.id}>{p.sku} · {p.name} ({p.unit})</option>)}
      </select>
      <Input required inputMode="decimal" aria-label={label+' miktarı'} pattern="[0-9]+([.,][0-9]{1,3})?" value={row.qty} onChange={e => update({...row,qty:e.target.value})}/>
    </div>
  }
  async function submit() {
    if (busy) return
    if (new Set([output.id,...inputs.map(r => r.id)]).size !== inputs.length+1) return toast.error('Her ürünü yalnızca bir kez seçin.')
    if (!confirm(batch+' partisi için malzeme çıkışı ve mamul girişi kaydedilsin mi?')) return
    setBusy(true)
    try {
      const result = await api.post<{relatedDocId:string;unitCost:string}>('/stock/production',{
        batch,warehouseId,inputs:inputs.map(convert),output:convert(output),
      })
      toast.success(result.relatedDocId+' kaydedildi. Birim malzeme maliyeti '+result.unitCost+' TL.')
      setBatch(''); setInputs([empty()]); setOutput(empty())
      await Promise.all([refreshInventory(),cache.invalidateQueries({queryKey:['products']})])
    } catch (err) {toast.error(err instanceof Error ? err.message : 'Kayıt doğrulanamadı. Aynı parti numarasıyla kontrol edin.')}
    finally {setBusy(false)}
  }
  return <>
    <PageHeader title="Üretim" description="Aynı depoda malzeme tüketimi ve mamul girişi. Maliyet hesabında malzemelerin kart fiyatları kullanılır."/>
    <SectionCard title="Yeni parti" description="Miktarlar partinin tamamı içindir. İşçilik ve genel giderler dahil değildir.">
      <form onSubmit={e => {e.preventDefault();void submit()}}>
        <fieldset disabled={busy} className="space-y-4 text-sm">
          <div className="grid gap-3 md:grid-cols-2">
            <Input required aria-label="Parti numarası" placeholder="Parti numarası" maxLength={26} pattern="[A-Za-z0-9_\-]+" value={batch} onChange={e => setBatch(e.target.value)}/>
            <select required className={style} aria-label="Depo" value={warehouseId} onChange={e => setWarehouse(e.target.value)}>
              <option value="">Depo seçin</option>
              {warehouses.filter(w => w.status==='active').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <h2 className="font-semibold">Tüketilen malzemeler</h2>
          {inputs.map((r,i) => <div className="flex gap-2" key={i}>
            {part('Malzeme '+(i+1),r,next => setInputs(inputs.map((v,j) => i===j ? next : v)))}
            <Button type="button" variant="outline" disabled={inputs.length===1} onClick={() => setInputs(inputs.filter((_,j)=>j!==i))}>Sil</Button>
          </div>)}
          <Button type="button" variant="outline" disabled={inputs.length>=100} onClick={() => setInputs([...inputs,empty()])}>Malzeme ekle</Button>
          <h2 className="font-semibold">Üretilen mamul</h2>
          {part('Mamul',output,setOutput)}
          <Button type="submit">Partiyi kaydet</Button>
        </fieldset>
      </form>
    </SectionCard>
    <SectionCard title="Parti hareketleri">
      {!records.length && <p>Üretim hareketi bulunamadı.</p>}
      {records.map(m => <p className="border-b py-2 text-sm" key={m.id}>{m.relatedDoc} · {m.date} · {m.warehouse} · {m.product} · {m.type==='out'?'−':'+'}{m.qty} {m.unit}</p>)}
    </SectionCard>
  </>
}
