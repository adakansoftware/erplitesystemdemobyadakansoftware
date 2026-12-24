'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page-header'
import { SectionCard } from '@/components/shared/module-primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api/client'
import { useAuth } from '@/hooks/use-auth'
import { istanbulDate } from '@/lib/data/follow-up'

const labels = {open:'Açık',settled:'Kapandı',returned:'İade',cancelled:'İptal'}
type Instrument = {
  id:string;kind:string;direction:string;party:string;serial:string;due:string;amount:string;
  currency:string;rate:string;closingRate:string|null;difference:string|null;status:keyof typeof labels
}
const select = 'block h-9 w-full rounded-lg border bg-background px-2'
export default function InstrumentsPage() {
  const {isManager,currentUser} = useAuth()
  const [currency,setCurrency] = useState('TRY')
  const [openOnly,setOpenOnly] = useState(true)
  const [busy,setBusy] = useState(false)
  const query = useQuery({
    queryKey:['instruments',currentUser?.tenantId,currentUser?.id],enabled:isManager,
    queryFn:({signal}) => api.get<Instrument[]>('/instruments',signal),
  })
  if (!isManager) return <p>Yönetici yetkisi gerekiyor.</p>
  const rows = query.data?.filter(r => !openOnly || r.status === 'open') ?? []
  async function save(url:string,body:unknown,form?:HTMLFormElement) {
    if (busy) return
    setBusy(true)
    try {
      await api.post(url,body)
      if (form) {form.reset();setCurrency('TRY')}
      toast.success('Evrak kaydedildi.')
      await query.refetch()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'İşlem başarısız.') }
    finally {setBusy(false)}
  }
  function close(r:Instrument,status:string) {
    const rate = r.currency !== 'TRY' && status === 'settled' ? prompt('Kapanış kuru (TL)',r.rate) : '1'
    if (rate && confirm(r.serial+' kapatılsın mı? Bu işlem geri alınamaz.')) void save('/instruments/close',{id:r.id,status,rate})
  }
  return <>
    <PageHeader title="Çek ve senet" description="Vade ve kur farkı takibi. Evrak kapatmak para transferi, kasa hareketi veya muhasebe fişi oluşturmaz."/>
    <SectionCard title="Yeni evrak">
      <form onSubmit={e => {
        e.preventDefault()
        void save('/instruments',Object.fromEntries(new FormData(e.currentTarget)),e.currentTarget)
      }} className="grid items-end gap-3 text-sm md:grid-cols-3">
        <label>Tür<select name="kind" className={select}><option value="check">Çek</option><option value="note">Senet</option></select></label>
        <label>Yön<select name="direction" className={select}><option value="receive">Alınan</option><option value="pay">Verilen</option></select></label>
        <label>Seri numarası<Input name="serial" required maxLength={80}/></label>
        <label>Karşı taraf<Input name="party" required maxLength={255}/></label>
        <label>Vade<Input type="date" name="due" required/></label>
        <label>Tutar<Input name="amount" inputMode="decimal" required/></label>
        <label>Para birimi<select className={select} name="currency" value={currency} onChange={e => setCurrency(e.target.value)}>
          {['TRY','EUR','USD','GBP'].map(code => <option key={code}>{code}</option>)}
        </select></label>
        <label>Giriş kuru (TL)<Input key={currency} name="rate" inputMode="decimal" required readOnly={currency==='TRY'} defaultValue={currency==='TRY'?'1':''}/></label>
        <Button type="submit" disabled={busy}>Evrak ekle</Button>
      </form>
    </SectionCard>
    <SectionCard title="Vade listesi" action={<Button variant="outline" onClick={() => setOpenOnly(!openOnly)}>{openOnly?'Tümünü göster':'Sadece açıklar'}</Button>}>
      {query.isError ? <p role="alert">Evraklar alınamadı.</p> : query.isPending ? <p>Yükleniyor…</p> :
        !rows.length ? <p>Gösterilecek evrak yok.</p> :
        <Table><TableHeader><TableRow>{['Vade','Evrak','Karşı taraf','Tutar','Giriş / kapanış kuru','Kur farkı (TL)','Durum','İşlem'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.map(r => <TableRow key={r.id}>
            <TableCell>{r.due}</TableCell><TableCell>{r.direction==='receive'?'Alınan':'Verilen'} {r.kind==='check'?'çek':'senet'} · {r.serial}</TableCell>
            <TableCell>{r.party}</TableCell><TableCell>{r.amount} {r.currency}</TableCell>
            <TableCell>{r.rate} / {r.closingRate ?? '—'}</TableCell><TableCell>{r.difference ?? '—'}</TableCell>
            <TableCell>{r.status==='open' && r.due < istanbulDate() ? 'Vadesi geçti' : labels[r.status]}</TableCell>
            <TableCell>{r.status==='open' && <>
              <Button disabled={busy} onClick={() => close(r,'settled')}>{r.direction==='receive'?'Tahsil edildi':'Ödendi'}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => close(r,'returned')}>İade</Button>
              <Button variant="ghost" disabled={busy} onClick={() => close(r,'cancelled')}>İptal</Button>
            </>}</TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    </SectionCard>
  </>
}
