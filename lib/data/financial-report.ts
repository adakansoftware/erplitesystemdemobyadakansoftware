import type { Invoice } from './invoices'
import type { Product } from './products'
import type { Transaction } from './finance'

export function operatingReport(invoices: Invoice[], products: Product[], movements: Transaction[], categories: string[]) {
  const byId = new Map(products.map(product => [product.id, product]))
  const byName = new Map<string, Product | null>()
  for (const product of products) byName.set(product.name, byName.has(product.name) ? null : product)
  let sales = 0
  let cost = 0
  let missingSales = 0
  let missingLines = 0
  for (const invoice of invoices) {
    if (invoice.status === 'cancelled' || invoice.status === 'draft') continue
    for (const line of invoice.lines) {
      const product = line.productId ? byId.get(line.productId) : byName.get(line.product)
      const amount = Math.round(line.quantity * line.unitPrice * 100)
      sales += amount
      if (!product || product.costPrice <= 0) {
        missingSales += amount
        missingLines++
        continue
      }
      cost += Math.round(product.costPrice * line.quantity * 100)
    }
  }
  let income = 0
  let expense = 0
  let operating = 0
  for (const row of movements) {
    const amount = Math.round(row.amount * 100)
    if (row.type === 'income') income += amount
    else {
      expense += amount
      if (categories.includes(row.category || 'Kategorisiz')) operating += amount
    }
  }
  const gross = sales - missingSales - cost
  return {
    sales: sales / 100, cost: cost / 100, missingSales: missingSales / 100, missingLines,
    gross: gross / 100, operating: operating / 100, result: (gross - operating) / 100,
    income: income / 100, expense: expense / 100, netCash: (income - expense) / 100,
  }
}
