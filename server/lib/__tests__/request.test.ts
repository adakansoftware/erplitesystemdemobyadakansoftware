import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clientAddress, validateAppOrigin } from '../request'

describe('production web configuration', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('allows HTTPS origins and local development only', () => {
    expect(() => validateAppOrigin('https://erp.example.org')).not.toThrow()
    expect(() => validateAppOrigin('http://localhost:3000')).not.toThrow()
    for (const bad of ['', 'https://erp.example.org/', 'http://erp.example.org', 'https://erp.example.org/login', 'null']) {
      expect(() => validateAppOrigin(bad)).toThrow('APP_ORIGIN')
    }
  })

  it('uses a single verified source for rate limits and audit entries', async () => {
    const app = new Hono()
    app.get('/', c => c.text(clientAddress(c) ?? 'unknown'))
    const read = async (value: string) => (await app.request('/', {
      headers: { 'x-forwarded-for': value },
    }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })).text()
    vi.stubEnv('TRUST_PROXY', '0')
    expect(await read('192.0.2.1')).toBe('127.0.0.1')
    vi.stubEnv('TRUST_PROXY', '1')
    expect(await read('192.0.2.1')).toBe('192.0.2.1')
    expect(await read('192.0.2.1, 192.0.2.2')).toBe('127.0.0.1')
    expect(await read('unknown')).toBe('127.0.0.1')
  })
})
