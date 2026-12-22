'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { CrmEditor, type Editor } from '@/components/modules/crm-editor'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/shared/page-header'
import { SectionCard } from '@/components/shared/module-primitives'
import { Badge } from '@/components/ui/badge'
import { dealStageMeta } from '@/lib/data/crm'
import { useErpCollections } from '@/hooks/use-erp-store'
import { formatCurrency } from '@/lib/ui-meta'

const stages: Array<keyof typeof dealStageMeta> = [
  'lead',
  'proposal',
  'negotiation',
  'won',
  'lost',
]

export default function PipelinePage() {
  const { deals, hydrated, error, refreshCrm } = useErpCollections()
  const [editor, setEditor] = useState<Editor | null>(null)

  return (
    <>
      <PageHeader title="Satış hunisi" description="Aşamayı değiştirmek için fırsatı seçin."
        actions={<Button onClick={() => setEditor({ kind: 'deals' })}><Plus />Yeni fırsat</Button>} />
      {error && <p role="alert">Bazı kayıtlar yüklenemedi. <Button variant="outline" onClick={() => void refreshCrm()}>Tekrar dene</Button></p>}
      {!hydrated ? <p role="status">Fırsatlar yükleniyor…</p> : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {stages.map((stage) => {
          const meta = dealStageMeta[stage]
          const items = deals.filter((deal) => deal.stage === stage)
          return (
            <SectionCard
              key={stage}
              title={meta.label}
              description={`${items.length} fırsat · ${formatCurrency(items.reduce((sum, item) => sum + item.value, 0))}`}
              contentClassName="space-y-3"
            >
              {items.map((deal) => (
                <button key={deal.id} type="button" onClick={() => setEditor({ kind: 'deals', item: deal })}
                  className="block w-full break-words rounded-lg border p-3 text-left hover:bg-muted focus-visible:outline-ring">
                  <span className="block text-sm font-medium">{deal.title}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {deal.customer}
                  </span>
                  <span className="mt-3 flex flex-wrap items-center justify-between gap-1">
                    <span className="text-sm font-medium">
                      {formatCurrency(deal.value)}
                    </span>
                    <Badge variant={meta.variant}>{deal.owner}</Badge>
                  </span>
                </button>
              ))}
            </SectionCard>
          )
        })}
      </div>}
      {editor && <CrmEditor editor={editor} close={() => setEditor(null)} />}
    </>
  )
}
