import { Suspense } from 'react'
import Loading from '../loading'
import { InvoicesPageClient } from '@/components/modules/invoice-pages'

export default function InvoicesPage() {
  return <Suspense fallback={<Loading />}><InvoicesPageClient /></Suspense>
}
