'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Pencil, Plus, UserPlus } from 'lucide-react'
import { MetricGrid, SectionCard } from '@/components/shared/module-primitives'
import { PageHeader } from '@/components/shared/page-header'
import { SearchInput } from '@/components/shared/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentAccounts } from '@/hooks/queries/use-current-accounts'
import { useErpCollections } from '@/hooks/use-erp-store'
import type { Contact } from '@/lib/data/crm'
import { formatCurrency } from '@/lib/ui-meta'
import { DirectoryEditor, type DirectoryEntry } from './directory-editor'
import { searchText } from './product-filter'

const rowStyle = 'flex scroll-mt-24 flex-wrap items-center gap-3 py-4 text-sm'
const subText = 'mt-1 break-words text-xs text-muted-foreground'
const detail = (...fields: Array<string | undefined>) => fields.filter(Boolean).join(' · ')

function ContactLinks({ people }: { people?: Contact[] }) {
  if (!people?.length) return null
  return <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
    {people.map(contact => <Link key={contact.id} href={'/musteriler#' + contact.id} className="break-words text-primary hover:underline">
      {detail(contact.name, contact.title)}
    </Link>)}
  </div>
}

export function DirectoryPage({ view }: { view: 'companies' | 'customers' }) {
  const { companies, contacts, currentAccounts, deals, hydrated, error, refreshCrm } = useErpCollections()
  const accounts = useCurrentAccounts()
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<DirectoryEntry | null>(null)
  const firms = view === 'companies'
  const customers = currentAccounts.filter(row => row.type === 'customer')
  const accountById = new Map(currentAccounts.map(account => [account.id, account]))
  const accountByCompany = new Map(companies.map(company => [company.id, company.currentAccountId]))
  const linkedAccounts = new Set(accountByCompany.values())
  const byCompany = new Map<string, Contact[]>()
  const byCustomer = new Map<string, Contact[]>()
  function link(index: Map<string, Contact[]>, id: string, contact: Contact) {
    const people = index.get(id) ?? []
    people.push(contact)
    index.set(id, people)
  }
  for (const person of contacts) {
    if (!person.companyId) continue
    link(byCompany, person.companyId, person)
    const accountId = accountByCompany.get(person.companyId)
    if (accountId) link(byCustomer, accountId, person)
  }

  const terms = searchText(query).split(/\s+/).filter(Boolean)
  const matches = (...values: Array<string | undefined>) => {
    const text = searchText(values.join(' '))
    return terms.every(term => text.includes(term))
  }
  const foundCompanies = !firms || !terms.length ? companies : companies.filter(company => matches(company.id, company.name, company.sector,
    company.city, company.phone, company.email, company.website, company.currentAccountId,
    company.currentAccountId && accountById.get(company.currentAccountId)?.name,
    byCompany.get(company.id)?.map(person => person.name).join(' ')))
  const foundCustomers = firms || !terms.length ? customers : customers.filter(customer => matches(customer.id, customer.name, customer.city,
    customer.phone, customer.email, customer.taxNumber))
  const customerIds = new Set(foundCustomers.map(customer => customer.id))
  const foundContacts = firms || !terms.length ? contacts : contacts.filter(contact => {
    const accountId = contact.companyId && accountByCompany.get(contact.companyId)
    return (accountId && customerIds.has(accountId)) ||
      matches(contact.id, contact.name, contact.title, contact.phone, contact.email, contact.company, contact.companyId)
  })
  const metrics = firms ? [
    { label: 'Firma', value: companies.length },
    { label: 'Açık fırsat', value: deals.filter(deal => deal.currentAccountId && linkedAccounts.has(deal.currentAccountId)
      && !['won', 'lost'].includes(deal.stage)).length },
    { label: 'Firmalara bağlı kişi', value: contacts.filter(person => person.companyId && accountByCompany.has(person.companyId)).length },
    { label: 'Şehir', value: new Set(companies.map(company => searchText(company.city)).filter(Boolean)).size },
  ] : [
    { label: 'Müşteri', value: customers.length },
    { label: 'Rehberdeki kişi', value: contacts.length },
    { label: 'Toplam alacak', value: formatCurrency(customers.reduce((sum, row) => sum + Math.max(row.balance, 0), 0)) },
    { label: 'Toplam borç', value: formatCurrency(customers.reduce((sum, row) => sum + Math.max(-row.balance, 0), 0)) },
  ]
  const empty = (label: string) => <p className="py-6 text-center text-sm text-muted-foreground">
    {query ? 'Eşleşen kayıt yok.' : 'Henüz ' + label + ' yok.'}
  </p>
  const edit = (entry: DirectoryEntry) => <Button size="sm" variant="ghost" onClick={() => setEditor(entry)}>
    <Pencil />Düzenle
  </Button>
  return <>
    <PageHeader title={firms ? 'Firmalar' : 'Müşteriler'}>
      {!firms && <Button variant="outline" onClick={() => setEditor({ kind: 'contacts' })}><UserPlus />Yeni kişi</Button>}
      <Button onClick={() => setEditor({ kind: view })}><Plus />{firms ? 'Yeni firma' : 'Yeni müşteri'}</Button>
    </PageHeader>
    {(error || accounts.isError) && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      Bazı kayıtlar yüklenemedi.
      <Button variant="outline" onClick={() => {
        if (error) void refreshCrm()
        if (accounts.isError) void accounts.refetch()
      }}>Tekrar dene</Button>
    </div>}
    {!hydrated || accounts.isPending ? <p role="status">Kayıtlar yükleniyor…</p> : <>
      <MetricGrid items={metrics} />
      <div className="flex items-center gap-2">
        <SearchInput placeholder={firms ? 'Firma, kişi, sektör veya şehir ara' : 'Müşteri, kişi, telefon veya e-posta ara'}
          value={query} onChange={setQuery} className="sm:max-w-md" inputClassName="h-9" />
        {query && <Button variant="ghost" onClick={() => setQuery('')}>Temizle</Button>}
      </div>
      {firms ? (
        <SectionCard title="Firma rehberi" description={foundCompanies.length + ' kayıt'} contentClassName="divide-y">
          {!foundCompanies.length && empty('firma')}
          {foundCompanies.map(company => {
            const account = company.currentAccountId && accountById.get(company.currentAccountId)
            return <article key={company.id} id={company.id} aria-label={company.name} className={rowStyle}>
              <div className="min-w-0 basis-full md:flex-1">
                <h3 className="break-words font-medium">{company.name}</h3>
                <p className={subText}>{detail(company.id, company.sector, company.city)}</p>
                <p className={subText}>{detail(company.phone, company.email, company.website)}</p>
                {account && <Link className="mt-1 block break-words text-xs text-primary hover:underline"
                  href={'/cari-hesaplar/' + account.id}>Cari hesap · {account.name}</Link>}
                <ContactLinks people={byCompany.get(company.id)} />
              </div>
              <span className="text-xs text-muted-foreground">{company.contacts} kişi · {company.openDeals} açık fırsat</span>
              <div className="ml-auto flex flex-wrap gap-1">
                <Button size="sm" variant="outline" onClick={() => setEditor({ kind: 'contacts', companyId: company.id })}>
                  <UserPlus />Kişi ekle
                </Button>
                {edit({ kind: 'companies', item: company })}
              </div>
            </article>
          })}
        </SectionCard>
      ) : <>
        <SectionCard title="Müşteri hesapları" description={foundCustomers.length + ' kayıt'} contentClassName="divide-y">
          {!foundCustomers.length && empty('müşteri')}
          {foundCustomers.map(customer => <article key={customer.id} id={customer.id} aria-label={customer.name} className={rowStyle}>
            <div className="min-w-0 basis-full md:flex-1">
              <h3 className="break-words font-medium">{customer.name}</h3>
              <p className={subText}>{detail(customer.id, customer.city, customer.phone, customer.email)}</p>
              <ContactLinks people={byCustomer.get(customer.id)} />
            </div>
            <Badge variant={customer.balance > 0 ? 'success' : customer.balance < 0 ? 'destructive' : 'secondary'}>
              {customer.balance > 0 ? 'Alacak' : customer.balance < 0 ? 'Borç' : 'Bakiye'} · {formatCurrency(Math.abs(customer.balance))}
            </Badge>
            <div className="ml-auto flex gap-1">
              <Button size="sm" variant="outline" render={<Link href={'/cari-hesaplar/' + customer.id}>Ekstre</Link>} />
              {edit({ kind: 'customers', item: customer })}
            </div>
          </article>)}
        </SectionCard>
        <SectionCard title="Kişi rehberi" description={foundContacts.length + ' kayıt'} contentClassName="divide-y">
          {!foundContacts.length && empty('kişi')}
          {foundContacts.map(person => <article key={person.id} id={person.id} aria-label={person.name} className={rowStyle}>
            <div className="min-w-0 flex-1">
              <h3 className="break-words font-medium">{person.name}</h3>
              {person.companyId && <Link href={'/firmalar#' + person.companyId} className="break-words text-xs text-primary hover:underline">
                {person.company || person.companyId}
              </Link>}
              <p className={subText}>{detail(person.title, person.phone, person.email)}</p>
            </div>
            {edit({ kind: 'contacts', item: person })}
          </article>)}
        </SectionCard>
      </>}
    </>}
    {editor && <DirectoryEditor editor={editor} close={saved => { setEditor(null); if (saved) setQuery('') }} />}
  </>
}
