import { describe, expect, it } from 'vitest'
import { parseFinanceAmount } from '../../../components/modules/finance-amount'
import { emptyFilters, filterProducts } from '../../../components/modules/product-filter'
import { products } from '../../../lib/data/products'

describe('finance amount input', () => {
  it.each([
    [' 1.250,50 ', 1250.5], ['12.345.678,90', 12345678.9], ['1.000', 1000],
    ['0,01', 0.01], ['1.25', 1.25], ['15', 15],
  ] as const)('parses %s without rounding', (input, amount) => {
    expect(parseFinanceAmount(input)).toBe(amount)
  })

  it.each(['', '0,00', '-1', '1e3', '12,345', '1.2,50', '1.000,001', '10.000.000.000.000'])(
    'rejects malformed, nonpositive or excessive amounts (%s)',
    input => expect(parseFinanceAmount(input)).toBeNaN(),
  )
})

describe('product catalog filters', () => {
  const item = {
    ...products[0], name: 'Çelik AĞIZLIK', brand: 'İzmir', category: 'Ölçüm',
    sku: 'TZ-40', barcode: '0001234', stock: 3, reorderPoint: 3, status: 'active' as const,
  }
  const empty = { ...item, id: 'empty', stock: 0, category: '' }
  const healthy = { ...item, id: 'healthy', stock: 3.01 }
  const inactive = { ...item, id: 'inactive', status: 'passive' as const }
  const rows = [item, empty, healthy, inactive]

  it('matches all words across fields independent of Turkish case, accents and order', () => {
    const query = '  IZMiR   00012 agizlik  tz-40 CELİK  olcum '
    expect(filterProducts([item, empty], { ...emptyFilters, query })).toEqual([item])
    expect(filterProducts(rows, { ...emptyFilters, query: 'Çelik eksik' })).toEqual([])
  })

  it('combines category, status and stock including exact reorder thresholds', () => {
    expect(filterProducts(rows, { ...emptyFilters, category: 'Kategorisiz', stock: 'empty' })).toEqual([empty])
    expect(filterProducts(rows, { ...emptyFilters, category: 'Ölçüm', status: 'active', stock: 'low' })).toEqual([item])
    expect(filterProducts(rows, { ...emptyFilters, stock: 'healthy' })).toEqual([healthy])
    expect(filterProducts(rows, emptyFilters)).toEqual(rows)
  })
})
