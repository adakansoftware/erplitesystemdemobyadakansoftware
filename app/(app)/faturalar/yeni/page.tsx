import { NewInvoicePageClient } from '@/components/modules/invoice-pages'
import { ManagerCreatePage } from '@/components/modules/manager-create-page'

export default function NewInvoicePage() {
  return (
    <ManagerCreatePage listHref="/faturalar">
      <NewInvoicePageClient />
    </ManagerCreatePage>
  )
}
