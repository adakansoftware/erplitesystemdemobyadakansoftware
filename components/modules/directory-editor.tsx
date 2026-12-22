'use client'

import { useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useErpCollections } from '@/hooks/use-erp-store'
import { api } from '@/lib/api/client'
import type { CurrentAccount } from '@/lib/data/accounts'
import type { Company, Contact } from '@/lib/data/crm'
import { crmError, selectStyle } from './crm-editor'
import { parseDecimal } from './form-number'

export type DirectoryEntry =
  | { kind: 'companies'; item?: Company }
  | { kind: 'contacts'; item?: Contact; companyId?: string }
  | { kind: 'customers'; item?: CurrentAccount }

const labels = {
  companies: ['Yeni firma', 'Firmayı düzenle', 'Firma adı', 'Firmayı bir cari hesaba bağlayarak ilgili fırsatları takip edebilirsiniz.'],
  contacts: ['Yeni kişi', 'Kişiyi düzenle', 'Ad soyad', 'Firmaya bağlanan kişiler ilgili müşterinin hesabında da görünür.'],
  customers: ['Yeni müşteri', 'Müşteriyi düzenle', 'Müşteri adı', 'Müşteri bilgileri cari hesap kartında saklanır.'],
}
const field = 'grid min-w-0 gap-1.5 text-sm font-medium'

export function DirectoryEditor({ editor, close }: { editor: DirectoryEntry; close: (saved: boolean) => void }) {
  const { companies, currentAccounts, createCurrentAccount, updateCurrentAccount, refreshCrm } = useErpCollections()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [createTitle, editTitle, nameLabel, description] = labels[editor.kind]
  const initial = editor.item
  const choices = editor.kind === 'contacts' ? companies : currentAccounts
  const linkedId = editor.kind === 'contacts'
    ? editor.item?.companyId ?? editor.companyId
    : editor.kind === 'companies' ? editor.item?.currentAccountId : undefined

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    const form = new FormData(event.currentTarget)
    const read = (key: string) => String(form.get(key) ?? '').trim()
    const data = { name: read('name'), email: read('email'), phone: read('phone') }
    if (!data.name) return setError(nameLabel + ' alanını doldurun.')
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      if (editor.kind === 'customers') {
        if (data.name.length < 2) throw new Error('Müşteri adı en az iki karakter olmalı.')
        const creditLimit = parseDecimal(read('creditLimit') || '0', 2)
        if (!(creditLimit >= 0)) throw new Error('Kredi limiti negatif olamaz. En fazla iki ondalık basamak girin.')
        const customer = { ...data, city: read('city'), taxNumber: read('taxNumber'), creditLimit }
        if (editor.item) await updateCurrentAccount(editor.item.id, customer)
        else await createCurrentAccount({ ...customer, type: 'customer' })
      } else {
        const path = '/crm/' + editor.kind
        const selectedId = read('linkedId') || null
        // An unchanged link may refer to an inactive account. Preserve it on partial updates.
        const changed = selectedId !== (linkedId ?? null) || !initial
        const body = editor.kind === 'contacts' ? {
          ...data, title: read('title'), note: read('note'), ...(changed && { companyId: selectedId }),
        } : {
          ...data, sector: read('sector'), city: read('city'), website: read('website'),
          ...(changed && { currentAccountId: selectedId }),
        }
        if (initial) await api.put(path + '/' + encodeURIComponent(initial.id), body)
        else await api.post(path, body)
      }
    } catch (reason) {
      setError(crmError(reason))
      setBusy(false)
      submitting.current = false
      return
    }
    try {
      if (editor.kind !== 'customers') await refreshCrm(editor.kind)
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
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className={field + ' sm:col-span-2'}>{nameLabel}
              <Input name="name" autoFocus required maxLength={255} defaultValue={initial?.name} />
            </label>
            {editor.kind !== 'customers' && (
              <label className={field + ' sm:col-span-2'}>{editor.kind === 'contacts' ? 'Firma' : 'Cari hesap'}
                <select name="linkedId" className={selectStyle} defaultValue={linkedId ?? ''}
                  aria-label={editor.kind === 'contacts' ? 'Firma' : 'Cari hesap'}>
                  <option value="">Bağlantı yok</option>
                  {linkedId && !choices.some(row => row.id === linkedId) && <option value={linkedId}>Mevcut bağlantı · {linkedId}</option>}
                  {choices.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
                </select>
              </label>
            )}
            {editor.kind === 'companies' && (
              <label className={field}>Sektör
                <Input name="sector" maxLength={100} defaultValue={editor.item?.sector} />
              </label>
            )}
            {editor.kind === 'customers' && (
              <label className={field}>Vergi no
                <Input name="taxNumber" maxLength={20} defaultValue={editor.item?.taxNumber} />
              </label>
            )}
            {editor.kind !== 'contacts' && (
              <label className={field}>Şehir
                <Input name="city" maxLength={100} defaultValue={editor.item?.city} />
              </label>
            )}
            {editor.kind === 'contacts' && (
              <label className={field + ' sm:col-span-2'}>Unvan
                <Input name="title" maxLength={100} defaultValue={editor.item?.title} />
              </label>
            )}
            <label className={field}>Telefon
              <Input name="phone" type="tel" maxLength={30} defaultValue={initial?.phone} />
            </label>
            <label className={field}>E-posta
              <Input name="email" type="email" maxLength={255} defaultValue={initial?.email} />
            </label>
            {editor.kind === 'companies' && (
              <label className={field + ' sm:col-span-2'}>Web sitesi
                <Input name="website" maxLength={255} defaultValue={editor.item?.website} />
              </label>
            )}
            {editor.kind === 'contacts' && (
              <label className={field + ' sm:col-span-2'}>Not
                <Textarea name="note" maxLength={10000} defaultValue={editor.item?.note} />
              </label>
            )}
            {editor.kind === 'customers' && (
              <label className={field + ' sm:col-span-2'}>Kredi limiti (₺)
                <Input name="creditLimit" inputMode="decimal" defaultValue={editor.item?.creditLimit ?? 0} />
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
