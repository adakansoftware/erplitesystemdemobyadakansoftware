'use client'

import { useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { ApiError, api } from '@/lib/api/client'
import {
  dealStageMeta, leadStatusMeta, taskPriorityMeta, type Deal, type Lead, type Task,
} from '@/lib/data/crm'
import { parseDecimal } from './form-number'
import type { Invoice } from '@/lib/data/invoices'

export type Editor =
  | { kind: 'leads'; item?: Lead }
  | { kind: 'deals'; item?: Deal }
  | { kind: 'tasks'; item?: Task; invoice?: Invoice }

const labels = {
  leads: ['Yeni aday', 'Adayı düzenle', 'Ad soyad'],
  deals: ['Yeni fırsat', 'Fırsatı düzenle', 'Fırsat adı'],
  tasks: ['Yeni görev', 'Görevi düzenle', 'Görev adı'],
}
export const selectStyle = 'h-9 min-w-0 rounded-lg border border-input bg-background px-2 text-sm focus-visible:outline-ring'
const fieldStyle = 'grid min-w-0 gap-1.5 text-sm font-medium'

export function crmError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 400) return 'Alanları kontrol edin. E-posta, tarih veya tutar geçersiz olabilir.'
    if (error.status === 403) return 'Bu işlem için yetkiniz yok.'
    if (error.status === 404 && error.message.endsWith('not found')) return 'Kayıt bulunamadı. Listeyi yenileyin.'
    return error.message
  }
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : 'İşlem tamamlanamadı. Bağlantınızı kontrol edin.'
}

export function Options({ items }: { items: Record<string, { label: string }> }) {
  return Object.entries(items).map(([value, meta]) => (
    <option key={value} value={value}>{meta.label}</option>
  ))
}

function payload(editor: Editor, data: FormData) {
  const read = (key: string) => String(data.get(key) ?? '').trim()
  const title = read('title')
  if (!title) throw new Error(labels[editor.kind][2] + ' alanını doldurun.')
  const owner = read('owner')
  if (editor.kind === 'tasks') {
    const [relatedType, relatedId] = read('document').split(':')
    const changed = relatedId !== editor.item?.relatedId || (relatedType || undefined) !== editor.item?.relatedType
    return {
      title, owner, priority: read('priority'), related: read('related'), due: read('due') || null,
      ...(changed && { relatedType: relatedType || null, relatedId: relatedId || null }),
    }
  }
  const value = parseDecimal(read('value'), 2)
  if (!Number.isFinite(value) || value < 0) {
    throw new Error('Tutar sıfır veya üzeri olmalı. En fazla iki ondalık basamak girin.')
  }
  const note = read('note')
  if (editor.kind === 'leads') {
    return {
      name: title, owner, value, note, company: read('company'), source: read('source'),
      phone: read('phone'), email: read('email'), status: read('status'),
    }
  }
  const currentAccountId = read('currentAccountId') || null
  return {
    title, owner, value, note, stage: read('stage'), closeDate: read('closeDate') || null,
    ...(currentAccountId !== editor.item?.currentAccountId && { currentAccountId }),
  }
}

