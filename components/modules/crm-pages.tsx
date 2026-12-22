'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import { Check, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page-header'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { dealStageMeta, leadStatusMeta, taskPriorityMeta, type Task } from '@/lib/data/crm'
import { istanbulDate } from '@/lib/data/follow-up'
import { formatCurrency, formatDate, type BadgeVariant } from '@/lib/ui-meta'
import { CrmEditor, Options, crmError, selectStyle, type Editor } from './crm-editor'
import { searchText } from './product-filter'

const pages = {
  leads: { title: 'Satış adayları', create: 'Yeni aday', search: 'Ad, şirket, telefon veya e-posta ara', options: leadStatusMeta },
  deals: { title: 'Satış fırsatları', create: 'Yeni fırsat', search: 'Fırsat, müşteri veya sorumlu ara', options: dealStageMeta },
  tasks: { title: 'Görevler', create: 'Yeni görev', search: 'Görev, müşteri veya sorumlu ara', options: {
    open: { label: 'Açık' }, late: { label: 'Geciken' }, done: { label: 'Tamamlandı' },
  } },
}

type Row = {
  id: string; title: string; detail: string; owner: string; status: string; value: string
  badge: {label: string; variant: BadgeVariant}; editor: Editor; task?: Task; late?: boolean
}

function taskHref(task: Task) {
  if (!task.relatedId || !task.relatedType) return undefined
  const routes = {
    invoice:'/faturalar/', quotation:'/teklifler/', purchaseOrder:'/satin-alma/', currentAccount:'/cari-hesaplar/',
    lead:'/leads#', deal:'/anlasmalar#', company:'/firmalar#', contact:'/musteriler#',
  }
  const route = routes[task.relatedType]
  return route ? route + encodeURIComponent(task.relatedId) : undefined
}

