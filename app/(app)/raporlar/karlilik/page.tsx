'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { lira } from '@/lib/journal'
import { istanbulDate } from '@/lib/data/follow-up'

type Margin = {id:string|null;name:string;quantity:string;revenue:string;cost:string|null}
export default function Margins() {
  const {currentUser,isManager} = useAuth()
  const [from,setFrom] = useState('1900-01-01')
  const [to,setTo] = useState(istanbulDate())
  const valid = !!from && !!to && from <= to
  const query = useQuery({
    queryKey:['margins',currentUser?.tenantId,currentUser?.id,from,to],
    queryFn:({signal}) => api.get<Margin[]>('/reports/margins?from='+from+'&to='+to,signal),
    enabled:valid && isManager,
  })
  if (!isManager) return <p>Bu rapor için yönetici yetkisi gerekiyor.</p>
  const data = query.data ?? []
  const matched = data.filter(r => r.cost !== null)
  const revenue = matched.reduce((n,r) => n+BigInt(r.revenue),BigInt(0))
  const cost = matched.reduce((n,r) => n+BigInt(r.cost!),BigInt(0))
  return <>
    <PageHeader title="Ürün kârlılığı" description="KDV hariç satış tutarı ile faturaya bağlı stok çıkış maliyetlerini karşılaştırır."/>
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label>Başlangıç<Input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label>Bitiş<Input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      <Button variant="outline" onClick={() => setFrom(istanbulDate().slice(0,4)+'-01-01')}>Yıl başından</Button>
    </div>
    {!valid ? <p role="alert">Tarih aralığını düzeltin.</p> : query.isError ? <p role="alert">Rapor alınamadı.</p> :
      query.isPending ? <p>Hesaplanıyor…</p> : <>
      <MetricGrid items={[
        {label:'Eşleşen satışlar',value:lira(revenue)}, {label:'Çıkış maliyeti',value:lira(cost)},
        {label:'Brüt kâr',value:lira(revenue-cost)}, {label:'Maliyeti eksik ürün',value:String(data.length-matched.length)},
      ]}/>
      <SectionCard title="Ürün bazında sonuç" description="Maliyet veya miktar eşleşmesi eksik ürünler üstteki toplamlara dahil edilmez.">
        <Table><TableHeader><TableRow>{['Ürün','Miktar','Satış','Maliyet','Brüt kâr','Marj'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{data.map(r => {
            const sale = BigInt(r.revenue)
            const profit = r.cost === null ? null : sale-BigInt(r.cost)
            return <TableRow key={r.id ?? 'name:'+r.name}>
              <TableCell>{r.name} <small>{r.id}</small></TableCell>
              <TableCell>{Number(r.quantity).toLocaleString('tr-TR')}</TableCell>
              <TableCell>{lira(sale)}</TableCell><TableCell>{r.cost === null ? 'Eksik' : lira(BigInt(r.cost))}</TableCell>
              <TableCell>{profit === null ? '—' : lira(profit)}</TableCell>
              <TableCell>{profit === null || !sale ? '—' : (Number(profit)/Number(sale)).toLocaleString('tr-TR',{style:'percent',maximumFractionDigits:2})}</TableCell>
            </TableRow>
          })}</TableBody>
        </Table>
        {!data.length && <p>Bu dönemde satış yok.</p>}
      </SectionCard>
    </>}
  </>
}
