const BASE = '/api'

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

let sessionController = new AbortController()
let activeTenantId: string | null = null
let expireSession: (() => void) | undefined

export function getSessionSignal() {
  return sessionController.signal
}

export function setApiSession(tenantId: string | null, onExpired?: () => void) {
  const previous = sessionController
  sessionController = new AbortController()
  activeTenantId = tenantId
  expireSession = onExpired
  previous.abort()
}

async function request<T>(path: string, init?: RequestInit, onPages?: (pages: number) => void): Promise<T> {
  const headers = new Headers(init?.headers)
  const hasBody = init?.body !== undefined && init?.body !== null
  const session = getSessionSignal()
  const signal = init?.signal ? AbortSignal.any([session, init.signal]) : session
  const protectedRoute = !path.startsWith('/auth/')

  if (hasBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (protectedRoute && activeTenantId) {
    headers.set('x-tenant-id', activeTenantId)
  }

  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers,
  })

  signal.throwIfAborted()
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    signal.throwIfAborted()
    const passwordRejected = path === '/auth/password' && err.error === 'Current password is incorrect'
    const expired = res.status === 401 && !passwordRejected &&
      (protectedRoute || path === '/auth/me' || path === '/auth/password')
    if (expired || (res.status === 403 && err.error === 'Forbidden tenant scope')) {
      expireSession?.()
    }
    throw new ApiError(res.status, err.error ?? `HTTP ${res.status}`)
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
