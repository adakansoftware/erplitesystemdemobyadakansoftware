'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useAuth, useSessionSync } from '@/hooks/use-auth'
import { getSessionSignal } from '@/lib/api/client'

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const { sessionVersion } = useAuth()
  useSessionSync()
  return <SessionQueries key={sessionVersion}>{children}</SessionQueries>
}

function SessionQueries({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            gcTime: 5 * 60_000,
            retry: 2,
            refetchOnWindowFocus: false,
          },
        },
      }),
  )

  useEffect(() => {
    const signal = getSessionSignal()
    const clear = () => queryClient.clear()
    signal.addEventListener('abort', clear, { once: true })
    return () => signal.removeEventListener('abort', clear)
  }, [queryClient])

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
