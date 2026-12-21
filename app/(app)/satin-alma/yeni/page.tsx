import { NewPurchasePageClient } from '@/components/modules/purchase-pages'
import { ManagerCreatePage } from '@/components/modules/manager-create-page'

export default function NewPurchasePage() {
  return (
    <ManagerCreatePage listHref="/satin-alma">
      <NewPurchasePageClient />
    </ManagerCreatePage>
  )
}
