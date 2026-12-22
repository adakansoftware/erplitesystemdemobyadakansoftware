const BASE = '/api'

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

type SessionUser = { id: string; tenantId: string; role: string }

let sessionController = new AbortController()
let activeUser: SessionUser | null = null
let pendingRenewal: Promise<SessionUser> | null = null
let expireSession: (() => void) | undefined

export function getSessionSignal() {
  return sessionController.signal
}

export function setApiSession(user: SessionUser | null, onExpired?: () => void) {
  const previous = sessionController
  sessionController = new AbortController()
  activeUser = user
  pendingRenewal = null
  expireSession = onExpired
  previous.abort()
}

function withSessionLock<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  return globalThis.navigator?.locks
    ? navigator.locks.request('erp-lite-session', { signal }, run)
    : run()
}

function requireForeground(signal: AbortSignal) {
  signal.throwIfAborted()
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') {
    throw new ApiError(409, 'Sekmeyi açıp işlemi tekrar deneyin.')
  }
}

async function renewSession(expected: SessionUser, session: AbortSignal): Promise<SessionUser> {
  const signal = AbortSignal.any([session, AbortSignal.timeout(10_000)])
  const options = { signal, credentials: 'include', cache: 'no-store', redirect: 'error' } as const
  const check = () => fetch(BASE + '/auth/me', options)
  const temporaryFailure = (status: number) => new ApiError(status, 'Oturum doğrulanamadı. Biraz sonra tekrar deneyin.')

  requireForeground(signal)
  // Another tab may already have rotated the shared HttpOnly cookies.
  let response = await check()
  if (response.status === 401) {
    requireForeground(signal)
    const refresh = await fetch(BASE + '/auth/refresh', { ...options, method: 'POST' })
    if (!refresh.ok && refresh.status !== 401) throw temporaryFailure(refresh.status)
    // A concurrent rotation can invalidate this request's refresh cookie.
    // Trust only the resulting authenticated identity, never a refresh response body.
    response = await check()
  }
  if (!response.ok && response.status !== 401) throw temporaryFailure(response.status)
  const user = response.ok ? (await response.json())?.data : null
  session.throwIfAborted()
  if (!user || user.id !== expected.id || user.tenantId !== expected.tenantId || user.role !== expected.role) {
    expireSession?.()
    throw new ApiError(401, 'Oturumunuz sona erdi. Tekrar giriş yapın.')
  }
  return user
}

async function request<T>(path: string, init?: RequestInit, onPages?: (pages: number) => void, retried = false): Promise<T> {
  const headers = new Headers(init?.headers)
  const hasBody = init?.body !== undefined && init?.body !== null
  const session = getSessionSignal()
  const user = activeUser
  const signal = init?.signal ? AbortSignal.any([session, init.signal]) : session
  const protectedRoute = !path.startsWith('/auth/') || path.startsWith('/auth/mfa')

  if (hasBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (protectedRoute && user) {
    headers.set('x-tenant-id', user.tenantId)
  }

  const send = () => fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers,
  })
  const changesCookies = ['/auth/login', '/auth/login/verify', '/auth/logout', '/auth/refresh', '/auth/password'].includes(path)
  const res = changesCookies && !retried ? await withSessionLock(signal, send) : await send()

  signal.throwIfAborted()
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    signal.throwIfAborted()
    const passwordRejected = path === '/auth/password' && err.error === 'Current password is incorrect'
    const expired = res.status === 401 && !passwordRejected &&
      (protectedRoute || path === '/auth/me' || path === '/auth/password')
    if (expired && user && !retried && (err.error === 'Unauthorized' || err.error === 'Invalid session')) {
      requireForeground(signal)
      const write = init?.method && init.method !== 'GET'
      if (write && globalThis.navigator?.locks) {
        // Keep account switches out between verification and the single write retry.
        return withSessionLock(signal, async () => {
          await renewSession(user, signal)
          requireForeground(signal)
          return request<T>(path, init, onPages, true)
        })
      }
      pendingRenewal ??= withSessionLock(session, () => renewSession(user, session))
        .finally(() => { if (!session.aborted) pendingRenewal = null })
      const verified = await pendingRenewal
      requireForeground(signal)
      if (path === '/auth/me') return verified as T
      if (write) throw new ApiError(409, 'Oturum yenilendi. Bilgileri kontrol edip işlemi tekrar deneyin.')
      return request<T>(path, init, onPages, true)
    }
    if (expired || (res.status === 403 && err.error === 'Forbidden tenant scope')) {
      expireSession?.()
    }
    const message = typeof err.error === 'string' ? err.error : ''
    const labels: Record<string, string> = {
      'Invalid email or password': 'E-posta veya şifre yanlış.',
      'Invalid tenant or credentials': 'İşletme kodunu ve giriş bilgilerini kontrol edin.',
      'Current password is incorrect': 'Mevcut şifre yanlış.',
      'Too many login attempts': 'Çok sayıda giriş denemesi yapıldı. 15 dakika sonra tekrar deneyin.',
      'Too many requests': 'İstek sınırına ulaşıldı. Bir dakika sonra tekrar deneyin.',
      'Invalid session': 'Oturumunuz sona erdi. Tekrar giriş yapın.',
      'Forbidden': 'Bu işlem için yetkiniz yok.',
      'Current account not found': 'Cari hesap bulunamadı veya kapatıldı.',
      'Product not found': 'Ürün bulunamadı veya aktif değil.',
      'Insufficient stock': 'Seçilen depoda yeterli stok yok.',
      'Finance account not found': 'Kasa veya banka hesabı bulunamadı.',
      'Validation failed': 'Alanları ve sayı biçimlerini kontrol edin.',
      'Internal server error': 'İşlem tamamlanamadı. Kaydı kontrol edip tekrar deneyin.',
    }
    throw new ApiError(res.status, labels[message] ?? (message || `İstek başarısız (HTTP ${res.status}).`))
  }

  if (res.status === 204) {
    return undefined as T
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.toLocaleLowerCase().includes('application/json')) {
    return undefined as T
  }

  const body = (await res.json()) as { data: T; meta?: { pages?: number } }
  signal.throwIfAborted()
  if (path === '/auth/password' && init?.method === 'PATCH') expireSession?.()
  if (body.meta?.pages !== undefined) onPages?.(body.meta.pages)
  return body.data
}

export const api = {
  async getAll<T>(path: string, signal?: AbortSignal) {
    const session = getSessionSignal()
    let pages = 1
    const items: T[] = []
    for (let page = 1; page <= pages; page++) {
      const rows = await request<T[]>(path + '?limit=100&page=' + page, { signal }, (count) => {
        if (page === 1) pages = count
      })
      session.throwIfAborted()
      items.push(...rows)
    }
    return items
  },
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body: unknown, signal?: AbortSignal) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body), signal }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}
