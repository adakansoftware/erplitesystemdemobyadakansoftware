import { randomBytes } from 'node:crypto'
import { TOTP } from 'otpauth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmEnrollment, createEnrollment, mfaAvailable, newRecoveryCodes, verifyFactor } from '../mfa'

const user = { id: 'user-a', email: 'user@example.org', updatedAt: new Date('2026-01-01T00:00:00Z') }
const session = 'session-a'
const key = () => randomBytes(32).toString('hex')

describe('two-factor authentication', () => {
  beforeEach(() => {
    vi.stubEnv('MFA_ENCRYPTION_KEY', key())
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-15T09:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('accepts the next authenticator code once and consumes the enrollment code', async () => {
    const { secret, ticket } = await createEnrollment(user, session)
    const totp = new TOTP({ secret })
    const initial = totp.generate()
    const enrolled = await confirmEnrollment(user, session, ticket, initial)
    expect(enrolled).not.toBeNull()
    const state = { id: user.id, mfaRecoveryHashes: null, ...enrolled! }
    expect(state.mfaSecret).not.toBe(secret)
    expect(state.mfaLastCounter).toBe(totp.counter())
    expect(await verifyFactor(state, initial)).toBeNull()

    vi.setSystemTime(Date.now() + 30_000)
    const code = totp.generate()
    const update = await verifyFactor(state, code)
    expect(update).toEqual({ mfaLastCounter: totp.counter() })
    expect(await verifyFactor({ ...state, ...update }, code)).toBeNull()
    expect(await verifyFactor({ ...state, id: 'user-b' }, code)).toBeNull()
    vi.stubEnv('MFA_ENCRYPTION_KEY', key())
    expect(await verifyFactor(state, code)).toBeNull()
  })

  it('binds setup to the user, their unchanged account and the original session for ten minutes', async () => {
    const { secret, ticket } = await createEnrollment(user, session)
    const totp = new TOTP({ secret })
    const code = totp.generate()
    expect(await confirmEnrollment({ ...user, id: 'user-b' }, session, ticket, code)).toBeNull()
    expect(await confirmEnrollment({ ...user, updatedAt: new Date() }, session, ticket, code)).toBeNull()
    expect(await confirmEnrollment(user, 'session-b', ticket, code)).toBeNull()
    expect(await verifyFactor({ id: user.id, mfaSecret: ticket, mfaLastCounter: null, mfaRecoveryHashes: null }, code)).toBeNull()

    vi.setSystemTime(Date.now() + 599_000)
    expect(await confirmEnrollment(user, session, ticket, totp.generate())).not.toBeNull()
    vi.setSystemTime(Date.now() + 1_000)
    expect(await confirmEnrollment(user, session, ticket, totp.generate())).toBeNull()
  })

  it('consumes only the submitted recovery code, regardless of case and separators', async () => {
    const { codes, hashes } = newRecoveryCodes()
    expect(new Set(codes).size).toBe(8)
    expect(hashes).toHaveLength(8)
    expect(hashes.every(hash => !codes.includes(hash))).toBe(true)
    const state = { id: user.id, mfaSecret: 'enrolled', mfaLastCounter: 5, mfaRecoveryHashes: hashes }
    const update = await verifyFactor(state, codes[0].toLowerCase().replaceAll('-', ' '))
    expect(update).toEqual({ mfaRecoveryHashes: hashes.slice(1) })
    const next = { ...state, ...update }
    expect(await verifyFactor(next, codes[0])).toBeNull()
    expect(await verifyFactor(next, codes[1])).not.toBeNull()
    expect(await verifyFactor({ ...state, mfaSecret: null }, codes[1])).toBeNull()
  })

  it('allows JWT-derived keys in development only and rejects malformed production keys', () => {
    vi.stubEnv('JWT_SECRET', key())
    vi.stubEnv('MFA_ENCRYPTION_KEY', undefined)
    vi.stubEnv('NODE_ENV', 'development')
    expect(mfaAvailable()).toBe(true)
    vi.stubEnv('NODE_ENV', 'production')
    expect(mfaAvailable()).toBe(false)
    for (const value of ['x'.repeat(64), 'f'.repeat(63), 'f'.repeat(65)]) {
      vi.stubEnv('MFA_ENCRYPTION_KEY', value)
      expect(mfaAvailable()).toBe(false)
    }
    vi.stubEnv('MFA_ENCRYPTION_KEY', key())
    expect(mfaAvailable()).toBe(true)
  })
})
