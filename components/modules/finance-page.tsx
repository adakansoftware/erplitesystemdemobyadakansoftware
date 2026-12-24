'use client'

import Link from 'next/link'
import { useRef, useState, type FormEvent } from 'react'
import { Building2, Minus, Plus, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { PageHeader } from '@/components/shared/page-header'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/hooks/use-auth'
import { useErpCollections } from '@/hooks/use-erp-store'
import { transactionMeta, type FinanceAccount, type TransactionType } from '@/lib/data/finance'
import { istanbulDate } from '@/lib/data/follow-up'
import { formatCurrency, formatDate, formatNumber } from '@/lib/ui-meta'
import { parseFinanceAmount } from './finance-amount'
import { searchText } from './product-filter'

const selectStyle = 'h-9 w-full min-w-0 truncate rounded-lg border border-input bg-card px-2 text-sm focus-visible:outline-ring'
const categories = ['Tahsilat', 'Ödeme', 'Kira', 'Maaş', 'Diğer']
type DialogKind = 'account' | TransactionType

export function FinancePageClient() {
  const { isManager } = useAuth()
  const {
    createFinanceAccount, createTransaction, financeAccounts, transactions, currentAccounts,
    hydrated, error, refreshFinance,
  } = useErpCollections()
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('all')
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [accountType, setAccountType] = useState<FinanceAccount['type']>('cash')
  const [selectedId, setSelectedId] = useState('')
  const [amountText, setAmountText] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)

  const active = financeAccounts.filter(account => account.active)
  const selected = active.find(account => account.id === selectedId)
  const amount = parseFinanceAmount(amountText)
  const byId = new Map(financeAccounts.map(account => [account.id, account]))
  const currentById = new Map(currentAccounts.map(account => [account.id, account]))
  const needle = searchText(query).replaceAll(' ', '')
  const filtered = financeAccounts.filter(account =>
    (tab === 'all' || account.type === tab) &&
    searchText([account.name, account.bankName, account.iban].join(' ')).replaceAll(' ', '').includes(needle),
  )
  const tlBalance = active.reduce((sum, account) => sum + (account.currency === 'TRY' ? account.balance : 0), 0)
  const latest = transactions[0]
  const loadError = error && /Kasa banka|Finans hareketleri/i.test(error)

  function open(kind: DialogKind) {
    if (!isManager || pending.current) return
    setAccountType(tab === 'bank' ? 'bank' : 'cash')
    setSelectedId(previous => active.some(row => row.id === previous) ? previous : active[0]?.id ?? '')
    setAmountText('')
    setFormError('')
    setDialog(kind)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dialog || !isManager || pending.current) return
    const form = new FormData(event.currentTarget)
    const field = (name: string) => String(form.get(name) ?? '').trim()
    pending.current = true
    setSaving(true)
    setFormError('')
    try {
      if (dialog === 'account') {
        const name = field('name')
        const iban = field('iban').replace(/\s/g, '').toUpperCase()
        if (name.length < 2) return setFormError('Hesap adı en az iki karakter olmalı.')
        if (iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) {
          return setFormError('IBAN biçimini kontrol edin veya alanı boş bırakın.')
        }
        const created = await createFinanceAccount({
          name, type: accountType, currency: field('currency'),
          bankName: field('bankName') || undefined, iban: iban || undefined,
        })
        setSelectedId(created.id)
        setTab('all')
        setQuery('')
        toast.success('Hesap oluşturuldu.')
      } else {
        if (!selected) return setFormError('Aktif bir hesap seçin.')
        if (!Number.isFinite(amount)) return setFormError('Sıfırdan büyük bir tutar girin. Örnek 1.250,50')
        if (field('description').length < 2) return setFormError('Açıklama en az iki karakter olmalı.')
        await createTransaction({
          date: field('date'), category: field('category'), description: field('description'),
          financeAccountId: selected.id, type: dialog, amount,
          currentAccountId: selected.currency === 'TRY' ? field('currentAccountId') || undefined : undefined,
        })
        toast.success('İşlem kaydedildi.')
      }
      setDialog(null)
    } catch (failure) {
      setFormError(failure instanceof Error ? failure.message : 'İşlem kaydedilemedi.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Kasa & Banka" description="Hesap bakiyeleri ve son hareketler.">
        {isManager && <>
          <Button variant="outline" render={<Link href="/kasa-banka/mutabakat">Ekstre mutabakatı</Link>} />
          <Button variant="outline" render={<Link href="/kasa-banka/evrak">Çek ve senet</Link>} />
          <Button variant="outline" onClick={() => open('account')}><Plus />Yeni hesap</Button>
          <Button variant="outline" disabled={!active.length} onClick={() => open('expense')}><Minus />Gider ekle</Button>
          <Button disabled={!active.length} onClick={() => open('income')}><Plus />Gelir ekle</Button>
        </>}
      </PageHeader>
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-4 text-sm">
          Finans kayıtları güncellenemedi.
          <Button variant="outline" onClick={() => void refreshFinance()}>Tekrar dene</Button>
        </div>
      )}
      {!hydrated ? <Skeleton className="h-60" role="status" aria-label="Hesaplar yükleniyor" /> : <>
        <MetricGrid items={[
          { label: 'Aktif hesaplar (TL)', value: formatCurrency(tlBalance), valueClassName: 'text-xl font-semibold tabular-nums wrap-anywhere' },
          { label: 'Aktif kasa', value: formatNumber(active.filter(row => row.type === 'cash').length) },
          { label: 'Aktif banka hesabı', value: formatNumber(active.filter(row => row.type === 'bank').length) },
          { label: 'Son işlem', value: latest ? formatCurrency(latest.amount, byId.get(latest.financeAccountId ?? '')?.currency) : '—',
            valueClassName: 'text-xl font-semibold tabular-nums wrap-anywhere',
            badge: latest && transactionMeta[latest.type].label, badgeVariant: latest && transactionMeta[latest.type].variant },
        ]} />
        <SectionCard title="Hesaplar">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList aria-label="Hesap türüne göre filtrele">
                <TabsTrigger value="all">Tümü</TabsTrigger>
                <TabsTrigger value="cash">Kasa</TabsTrigger>
                <TabsTrigger value="bank">Banka</TabsTrigger>
              </TabsList>
            </Tabs>
            <SearchInput value={query} onChange={setQuery} placeholder="Hesap adı veya IBAN" className="sm:w-64" />
          </div>
          {!filtered.length && !loadError && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {financeAccounts.length ? 'Eşleşen hesap bulunamadı.' : isManager
                ? 'Gelir veya gider kaydetmek için önce yeni bir hesap açın.' : 'Henüz hesap yok.'}
            </p>
          )}
          <div className="mt-4 grid gap-3 xl:grid-cols-2">
            {filtered.map(account => {
              const Icon = account.type === 'cash' ? Wallet : Building2
              return (
                <div key={account.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border p-4 text-sm">
                  <Icon className="size-5 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1 basis-32">
                    <p className="font-medium wrap-anywhere">{account.name} {!account.active && <Badge variant="secondary">Pasif</Badge>}</p>
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {account.type === 'bank' ? account.bankName || 'Banka' : 'Kasa'} · {account.currency}
                    </p>
                    {account.iban && <p className="mt-1 font-mono text-xs text-muted-foreground wrap-anywhere">{account.iban}</p>}
                  </div>
                  <span className="text-base font-semibold tabular-nums">{formatCurrency(account.balance, account.currency)}</span>
                </div>
              )
            })}
          </div>
        </SectionCard>

        <SectionCard title="Son hareketler" contentClassName="px-0">
          {!transactions.length ? (
            <p className="px-6 text-sm text-muted-foreground">{loadError ? 'Hareketler yüklenemedi.' : 'Henüz hareket yok.'}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4 sm:pl-6">İşlem</TableHead>
                  <TableHead className="hidden md:table-cell">Tarih</TableHead>
                  <TableHead className="hidden sm:table-cell">Hesap</TableHead>
                  <TableHead className="hidden lg:table-cell">Kategori</TableHead>
                  <TableHead className="pr-4 text-right sm:pr-6">Tutar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.map(row => {
                  const account = byId.get(row.financeAccountId ?? '')
                  const current = currentById.get(row.currentAccountId ?? '')
                  const meta = transactionMeta[row.type]
                  return (
                    <TableRow key={row.id} id={row.id} className="scroll-mt-24">
                      <TableCell className="max-w-52 whitespace-normal pl-4 wrap-anywhere sm:pl-6">
                        <p className="font-medium">{row.description}</p>
                        <p className="text-xs text-muted-foreground">
                          <span className="font-mono">{row.id}</span>
                          <span className="md:hidden"> · {formatDate(row.date)}</span>
                          <span className="sm:hidden"> · {row.account}</span>
                        </p>
                        {current && <Link className="text-xs text-primary hover:underline" href={'/cari-hesaplar/' + current.id}>{current.name}</Link>}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{formatDate(row.date)}</TableCell>
                      <TableCell className="hidden max-w-40 truncate sm:table-cell">{row.account}</TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">{row.category}</TableCell>
                      <TableCell className="pr-4 text-right sm:pr-6">
                        <div className="flex flex-col items-end justify-end gap-1 lg:flex-row lg:items-center lg:gap-3">
                          <span className="font-medium tabular-nums">{formatCurrency(row.amount, account?.currency)}</span>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </SectionCard>
      </>}

      <Dialog open={isManager && dialog !== null} onOpenChange={open => { if (!open && !pending.current) setDialog(null) }}>
        <DialogContent showCloseButton={!saving} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{dialog === 'account' ? 'Yeni hesap' : dialog === 'income' ? 'Gelir ekle' : 'Gider ekle'}</DialogTitle>
            <DialogDescription>
              {dialog === 'account' ? 'Hesap sıfır bakiye ile açılır.' : 'İşlem seçtiğiniz hesabın para biriminde kaydedilir.'}
            </DialogDescription>
          </DialogHeader>
          <form key={dialog} onSubmit={submit} className="space-y-4">
            <fieldset className="min-w-0 space-y-4" disabled={saving}>
              {dialog === 'account' ? <>
                <Field>
                  <FieldLabel htmlFor="finance-name">Hesap adı</FieldLabel>
                  <Input id="finance-name" name="name" required minLength={2} maxLength={255} placeholder="Örn. Merkez kasa" />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="finance-type">Hesap türü</FieldLabel>
                    <select id="finance-type" className={selectStyle} value={accountType}
                      onChange={event => setAccountType(event.target.value === 'bank' ? 'bank' : 'cash')}>
                      <option value="cash">Kasa</option>
                      <option value="bank">Banka</option>
                    </select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="finance-currency">Para birimi</FieldLabel>
                    <select className={selectStyle} id="finance-currency" name="currency" defaultValue="TRY">
                      {['TRY', 'USD', 'EUR', 'GBP'].map(code => <option key={code}>{code}</option>)}
                    </select>
                  </Field>
                </div>
                {accountType === 'bank' && <>
                  <Field>
                    <FieldLabel htmlFor="finance-bank">Banka adı</FieldLabel>
                    <Input id="finance-bank" name="bankName" maxLength={100} placeholder="İsteğe bağlı" />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="finance-iban">IBAN</FieldLabel>
                    <Input id="finance-iban" name="iban" maxLength={42} placeholder="İsteğe bağlı" className="font-mono" />
                  </Field>
                </>}
              </> : <>
                <Field>
                  <FieldLabel htmlFor="finance-account">Hesap</FieldLabel>
                  <select id="finance-account" className={selectStyle} value={selectedId} required
                    onChange={event => setSelectedId(event.target.value)}>
                    {active.map(row => <option key={row.id} value={row.id}>{row.name} · {row.currency}</option>)}
                  </select>
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="finance-amount">Tutar</FieldLabel>
                    <Input id="finance-amount" inputMode="decimal" placeholder="1.250,50" required autoComplete="off"
                      value={amountText} onChange={event => setAmountText(event.target.value)} className="h-9 tabular-nums" />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="finance-date">Tarih</FieldLabel>
                    <Input id="finance-date" name="date" type="date" defaultValue={istanbulDate()} required className="h-9" />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="finance-description">Açıklama</FieldLabel>
                  <Input id="finance-description" name="description" required minLength={2} maxLength={500} placeholder="İşlem açıklaması" />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="finance-category">Kategori</FieldLabel>
                    <select id="finance-category" name="category" defaultValue={dialog === 'income' ? 'Tahsilat' : 'Ödeme'} className={selectStyle}>
                      {categories.map(name => <option key={name}>{name}</option>)}
                    </select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="finance-current">Cari hesap</FieldLabel>
                    <select id="finance-current" name="currentAccountId" className={selectStyle} defaultValue="" disabled={selected?.currency !== 'TRY'}>
                      <option value="">Cari hesaba bağlama</option>
                      {currentAccounts.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
                    </select>
                  </Field>
                </div>
                {selected && selected.currency !== 'TRY' && (
                  <p className="text-xs text-muted-foreground">Cari hesap ekstresi TL ile tutulur. Döviz işlemleri ekstreye bağlanamaz.</p>
                )}
                {selected && Number.isFinite(amount) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-accent p-3 text-sm text-accent-foreground" aria-live="polite">
                    <span>İşlem sonrası bakiye</span>
                    <strong className="tabular-nums">{formatCurrency(selected.balance + (dialog === 'income' ? amount : -amount), selected.currency)}</strong>
                  </div>
                )}
              </>}
            </fieldset>
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            <DialogFooter>
              <Button variant="outline" type="button" disabled={saving} onClick={() => setDialog(null)}>Vazgeç</Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Kaydediliyor…' : dialog === 'account' ? 'Hesabı kaydet' : 'İşlemi kaydet'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
