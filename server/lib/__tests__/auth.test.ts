import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createRefreshToken,
  hashPassword,
  signAccessToken,
  validateAuthConfig,
  verifyPassword,
  verifyToken,
} from '../auth'

describe('auth helpers', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('requires a private signing secret at production startup', () => {
    vi.stubEnv('NODE_ENV', 'production')
    for (const value of ['', ' '.repeat(40), 'change-this-' + '0'.repeat(32), 'short']) {
      vi.stubEnv('JWT_SECRET', value)
      expect(validateAuthConfig).toThrow('JWT_SECRET')
    }
    vi.stubEnv('JWT_SECRET', createRefreshToken())
    expect(validateAuthConfig).not.toThrow()
  })
  it('hashes and verifies passwords', async () => {
    const hash = await hashPassword('test123')
    expect(await verifyPassword('test123', hash)).toBe(true)
    expect(await verifyPassword('wrong', hash)).toBe(false)
  })

  it('creates and verifies access tokens', async () => {
    vi.stubEnv('JWT_SECRET', 'test-secret')
    const token = await signAccessToken({ id: '1', email: 'a@b.com', role: 'admin' })
    const payload = await verifyToken(token)
    expect(payload.email).toBe('a@b.com')
  })

  it('creates random refresh tokens', () => {
    expect(createRefreshToken()).not.toBe(createRefreshToken())
  })
})
