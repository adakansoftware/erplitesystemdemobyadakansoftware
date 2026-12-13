import { describe, expect, it } from 'vitest'
import { dueWindow, istanbulDate, needsStock } from '../../../lib/data/follow-up'

describe('dashboard follow-up', () => {
  it('uses the Istanbul business date across midnight', () => {
    expect(istanbulDate(new Date('2026-12-31T20:59:59Z'))).toBe('2026-12-31')
    expect(istanbulDate(new Date('2026-12-31T21:00:00Z'))).toBe('2027-01-01')
  })

  it('includes today and six following days across a year boundary', () => {
    const due = dueWindow('2026-12-29')
    expect(due({ status: 'sent', dueDate: '2026-12-28' })).toBe(false)
    expect(due({ status: 'sent', dueDate: '2026-12-29' })).toBe(true)
    expect(due({ status: 'sent', dueDate: '2027-01-04' })).toBe(true)
    expect(due({ status: 'sent', dueDate: '2027-01-05' })).toBe(false)
    expect(due({ status: 'paid', dueDate: '2026-12-29' })).toBe(false)
    expect(due({ status: 'draft', dueDate: '2026-12-29' })).toBe(false)
  })

  it('includes only active items at or below the threshold', () => {
    expect(needsStock({ status: 'active', stock: 5, reorderPoint: 5 })).toBe(true)
    expect(needsStock({ status: 'active', stock: 6, reorderPoint: 5 })).toBe(false)
    expect(needsStock({ status: 'archived', stock: 0, reorderPoint: 5 })).toBe(false)
  })
})
