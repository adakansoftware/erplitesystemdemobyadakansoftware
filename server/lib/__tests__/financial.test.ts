import { describe, expect, it } from 'vitest'
import { operatingReport } from '../../../lib/data/financial-report'
import { products } from '../../../lib/data/products'
import { invoices } from '../../../lib/data/invoices'
import { transactions } from '../../../lib/data/finance'
import { productImport } from '../../../lib/product-import'

describe('operating and cash reports', () => {
  const product = { ...products[0], costPrice: 35 }
  const line = { productId: product.id, product: 'Old name', quantity: 3, unitPrice: 50, taxRate: 20 }
  const sale = { ...invoices[0], status: 'sent' as const, lines: [line] }
  it('separates accrual, operating costs and cash movement', () => {
    const report = operatingReport([sale,{...sale,status:'cancelled'},{...sale,status:'draft'}],[product],[
      {...transactions[0],type:'income',amount:40},
      {...transactions[0],type:'expense',category:'Tedarik',amount:105},
      {...transactions[0],type:'expense',category:'Kira',amount:70},
    ],['Kira'])
    expect(report).toMatchObject({ sales:150, gross:45, operating:70, result:-25, netCash:-135 })
  })
  it('excludes missing costs instead of overstating profit', () => {
    expect(operatingReport([sale],[],[],[])).toMatchObject({sales:150,missingSales:150,missingLines:1,result:0})
  })
})

describe('catalog import', () => {
  const item = {sku:'AA',name:'Test',barcode:'001',unit:'Adet',brand:'',costPrice:2.3,salePrice:3.4,taxRate:20,reorderPoint:0}
  it('rejects duplicates and invalid prices', () => {
    expect(productImport.safeParse([item,{...item,sku:'BB'}]).success).toBe(false)
    expect(productImport.safeParse([item,{...item,barcode:''}]).success).toBe(false)
    expect(productImport.safeParse([{...item,costPrice:-1}]).success).toBe(false)
    expect(productImport.safeParse([{...item,salePrice:1.555}]).success).toBe(false)
  })
})