function CrmList({ kind }: {kind: keyof typeof pages}) {
  const { leads, deals, tasks, toggleTask, deleteTask, refreshCrm, error, hydrated } = useErpCollections()
  const { isManager } = useAuth()
  const [editor, setEditor] = useState<Editor | null>(null)
  const [remove, setRemove] = useState<Task | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const page = pages[kind]
  const today = istanbulDate()
  const late = (task: Task) => !task.done && Boolean(task.due) && task.due < today
  const metrics = kind === 'leads' ? [
    { label: 'Tüm adaylar', value: leads.length },
    { label: 'Yeni', value: leads.filter(item => item.status === 'new').length },
    { label: 'Nitelikli', value: leads.filter(item => item.status === 'qualified').length },
    { label: 'Potansiyel satış', value: formatCurrency(leads.reduce((sum, item) => sum + (item.status === 'lost' ? 0 : item.value), 0)) },
  ] : kind === 'deals' ? [
    { label: 'Tüm fırsatlar', value: deals.length },
    { label: 'Açık fırsatlar', value: formatCurrency(deals.reduce((sum, item) => sum + (['won','lost'].includes(item.stage) ? 0 : item.value), 0)) },
    { label: 'Kazanılan', value: deals.filter(item => item.stage === 'won').length },
    { label: 'Kaybedilen', value: deals.filter(item => item.stage === 'lost').length },
  ] : [
    { label: 'Açık', value: tasks.filter(item => !item.done).length },
    { label: 'Yüksek öncelikli', value: tasks.filter(item => !item.done && item.priority === 'high').length },
    { label: 'Geciken', value: tasks.filter(late).length },
    { label: 'Tamamlanan', value: tasks.filter(item => item.done).length },
  ]
  const rows: Row[] = kind === 'leads' ? leads.map((item): Row => ({
    id: item.id, title: item.name, owner: item.owner, status: item.status,
    detail: [item.company, item.source, item.phone, item.email].filter(Boolean).join(' · '),
    value: formatCurrency(item.value), badge: leadStatusMeta[item.status], editor: {kind, item},
  })) : kind === 'deals' ? deals.map((item): Row => ({
    id: item.id, title: item.title, owner: item.owner, status: item.stage,
    detail: [item.customer, item.closeDate && formatDate(item.closeDate)].filter(Boolean).join(' · '),
    value: formatCurrency(item.value), badge: dealStageMeta[item.stage], editor: {kind, item},
  })) : tasks.map((item): Row => ({
    id: item.id, title: item.title, detail: item.related, owner: item.owner, status: item.done ? 'done' : 'open',
    value: item.due ? formatDate(item.due) : 'Tarihsiz', task: item, late: late(item),
    badge: item.done ? {label:'Tamamlandı', variant:'success'} : taskPriorityMeta[item.priority], editor:{kind:'tasks',item},
  }))
  const terms = searchText(query).split(/\s+/)
  const matches = rows.filter(row => {
    if (status && !(status === 'late' ? row.late : status === row.status)) return false
    const text = searchText([row.id, row.title, row.detail, row.owner, row.task?.relatedId, row.badge?.label].join(' '))
    return terms.every(term => text.includes(term))
  })
  function reset() {
    setQuery('')
    setStatus('')
  }
  async function changeTask(item: Task, deleting = false) {
    if (busy.current) return
    busy.current = true
    setPending(true)
    try {
      if (deleting) await deleteTask(item.id)
      else await toggleTask(item.id)
      setRemove(null)
      toast.success(deleting ? 'Görev silindi.' : item.done ? 'Görev yeniden açıldı.' : 'Görev tamamlandı.')
    } catch (reason) {
      toast.error(crmError(reason))
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  return <>
    <PageHeader title={page.title} actions={<>
      {kind === 'deals' && <Button variant="outline" render={<Link href="/pipeline">Satış panosu</Link>} />}
      <Button onClick={() => setEditor({kind})}><Plus />{page.create}</Button>
    </>} />
    {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      Bazı kayıtlar yüklenemedi.<Button variant="outline" onClick={() => void refreshCrm()}>Tekrar dene</Button>
    </div>}
    {!hydrated ? <p role="status">Kayıtlar yükleniyor…</p> : <>
      <MetricGrid items={metrics} />
      <SectionCard title={page.title} description={`${matches.length} kayıt`} contentClassName="space-y-4">
        <div className="flex flex-wrap gap-2">
          <SearchInput value={query} onChange={setQuery} placeholder={page.search} className="min-w-44 flex-1" inputClassName="h-9" />
          <select className={selectStyle} aria-label="Duruma göre filtrele" value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">Tümü</option><Options items={page.options} />
          </select>
          {(status || query) && <Button variant="ghost" onClick={reset}>Temizle</Button>}
        </div>
        {!matches.length && <p className="py-8 text-center text-sm text-muted-foreground">{rows.length ? 'Eşleşen kayıt yok.' : 'Henüz kayıt yok.'}</p>}
        <div className="divide-y">
          {matches.map(row => <article key={row.id} id={row.id} className="flex scroll-mt-24 flex-wrap items-center gap-3 py-4 text-sm">
            <div className="min-w-0 basis-full md:flex-1">
              <h3 className={row.task?.done ? 'break-words text-muted-foreground line-through' : 'break-words font-medium'}>{row.title}</h3>
              <p className="mt-1 break-words text-xs text-muted-foreground">{[row.detail, row.owner].filter(Boolean).join(' · ')}</p>
              {row.task && taskHref(row.task) && <Link className="text-xs text-primary hover:underline" href={taskHref(row.task)!}>
                {row.task.relatedId}
              </Link>}
            </div>
            {row.badge && <Badge variant={row.badge.variant}>{row.badge.label}</Badge>}
            <span className={`font-medium tabular-nums md:min-w-28 md:text-right ${row.late ? 'text-destructive' : ''}`}>{row.value}</span>
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {row.task && <Button size="sm" disabled={pending} variant="outline" onClick={() => void changeTask(row.task!)}>
                {row.task.done ? <><Undo2 />Yeniden aç</> : <><Check />Tamamla</>}
              </Button>}
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setEditor(row.editor)}><Pencil />Düzenle</Button>
              {row.task && isManager && <Button size="icon" variant="ghost" disabled={pending} aria-label="Görevi sil"
                className="text-destructive" onClick={() => setRemove(row.task!)}><Trash2 /></Button>}
            </div>
          </article>)}
        </div>
      </SectionCard>
    </>}
    {editor && <CrmEditor editor={editor} close={saved => { setEditor(null); if (saved) reset() }} />}
    <Dialog open={Boolean(remove)} onOpenChange={open => { if (!open && !pending) setRemove(null) }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Görev silinsin mi?</DialogTitle>
          <DialogDescription>“{remove?.title}” kalıcı olarak silinecek.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={pending} variant="outline" onClick={() => setRemove(null)}>Vazgeç</Button>
          <Button disabled={pending} variant="destructive" onClick={() => remove && void changeTask(remove, true)}>Sil</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}

export function LeadsPageClient() { return <CrmList kind="leads" /> }
export function DealsPageClient() { return <CrmList kind="deals" /> }
export function TasksPageClient() { return <CrmList kind="tasks" /> }