export function CrmEditor({ editor, close }: { editor: Editor; close: (saved: boolean) => void }) {
  const { currentUser } = useAuth()
  const { currentAccounts, refreshCrm, invoices, quotations, purchases } = useErpCollections()
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [createTitle, editTitle, fieldLabel] = labels[editor.kind]
  const initial = editor.item
  const accountId = editor.kind === 'deals' ? editor.item?.currentAccountId : undefined
  const invoice = editor.kind === 'tasks' ? editor.invoice : undefined
  const task = editor.kind === 'tasks' ? editor.item : undefined
  const link = task?.relatedId ? task.relatedType + ':' + task.relatedId : invoice ? 'invoice:' + invoice.id : ''
  const documents = editor.kind === 'tasks' ? [
    ...invoices.map(row => ({ value: 'invoice:' + row.id, label: row.id + ' · ' + row.customer })),
    ...quotations.map(row => ({ value: 'quotation:' + row.id, label: row.id + ' · ' + row.customer })),
    ...purchases.map(row => ({ value: 'purchaseOrder:' + row.id, label: row.id + ' · ' + row.supplier })),
  ] : []

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setError('')
    try {
      const body = payload(editor, new FormData(event.currentTarget))
      setBusy(true)
      const path = '/crm/' + editor.kind
      if (initial) await api.put(path + '/' + encodeURIComponent(initial.id), body)
      else await api.post(path, body)
    } catch (error) {
      setError(crmError(error))
      setBusy(false)
      submitting.current = false
      return
    }
    try {
      await refreshCrm(editor.kind)
      toast.success(initial ? 'Değişiklikler kaydedildi.' : 'Kayıt oluşturuldu.')
    } catch {
      toast.warning('Kayıt kaydedildi. Listeyi yenileyin.')
    }
    close(true)
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !submitting.current) close(false) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{initial ? editTitle : createTitle}</DialogTitle>
          <DialogDescription>
            {editor.kind === 'tasks' ? 'Son tarihi boş bırakarak süresiz görev oluşturabilirsiniz.' : 'Tutarı Türk lirası olarak girin.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className={fieldStyle + ' sm:col-span-2'}>{fieldLabel}
              <Input name="title" required maxLength={255} autoFocus
                defaultValue={initial ? ('name' in initial ? initial.name : initial.title) : invoice && ('Fatura takibi · ' + invoice.id)} />
            </label>
            {editor.kind === 'leads' && <>
              <label className={fieldStyle}>Şirket
                <Input name="company" maxLength={255} defaultValue={editor.item?.company} />
              </label>
              <label className={fieldStyle}>Kaynak
                <Input name="source" maxLength={100} defaultValue={editor.item?.source} placeholder="Örn. Referans" />
              </label>
              <label className={fieldStyle}>Telefon
                <Input name="phone" type="tel" maxLength={30} defaultValue={editor.item?.phone} />
              </label>
              <label className={fieldStyle}>E-posta
                <Input name="email" type="email" maxLength={255} defaultValue={editor.item?.email} />
              </label>
              <label className={fieldStyle}>Durum
                <select name="status" className={selectStyle} defaultValue={editor.item?.status ?? 'new'}>
                  <Options items={leadStatusMeta} />
                </select>
              </label>
            </>}
            {editor.kind === 'deals' && <>
              <label className={fieldStyle}>Cari hesap
                <select name="currentAccountId" defaultValue={accountId ?? ''} className={selectStyle}>
                  <option value="">Bağlı hesap yok</option>
                  {accountId && !currentAccounts.some(account => account.id === accountId) &&
                    <option value={accountId}>Mevcut hesap · {accountId}</option>}
                  {currentAccounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.id}</option>)}
                </select>
              </label>
              <label className={fieldStyle}>Kapanış tarihi
                <Input name="closeDate" type="date" defaultValue={editor.item?.closeDate} />
              </label>
              <label className={fieldStyle}>Aşama
                <select name="stage" defaultValue={editor.item?.stage ?? 'lead'} className={selectStyle}>
                  <Options items={dealStageMeta} />
                </select>
              </label>
            </>}
            {editor.kind !== 'tasks' ? (
              <label className={fieldStyle}>Tutar (₺)
                <Input name="value" inputMode="decimal" required defaultValue={editor.item?.value ?? '0'} />
              </label>
            ) : <>
              <label className={fieldStyle}>Son tarih
                <Input name="due" type="date" defaultValue={editor.item?.due ?? invoice?.dueDate} />
              </label>
              <label className={fieldStyle}>Öncelik
                <select name="priority" defaultValue={editor.item?.priority ?? 'medium'} className={selectStyle}>
                  <Options items={taskPriorityMeta} />
                </select>
              </label>
              <label className={fieldStyle}>İlgili kişi veya şirket
                <Input name="related" maxLength={255} defaultValue={editor.item?.related ?? invoice?.customer} />
              </label>
            </>}
            <label className={fieldStyle + (editor.kind !== 'tasks' ? ' sm:col-span-2' : '')}>Sorumlu
              <Input name="owner" maxLength={255} defaultValue={initial ? initial.owner : currentUser?.name} />
            </label>
            {editor.kind === 'tasks' ? (
              <label className={fieldStyle + ' sm:col-span-2'}>İlgili belge
                <select name="document" className={selectStyle + ' w-full'} defaultValue={link}>
                  <option value="">Belgeye bağlama</option>
                  {link && !documents.some(row => row.value === link) && <option value={link}>Mevcut bağlantı · {task?.relatedId}</option>}
                  {documents.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}
                </select>
              </label>
            ) : (
              <label className={fieldStyle + ' sm:col-span-2'}>Not
                <Textarea name="note" rows={2} maxLength={10000} defaultValue={editor.item?.note} />
              </label>
            )}
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>Vazgeç</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
