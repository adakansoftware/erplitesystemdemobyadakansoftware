import { Suspense } from 'react'
import Loading from '../loading'
import { StockPageClient } from '@/components/modules/overview-pages'

export default function StockPage() {
  return <Suspense fallback={<Loading />}><StockPageClient /></Suspense>
}
