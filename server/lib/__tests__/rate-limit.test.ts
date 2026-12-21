import { Hono } from 'hono'
import { expect, it, vi } from 'vitest'

it('preserves session checks and logout when the data limit is reached', async () => {
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  try {
    const { rateLimitMiddleware } = await import('../../middleware/rate-limit')
    const app = new Hono()
    app.use('*', rateLimitMiddleware)
    app.get('/api/products', c => c.text('ok'))
    app.get('/api/auth/me', c => c.text('Expired', 401))
    app.post('/api/auth/logout', c => c.text('ok'))
    for (let i = 0; i < 60; i++) {
      expect((await app.request('/api/products')).status).toBe(200)
    }
    expect((await app.request('/api/products')).status).toBe(429)
    expect((await app.request('/api/auth/me')).status).toBe(401)
    expect((await app.request('/api/auth/logout', { method: 'POST' })).status).toBe(200)
  } finally {
    vi.unstubAllEnvs()
  }
})
