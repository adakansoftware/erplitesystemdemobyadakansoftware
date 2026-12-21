'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { PageHeader } from '@/components/shared/page-header'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'

export function ManagerCreatePage({
  listHref,
  children,
}: {
  listHref: string
  children: ReactNode
}) {
  const { isReady, isManager } = useAuth()
  if (!isReady) return null
  if (isManager) return children

  return (
    <PageHeader title="Bu işlem için yönetici yetkisi gerekiyor.">
      <Button variant="outline" render={<Link href={listHref}>Listeye dön</Link>} />
    </PageHeader>
  )
}
