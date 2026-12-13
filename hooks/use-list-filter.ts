'use client'

import { useSearchParams } from 'next/navigation'

export function useListFilter(key: string, options: string[], fallback = '') {
  const params = useSearchParams()
  const requested = params.get(key) ?? ''
  const value = options.includes(requested) ? requested : fallback
  function select(next: string) {
    const url = new URL(window.location.href)
    if (next === fallback) url.searchParams.delete(key)
    else url.searchParams.set(key, next)
    window.history.replaceState(null, '', url)
  }
  return [value, select] as const
}
