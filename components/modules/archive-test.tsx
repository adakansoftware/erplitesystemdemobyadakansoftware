'use client'

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { api } from '@/lib/api/client'
import { formatCurrency, formatDate } from '@/lib/ui-meta'
import type { InvoiceLine } from '@/lib/data/invoices'

type Preview = {
  customer: string
  date: string
  lines: InvoiceLine[]
  subtotal: number
  tax: number
  total: number
  blocked: boolean
  revision: string
  receipt: { status: 'accepted' | 'cancelled'; reference: string; timestamp: string } | null
}

export function ArchiveTest({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const { isManager, currentUser } = useAuth()
  const path = '/invoices/' + encodeURIComponent(id) + '/e-arsiv/test'
  const preview = useQuery({
    queryKey: ['archive-test', currentUser?.tenantId, id],
    queryFn: () => api.get<Preview>(path),
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
  })
  const command = useMutation({
    mutationFn: (body: { action: 'send' | 'cancel'; revision: string }) => api.post<Preview>(path, body),
    retry: false,
    onSuccess: async () => { await preview.refetch() },
  })
  const data = preview.data
  const active = data?.receipt?.status === 'accepted'
  const error = preview.error ?? command.error
  return (
    <>
      <Button variant="outline" onClick={() => { command.reset(); setOpen(true) }}>e-Arşiv · Test</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg sm:p-7">
          <DialogHeader>
            <DialogTitle>e-Arşiv testi · {id}</DialogTitle>
            <DialogDescription>
              Test ortamı · Resmî belge oluşmaz. GİB’e veya müşteriye gönderilmez.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <div role="alert" className="space-y-3 text-sm">
              <p>{error.message}</p>
              <Button variant="outline" onClick={() => { command.reset(); void preview.refetch() }}>Yenile</Button>
            </div>
          ) : preview.isFetching || !data ? <p role="status">Fatura yükleniyor…</p> : (
            <>
              <div className="flex justify-between gap-3 text-sm">
                <strong className="break-words">{data.customer}</strong>
                <span>{formatDate(data.date)}</span>
              </div>
              <ul className="divide-y border-y text-sm tabular-nums">
                {data.lines.map((line, index) => (
                  <li key={index} className="flex items-center justify-between gap-3 py-3">
                    <div>{line.product}
                      <p className="text-xs text-muted-foreground">{line.quantity} × {formatCurrency(line.unitPrice)} · KDV %{line.taxRate}</p>
                    </div>
                    <span>{formatCurrency(line.quantity * line.unitPrice)}</span>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 text-sm tabular-nums">
                <p className="flex justify-between">Ara toplam <span>{formatCurrency(data.subtotal)}</span></p>
                <p className="flex justify-between">KDV <span>{formatCurrency(data.tax)}</span></p>
                <p className="mt-3 flex justify-between rounded-lg bg-accent p-3 font-semibold text-accent-foreground">Toplam <span>{formatCurrency(data.total)}</span></p>
              </div>
              {data.receipt && (
                <div role="status" className="rounded-lg bg-muted p-3 text-sm">
                  <strong>{active ? 'Test gönderimi kabul edildi' : 'Test gönderimi iptal edildi'}</strong>
                  <p className="break-all text-xs">{data.receipt.reference}</p>
                  <p className="text-xs">{new Date(data.receipt.timestamp).toLocaleString('tr-TR')}</p>
                </div>
              )}
              {data.blocked && <p className="text-sm">Fatura iptal edildi. Yeni test gönderimi yapılamaz.</p>}
              {!isManager ? <p className="text-sm">Test gönderimi için yönetici yetkisi gerekir.</p> : (
                <DialogFooter>
                  {(active || !data.blocked) && (
                    <Button disabled={command.isPending} variant={active ? 'outline' : 'default'}
                      onClick={() => command.mutate({ action: active ? 'cancel' : 'send', revision: data.revision })}>
                      {command.isPending ? 'İşleniyor…' : active ? 'Test gönderimini iptal et' : 'Test gönderimi yap'}
                    </Button>
                  )}
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
