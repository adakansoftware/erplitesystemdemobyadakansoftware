import type { BadgeVariant } from '@/lib/ui-meta'

export type Warehouse = {
  id: string
  name: string
  location: string
  manager: string
  capacity: number
  quantities: Array<{ unit: string; quantity: number }>
  itemCount: number
  status: 'active' | 'passive'
}

export const warehouses: Warehouse[] = [
  {
    id: 'WH-01',
    name: 'Merkez Depo',
    location: 'Ikitelli OSB, Istanbul',
    manager: 'Ahmet Yilmaz',
    capacity: 5000,
    quantities: [],
    itemCount: 0,
    status: 'active',
  },
  {
    id: 'WH-02',
    name: 'Anadolu Yakasi Depo',
    location: 'Tuzla, Istanbul',
    manager: 'Selin Kaya',
    capacity: 3000,
    quantities: [],
    itemCount: 0,
    status: 'active',
  },
  {
    id: 'WH-03',
    name: 'Magaza Stok',
    location: 'Bayrampasa, Istanbul',
    manager: 'Burak Demir',
    capacity: 1200,
    quantities: [],
    itemCount: 0,
    status: 'active',
  },
  {
    id: 'WH-04',
    name: 'Ankara Sube Depo',
    location: 'Ostim, Ankara',
    manager: 'Elif Sahin',
    capacity: 2000,
    quantities: [],
    itemCount: 0,
    status: 'passive',
  },
]

export type MovementType = 'in' | 'out' | 'transfer' | 'adjustment'

export const movementMeta: Record<
  MovementType,
  { label: string; variant: BadgeVariant }
> = {
  in: { label: 'Giris', variant: 'success' },
  out: { label: 'Cikis', variant: 'destructive' },
  transfer: { label: 'Transfer', variant: 'info' },
  adjustment: { label: 'Duzeltme', variant: 'warning' },
}

export type StockMovement = {
  id: string
  productId: string
  warehouseId: string
  date: string
  qty: number
  unit?: string
  note: string
  relatedDoc?: string
  product: string
  sku: string
  type: MovementType
  warehouse: string
  user: string
}

export function warehouseUsage(movements: Pick<StockMovement, 'warehouseId' | 'productId' | 'type' | 'qty' | 'unit'>[]) {
  const units = new Map<string, string>()
  const balances = new Map<string, Map<string, number>>()
  for (const { warehouseId, productId, type, qty, unit } of movements) {
    if (!warehouseId || !productId) continue
    if (unit) units.set(productId, unit.trim())
    const products = balances.get(warehouseId) ?? new Map<string, number>()
    // Transfer legs and adjustments are already signed. Keep thousandths until the final sum.
    const change = Math.round(qty * 1000) * (type === 'out' ? -1 : 1)
    products.set(productId, (products.get(productId) ?? 0) + change)
    balances.set(warehouseId, products)
  }
  const usage = new Map<string, Pick<Warehouse, 'quantities' | 'itemCount'>>()
  for (const [id, products] of balances) {
    const groups = new Map<string, { unit: string; quantity: number }>()
    let itemCount = 0
    for (const [productId, balance] of products) {
      if (balance <= 0) continue
      const unit = units.get(productId) ?? ''
      const key = unit.toLocaleLowerCase('tr-TR')
      const group = groups.get(key) ?? { unit, quantity: 0 }
      group.quantity += balance
      groups.set(key, group)
      itemCount++
    }
    const quantities = Array.from(groups.values(), ({ unit, quantity }) => ({ unit, quantity: quantity / 1000 }))
      .sort((a, b) => a.unit.localeCompare(b.unit, 'tr-TR'))
    usage.set(id, { quantities, itemCount })
  }
  return usage
}

export const stockMovements: StockMovement[] = [
  {
    id: 'MOV-2048',
    productId: 'PRD-1002',
    warehouseId: 'WH-01',
    date: '2024-04-18',
    qty: 20,
    note: 'Tedarik alim girisi',
    relatedDoc: 'ALIS-2024-0091',
    product: 'Makita HR2470 Kirici Delici',
    sku: 'MKT-HR2470',
    type: 'in',
    warehouse: 'Merkez Depo',
    user: 'Ahmet Yilmaz',
  },
  {
    id: 'MOV-2047',
    productId: 'PRD-1001',
    warehouseId: 'WH-03',
    date: '2024-04-18',
    qty: 4,
    note: 'Fatura sevkiyati',
    relatedDoc: 'FT-2024-0148',
    product: 'Bosch GSR 12V-15 Akulu Vidalama',
    sku: 'BSH-GSR-12V',
    type: 'out',
    warehouse: 'Magaza Stok',
    user: 'Burak Demir',
  },
  {
    id: 'MOV-2046',
    productId: 'PRD-1003',
    warehouseId: 'WH-01',
    date: '2024-04-17',
    qty: 30,
    note: 'Subeler arasi transfer',
    relatedDoc: 'TRF-2024-0033',
    product: 'Stanley FatMax Serit Metre 8m',
    sku: 'STN-FM-8M',
    type: 'transfer',
    warehouse: 'Merkez Depo -> Anadolu Yakasi',
    user: 'Selin Kaya',
  },
  {
    id: 'MOV-2045',
    productId: 'PRD-1005',
    warehouseId: 'WH-01',
    date: '2024-04-17',
    qty: 12,
    note: 'Fatura sevkiyati',
    relatedDoc: 'FT-2024-0147',
    product: 'Marshall Maxi Plus Ic Cephe Boyasi 15L',
    sku: 'MRS-MX-15L',
    type: 'out',
    warehouse: 'Merkez Depo',
    user: 'Ahmet Yilmaz',
  },
  {
    id: 'MOV-2044',
    productId: 'PRD-1006',
    warehouseId: 'WH-01',
    date: '2024-04-16',
    qty: 6,
    note: 'Fatura sevkiyati',
    relatedDoc: 'FT-2024-0145',
    product: 'DeWalt DCD709 Akulu Darbeli Matkap',
    sku: 'DWT-DCD709',
    type: 'out',
    warehouse: 'Merkez Depo',
    user: 'Burak Demir',
  },
  {
    id: 'MOV-2043',
    productId: 'PRD-1007',
    warehouseId: 'WH-01',
    date: '2024-04-16',
    qty: 150,
    note: 'Tedarik alim girisi',
    relatedDoc: 'ALIS-2024-0090',
    product: 'Ozkan Galvaniz Vida Seti 500 Parca',
    sku: 'OZK-VS-500',
    type: 'in',
    warehouse: 'Merkez Depo',
    user: 'Ahmet Yilmaz',
  },
  {
    id: 'MOV-2042',
    productId: 'PRD-1005',
    warehouseId: 'WH-01',
    date: '2024-04-15',
    qty: -2,
    note: 'Sayim duzeltmesi',
    relatedDoc: 'SAYIM-2024-04',
    product: 'Marshall Maxi Plus Ic Cephe Boyasi 15L',
    sku: 'MRS-MX-15L',
    type: 'adjustment',
    warehouse: 'Merkez Depo',
    user: 'Selin Kaya',
  },
  {
    id: 'MOV-2041',
    productId: 'PRD-1004',
    warehouseId: 'WH-03',
    date: '2024-04-15',
    qty: 2,
    note: 'Fatura sevkiyati',
    relatedDoc: 'FT-2024-0142',
    product: 'Karcher K5 Premium Yuksek Basincli Yikama',
    sku: 'KRC-K5-PRM',
    type: 'out',
    warehouse: 'Magaza Stok',
    user: 'Burak Demir',
  },
]
