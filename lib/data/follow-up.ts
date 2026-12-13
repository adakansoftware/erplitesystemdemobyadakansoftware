import type { Invoice } from './invoices'
import type { Product } from './products'

export function istanbulDate(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' })
}

export function dueWindow(today: string) {
  const end = new Date(today + 'T00:00:00Z')
  end.setUTCDate(end.getUTCDate() + 7)
  const until = end.toISOString().slice(0, 10)
  return (item: Pick<Invoice, 'status' | 'dueDate'>) => item.status === 'sent' && item.dueDate >= today && item.dueDate < until
}

export function needsStock(item: Pick<Product, 'status' | 'stock' | 'reorderPoint'>) {
  return item.status === 'active' && item.stock <= item.reorderPoint
}
