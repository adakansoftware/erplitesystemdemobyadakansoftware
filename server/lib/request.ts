import { isIP } from 'node:net'
import type { Context } from 'hono'

export function clientAddress(c: Context) {
  // Only accept a single address set by an explicitly trusted reverse proxy.
  if (process.env.TRUST_PROXY === '1') {
    const address = c.req.header('x-forwarded-for')?.trim()
    if (address && isIP(address)) return address
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
  const remote = env?.incoming?.socket?.remoteAddress
  return remote && isIP(remote) ? remote : undefined
}

export function validateAppOrigin(origin: string) {
  const url = URL.parse(origin)
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || url.origin !== origin || !(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))) {
    throw new Error('Set APP_ORIGIN to an HTTPS origin without a path or trailing slash. HTTP is allowed on localhost.')
  }
}
