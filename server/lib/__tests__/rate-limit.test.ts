import { Hono } from 'hono'
import { expect, it, vi } from 'vitest'

it('counts password and second factor attempts separately', async () => {
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  try {
    const { authRateLimit } = await import('../../middleware/rate-limit')
    const app = new Hono()
    app.use('*', authRateLimit)
    app.post('*', c => c.text('ok'))
    for (const path of ['/api/auth/login', '/api/auth/login/verify']) {
      for (let i = 0; i < 5; i++) expect((await app.request(path, {method:'POST'})).status).toBe(200)
      expect((await app.request(path, {method:'POST'})).status).toBe(429)
    }
  } finally {
    vi.unstubAllEnvs()
  }
})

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
