import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createRefreshToken,
  hashPassword,
  signAccessToken,
  signLoginChallenge,
  verifyLoginChallenge,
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

  it('limits a password proof to the login step and expires it after three minutes', async () => {
    vi.stubEnv('JWT_SECRET', createRefreshToken())
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const id = 'dd1c97c1-4609-4cf4-9d71-fbd50e85d686'
      const tenantId = '74639ec1-65ec-4d36-96de-7033f654e93a'
      const updatedAt = new Date()
      const challenge = await signLoginChallenge({ id, updatedAt }, tenantId)
      expect(await verifyLoginChallenge(challenge)).toEqual({ sub: id, version: updatedAt.toISOString(), tenantId })
      await expect(verifyToken(challenge)).rejects.toThrow()
      expect(await verifyLoginChallenge(await signAccessToken({id, tenantId}))).toBeNull()
      vi.setSystemTime(Date.now() + 180_000)
      expect(await verifyLoginChallenge(challenge)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('creates random refresh tokens', () => {
    expect(createRefreshToken()).not.toBe(createRefreshToken())
  })
})
