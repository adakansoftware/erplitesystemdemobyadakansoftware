import type { Product } from '@/lib/data/products'

export const emptyFilters = { query: '', category: '', stock: '', status: '' }
export const productsPerPage = 25

export function searchText(value: string) {
  return value.trim().toLocaleLowerCase('tr-TR').replaceAll('ı', 'i')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

export function filterProducts(products: Product[], filters: typeof emptyFilters) {
  const terms = searchText(filters.query).split(/\s+/).filter(Boolean)
  return products.filter(product => {
    if (filters.category && filters.category !== (product.category || 'Kategorisiz')) return false
    if (filters.status && filters.status !== product.status) return false
    const stock = product.stock <= 0 ? 'empty' : product.stock <= product.reorderPoint ? 'low' : 'healthy'
    if (filters.stock && filters.stock !== stock) return false
    if (!terms.length) return true
    const text = searchText([product.name, product.sku, product.barcode, product.brand, product.category].join(' '))
    return terms.every(term => text.includes(term))
  })
}
