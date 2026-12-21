'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { useAuth } from '@/hooks/use-auth'

export type AppSettings = {
  companyName: string
  companyAddress: string
  taxOffice: string
  taxNumber: string
  phone: string
  email: string
  website: string
  logoUrl: string
  lowStockAlerts: boolean
  overdueInvoiceAlerts: boolean
  dailySummaryEmail: boolean
}

type AlertPreferences = Pick<AppSettings, 'lowStockAlerts' | 'overdueInvoiceAlerts' | 'dailySummaryEmail'>
type CompanySettings = Partial<Omit<AppSettings, keyof AlertPreferences | 'companyName' | 'companyAddress'>> & {
  name?: string
  address?: string
}

const defaultSettings: AppSettings = {
  companyName: '',
  companyAddress: '',
  taxOffice: '',
  taxNumber: '',
  phone: '',
  email: '',
  website: '',
  logoUrl: '',
  lowStockAlerts: true,
  overdueInvoiceAlerts: true,
  dailySummaryEmail: false,
}

function readPreferences(key: string): Partial<AlertPreferences> {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? '{}')
    const result: Partial<AlertPreferences> = {}
    for (const field of ['lowStockAlerts', 'overdueInvoiceAlerts', 'dailySummaryEmail'] as const) {
      if (typeof saved?.[field] === 'boolean') result[field] = saved[field]
    }
    return result
  } catch {
    return {}
  }
}

export function useAppSettings() {
  const { currentUser, isReady: authReady } = useAuth()
  const queryClient = useQueryClient()
  const queryKey = ['settings', currentUser?.tenantId, currentUser?.id] as const
  const storageKey = currentUser
    ? `erp-lite-app-settings-ui:${currentUser.tenantId}:${currentUser.id}`
    : null
  const query = useQuery({
    queryKey,
    enabled: authReady && Boolean(storageKey),
    queryFn: async ({ signal }): Promise<AppSettings> => {
      if (!storageKey) return defaultSettings
      const remote = await api.get<CompanySettings | null>('/settings', signal)
      return {
        ...defaultSettings,
        ...readPreferences(storageKey),
        companyName: remote?.name ?? '',
        companyAddress: remote?.address ?? '',
        taxOffice: remote?.taxOffice ?? '',
        taxNumber: remote?.taxNumber ?? '',
        phone: remote?.phone ?? '',
        email: remote?.email ?? '',
        website: remote?.website ?? '',
        logoUrl: remote?.logoUrl ?? '',
      }
    },
  })

  const updateSettings = async (nextSettings: AppSettings) => {
    if (!storageKey || !authReady) throw new Error('Oturum bulunamadı.')
    await api.put('/settings', {
      name: nextSettings.companyName,
      address: nextSettings.companyAddress,
      taxOffice: nextSettings.taxOffice,
      taxNumber: nextSettings.taxNumber,
      phone: nextSettings.phone,
      email: nextSettings.email,
      website: nextSettings.website,
      logoUrl: nextSettings.logoUrl,
      currency: 'TRY',
    })
    queryClient.setQueryData(queryKey, nextSettings)
    const preferences: AlertPreferences = {
      lowStockAlerts: nextSettings.lowStockAlerts,
      overdueInvoiceAlerts: nextSettings.overdueInvoiceAlerts,
      dailySummaryEmail: nextSettings.dailySummaryEmail,
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(preferences))
    } catch {
      // Company settings were already saved on the server.
    }
  }

  return {
    settings: query.data ?? defaultSettings,
    isReady: query.isSuccess && authReady,
    updateSettings,
  }
}
