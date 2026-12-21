import { afterEach, expect, it, vi } from 'vitest'

const redis = vi.hoisted(() => ({ del: vi.fn(), scan: vi.fn() }))
vi.mock('ioredis', () => ({ default: class { del = redis.del; scan = redis.scan } }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('clears the exact company key and every page of scoped variants', async () => {
  vi.stubEnv('REDIS_URL', 'redis://test.invalid')
  redis.scan.mockResolvedValueOnce(['13', []]).mockResolvedValueOnce(['0', ['settings:company:demo:page']])
  const { tenantCacheKey, tenantCachePattern, invalidate } = await import('../cache')
  await invalidate(tenantCachePattern('settings:company', 'demo'))
  expect(redis.del.mock.calls).toEqual([[tenantCacheKey('settings:company', 'demo')], ['settings:company:demo:page']])
  expect(redis.scan).toHaveBeenLastCalledWith('13', 'MATCH', 'settings:company:demo:*', 'COUNT', 200)
})
