import { describe, expect, it } from 'vitest'
import { warehouseUsage } from '../../../lib/data/inventory'

describe('warehouse usage', () => {
  it('counts distinct products with a positive balance after transfers and adjustments', () => {
    const stock = warehouseUsage([
      { warehouseId: 'W1', productId: 'P1', unit: 'kg', type: 'in', qty: 3.7 },
      { warehouseId: 'W1', productId: 'P1', unit: 'kg', type: 'transfer', qty: -1.35 },
      { warehouseId: 'W2', productId: 'P1', unit: 'kg', type: 'transfer', qty: 1.35 },
      { warehouseId: 'W1', productId: 'P1', unit: 'kg', type: 'adjustment', qty: -0.005 },
      { warehouseId: 'W1', productId: 'P2', unit: 'kg', type: 'in', qty: 1.01 },
      { warehouseId: 'W1', productId: 'P2', unit: 'kg', type: 'out', qty: 0.01 },
      { warehouseId: '', productId: 'P2', unit: 'kg', type: 'in', qty: 8 },
    ])
    expect(stock.get('W1')).toEqual({ quantities: [{ unit: 'kg', quantity: 3.345 }], itemCount: 2 })
    expect(stock.get('W2')).toEqual({ quantities: [{ unit: 'kg', quantity: 1.35 }], itemCount: 1 })
    expect(stock.has('')).toBe(false)
  })

  it('keeps weight, pieces and packages separate within a warehouse', () => {
    const stock = warehouseUsage([
      { warehouseId: 'W', productId: 'A', type: 'in', qty: 2.5, unit: 'kg' },
      { warehouseId: 'W', productId: 'B', type: 'in', qty: 1, unit: 'Adet' },
      { warehouseId: 'W', productId: 'C', type: 'in', qty: 2, unit: 'Kutu' },
      { warehouseId: 'W', productId: 'D', type: 'in', qty: 4, unit: 'adet ' },
    ])
    expect(stock.get('W')).toEqual({ itemCount: 4, quantities: [
      { unit: 'Adet', quantity: 5 }, { unit: 'kg', quantity: 2.5 }, { unit: 'Kutu', quantity: 2 },
    ] })
  })

  it('does not count rounding noise as a stocked product', () => {
    const stock = warehouseUsage([
      { warehouseId: 'W', productId: 'P', type: 'in', qty: 0.1 },
      { warehouseId: 'W', productId: 'P', type: 'in', qty: 0.2 },
      { warehouseId: 'W', productId: 'P', type: 'out', qty: 0.3 },
    ])
    expect(stock.get('W')).toEqual({ quantities: [], itemCount: 0 })
  })
})
