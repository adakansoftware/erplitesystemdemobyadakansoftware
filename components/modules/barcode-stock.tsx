'use client'
import { useState } from 'react'
import { ScanBarcode } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useErpCollections } from '@/hooks/use-erp-store'
import { useAuth } from '@/hooks/use-auth'

export function BarcodeStock() {
  const { products, warehouses, addStockMovement } = useErpCollections()
  const { isManager } = useAuth()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [warehouse, setWarehouse] = useState('')
  const [type, setType] = useState<'in' | 'out'>('in')
  const [quantity, setQuantity] = useState('1')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matches = code.trim() ? products.filter(row => row.status === 'active' && row.barcode === code.trim()) : []
  const product = matches.length === 1 ? matches[0] : null
  if (!isManager) return null
  async function submit() {
    if (!product || busy || !warehouse) return
    setBusy(true)
    setError('')
    try {
      const result = await addStockMovement({
        productId: product.id, barcode: code.trim(), warehouseId: warehouse, type,
        qty: Number(quantity), note: 'Barkod · ' + code.trim(),
      })
      if (!result) throw new Error('Ürün bulunamadı.')
      setOpen(false)
      toast.success(product.name + ' · ' + quantity + ' ' + product.unit + (type === 'in' ? ' giriş' : ' çıkış'))
    } catch (e) { setError(e instanceof Error ? e.message : 'Kayıt başarısız.') }
    finally { setBusy(false) }
  }
  return <>
    <Button onClick={() => { setCode(''); setError(''); setQuantity('1'); setType('in'); setWarehouse(warehouses[0]?.id ?? ''); setOpen(true) }}>
      <ScanBarcode />Barkod okut
    </Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Barkodla stok hareketi</DialogTitle>
          <DialogDescription>Okuyucuyla tarayın veya barkodu yazın. Kaydetmeden önce depoyu kontrol edin.</DialogDescription>
        </DialogHeader>
        <Input autoFocus aria-label="Barkod" placeholder="Barkod" value={code} disabled={busy} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
          onChange={event => { setCode(event.target.value); setError('') }} />
        {code && !product && <p role="status">{matches.length ? 'Barkod birden fazla üründe kayıtlı.' : 'Aktif ürün bulunamadı.'}</p>}
        {product && <form className="space-y-4 text-sm" onSubmit={event => { event.preventDefault(); void submit() }}>
          <div className="rounded-lg bg-muted p-3"><strong>{product.name}</strong><p>{product.sku} · Toplam stok {product.stock} {product.unit}</p></div>
          <label className="grid gap-2">Depo
            <select className="h-10 rounded-lg border bg-card px-2" required value={warehouse} onChange={event => setWarehouse(event.target.value)}>
              <option value="">Depo seç</option>
              {warehouses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-2">İşlem
              <select className="h-10 rounded-lg border bg-card px-2" value={type} onChange={event => setType(event.target.value === 'in' ? 'in' : 'out')}>
                <option value="in">Stok girişi</option><option value="out">Stok çıkışı</option>
              </select>
            </label>
            <label className="grid gap-2">Miktar<Input required type="number" min="0.001" step="0.001" className="h-10" value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <Button className="w-full" type="submit" disabled={!warehouse || busy}>{type === 'in' ? 'Girişi kaydet' : 'Çıkışı kaydet'}</Button>
        </form>}
      </DialogContent>
    </Dialog>
  </>
}
