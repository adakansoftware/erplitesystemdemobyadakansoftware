'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { downloadExcel, readCatalog, type Sheet } from '@/lib/excel'
import { columns, type ImportRow } from '@/lib/product-import'
import type { Product } from '@/lib/data/products'

export function ExcelExport({ name, sheets }: { name: string; sheets: () => Sheet[] }) {
  const [busy, setBusy] = useState(false)
  return <Button variant="outline" disabled={busy} onClick={async () => {
    setBusy(true)
    try { await downloadExcel(name, sheets()) }
    catch { toast.error('Excel dosyası hazırlanamadı.') }
    finally { setBusy(false) }
  }}><Download />{busy ? 'Hazırlanıyor…' : 'Excel indir'}</Button>
}

export function CatalogExcel({ products }: { products: Product[] }) {
  const { isManager } = useAuth()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<ImportRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    setBusy(true)
    try {
      const result = await api.post<{ count:number }>('/products/import', rows)
      await client.invalidateQueries({ queryKey:['products'] })
      setOpen(false)
      toast.success(result.count + ' ürün eklendi.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Ürünler eklenemedi.') }
    finally { setBusy(false) }
  }
  return <>
    <ExcelExport name="urunler" sheets={() => [{ title:'Ürünler', headers:[...columns,'Stok','Kategori','Durum'], rows:products.map(p => [
      p.sku,p.name,p.barcode,p.unit,p.costPrice,p.salePrice,p.taxRate,p.reorderPoint,p.brand,p.stock,p.category,p.status,
    ]) }]} />
    {isManager && <Button variant="outline" onClick={() => { setError(''); setRows([]); setOpen(true) }}><Upload />İçe aktar</Button>}
    <Dialog open={isManager && open} onOpenChange={next => { if (!busy) setOpen(next) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Excel’den ürün ekle</DialogTitle>
          <DialogDescription>En fazla 500 yeni ürün. Stok sıfırdan başlar. Kategori, durum ve stok sütunları aktarılmaz. Barkodu metin olarak girin.</DialogDescription>
        </DialogHeader>
        <Button variant="outline" onClick={() => downloadExcel('urun-sablonu',[{title:'Ürünler',headers:columns,rows:[]}]).catch(() => toast.error('Şablon hazırlanamadı.'))}>Şablon indir</Button>
        <input aria-label="Ürün dosyası" className="w-full rounded-lg border p-3 text-sm" type="file" accept=".xlsx" disabled={busy} onChange={async event => {
          const file = event.target.files?.[0]
          if (!file) return
          setBusy(true); setError(''); setRows([])
          try {
            if (file.size > 3000000) throw new Error('Dosya en fazla 3 MB olabilir.')
            setRows(await readCatalog(await file.arrayBuffer()))
          } catch (e) { setError(e instanceof Error ? e.message : 'Dosya okunamadı.') }
          finally { setBusy(false) }
        }} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!!rows.length && <ul className="max-h-44 overflow-auto divide-y text-sm">{rows.map(row => <li className="py-2" key={row.sku}>{row.sku} · {row.name}</li>)}</ul>}
        <Button disabled={busy || !rows.length} onClick={save}>{busy ? 'İşleniyor…' : rows.length ? rows.length + ' ürünü ekle' : 'Dosya seçin'}</Button>
      </DialogContent>
    </Dialog>
  </>
}
