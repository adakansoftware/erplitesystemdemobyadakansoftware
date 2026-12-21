import { NewProductPageClient } from '@/components/modules/product-pages'
import { ManagerCreatePage } from '@/components/modules/manager-create-page'

export default function NewProductPage() {
  return (
    <ManagerCreatePage listHref="/urunler">
      <NewProductPageClient />
    </ManagerCreatePage>
  )
}
