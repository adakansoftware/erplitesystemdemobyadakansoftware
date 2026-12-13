import { z } from 'zod'

const price = z.number().nonnegative().max(9999999999999.99).multipleOf(0.01)
export const productImport = z.array(z.object({
  sku: z.string().trim().min(2).max(100),
  name: z.string().trim().min(2).max(255),
  barcode: z.string().trim().max(50),
  unit: z.string().trim().min(1).max(30),
  costPrice: price,
  salePrice: price,
  taxRate: price.max(100),
  reorderPoint: z.number().int().min(0).max(2147483647),
  brand: z.string().trim().max(100),
})).min(1).max(500).superRefine((rows, context) => {
  for (const key of ['sku','barcode'] as const) {
    const seen = new Set<string>()
    rows.forEach((row, index) => {
      if (!row[key]) return
      if (seen.has(row[key])) context.addIssue({ code: 'custom', path: [index,key], message: 'Tekrarlı kayıt' })
      seen.add(row[key])
    })
  }
})
export type ImportRow = z.infer<typeof productImport>[number]
export const columns = ['SKU','Ürün','Barkod','Birim','Maliyet','Satış fiyatı','KDV (%)','Sipariş eşiği','Marka']
