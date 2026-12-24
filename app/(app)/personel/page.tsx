'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/shared/page-header'
import { SectionCard } from '@/components/shared/module-primitives'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { istanbulDate } from '@/lib/data/follow-up'

type People = {
  people:{id:string;name:string;code:string;department:string;joined:string;active:boolean}[]
  leaves:{id:string;employeeId:string;start:string;end:string}[]
}
export default function PersonnelPage() {
  const {isAdmin,currentUser} = useAuth()
  const [busy,setBusy] = useState(false)
  const query = useQuery({
    queryKey:['personnel',currentUser?.tenantId,currentUser?.id],enabled:isAdmin,
    queryFn:({signal}) => api.get<People>('/personnel',signal),
  })
  if (!isAdmin) return <p>Bu sayfa için yönetici yetkisi gerekiyor.</p>
  if (!query.data || query.isError) return <p>{query.isError?'Personel alınamadı.':'Yükleniyor…'}</p>
  const {people,leaves} = query.data
  const today = istanbulDate()
  const onLeave = new Set(leaves.filter(l => l.start<=today && l.end>=today).map(l => l.employeeId))
  async function save(kind:string,body:object,form?:HTMLFormElement) {
    if (busy) return
    setBusy(true)
    try {
      await api.post('/personnel',{kind,...body})
      form?.reset()
      await query.refetch()
      toast.success('Kaydedildi.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Kayıt başarısız.') }
    finally {setBusy(false)}
  }
  return <>
    <PageHeader title="Personel" description="Sicil ve izin takibi. Buradaki kayıtlar kullanıcı hesabı veya giriş yetkisi oluşturmaz."/>
    <SectionCard title="Yeni personel">
      <form className="grid items-end gap-3 text-sm md:grid-cols-3 xl:grid-cols-5" onSubmit={e => {
        e.preventDefault()
        void save('add',Object.fromEntries(new FormData(e.currentTarget)),e.currentTarget)
      }}>
        <label>Sicil numarası<Input name="code" required maxLength={30}/></label>
        <label>Ad soyad<Input name="name" required minLength={2} maxLength={150}/></label>
        <label>Departman<Input name="department" required maxLength={100}/></label>
        <label>İşe giriş<Input name="joined" type="date" required defaultValue={today}/></label>
        <Button type="submit" disabled={busy}>Personel ekle</Button>
      </form>
    </SectionCard>
    <SectionCard title="Personel listesi">
      {!people.length && <p>Henüz personel yok.</p>}
      {people.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-2 text-sm">
        <span>{p.code} · {p.name} · {p.department} · {p.joined}</span>
        <span>{!p.active?'Pasif':onLeave.has(p.id)?'İzinli':'Aktif'}</span>
        <Button variant="outline" disabled={busy} onClick={() => void save('active',{id:p.id,active:!p.active})}>{p.active?'Pasife al':'Etkinleştir'}</Button>
      </div>)}
    </SectionCard>
    <SectionCard title="İzin takvimi" description="Başlangıç ve bitiş tarihleri izin süresine dahildir.">
      <form className="grid items-end gap-3 text-sm md:grid-cols-4" onSubmit={e => {
        e.preventDefault()
        void save('leave',Object.fromEntries(new FormData(e.currentTarget)),e.currentTarget)
      }}>
        <label>Çalışan<select required name="employeeId" className="block h-9 w-full rounded-lg border bg-background px-2">
          <option value="">Personel seçin</option>
          {people.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
        </select></label>
        <label>İzin başlangıcı<Input name="start" type="date" required/></label>
        <label>İzin bitişi<Input name="end" type="date" required/></label>
        <Button type="submit" disabled={busy}>İzin ekle</Button>
      </form>
      {leaves.map(l => <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm">
        <span>{people.find(p => p.id===l.employeeId)?.name} · {l.start} – {l.end}</span>
        <Button variant="ghost" disabled={busy} onClick={() => {if (confirm('İzin iptal edilsin mi?')) void save('cancel',{id:l.id})}}>İzni iptal et</Button>
      </div>)}
    </SectionCard>
  </>
}
