const BASE = '/api'

async function request<T>(path: string, init?: RequestInit, onPages?: (pages: number) => void): Promise<T> {
  const headers = new Headers(init?.headers)
  const hasBody = init?.body !== undefined && init?.body !== null

  if (hasBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error ?? `HTTP ${res.status}`)
  }

  if (res.status === 204) {
    return undefined as T
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.toLocaleLowerCase().includes('application/json')) {
    return undefined as T
  }

  const body = (await res.json()) as { data: T; meta?: { pages?: number } }
  if (body.meta?.pages !== undefined) onPages?.(body.meta.pages)
  return body.data
}

export const api = {
  async getAll<T>(path: string, signal?: AbortSignal) {
    let pages = 1
    const items: T[] = []
    for (let page = 1; page <= pages; page++) {
      const rows = await request<T[]>(path + '?limit=100&page=' + page, { signal }, (count) => {
        if (page === 1) pages = count
      })
      items.push(...rows)
    }
    return items
  },
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}
