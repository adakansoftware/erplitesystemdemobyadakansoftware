import { describe, expect, it } from 'vitest'
import { sanitizeValue } from '../../middleware/sanitize'

describe('sanitizeValue', () => {
  it('sanitizes script tags in nested values', () => {
    const result = sanitizeValue({
      note: '<script>alert(1)</script><b>safe</b>',
      items: ['<img src=x onerror=alert(1)>'],
    }) as { note: string; items: string[] }

    expect(result.note).not.toContain('<script>')
    expect(result.items[0]).not.toContain('onerror')
  })
})
