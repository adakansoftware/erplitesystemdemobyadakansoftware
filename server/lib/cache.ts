import Redis from 'ioredis'
import { logger } from './logger'

const redis = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL) : null

export function tenantCacheKey(
  prefix: string,
  tenantId?: string | null,
  ...parts: Array<string | number | null | undefined>
) {
  return [prefix, tenantId ?? 'global', ...parts.map((part) => String(part ?? ''))].join(':')
}

export function tenantCachePattern(prefix: string, tenantId?: string | null, suffix = '*') {
  return `${prefix}:${tenantId ?? 'global'}:${suffix}`
}

export async function cached<T>(
  key: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
): Promise<T> {
  if (!redis) return fn()

  const hit = await redis.get(key)
  if (hit) {
    return JSON.parse(hit) as T
  }

  const value = await fn()
  await redis.setex(key, ttlSeconds, JSON.stringify(value))
  return value
}

export async function invalidate(pattern: string) {
  if (!redis) return

  try {
    // Keys without pagination or filters do not have a trailing separator.
    if (pattern.endsWith(':*')) await redis.del(pattern.slice(0, -2))
    let cursor = '0'
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200)
      if (keys.length) await redis.del(...keys)
      cursor = next
    } while (cursor !== '0')
  } catch (error) {
    logger.error('Cache invalidation failed', error)
  }
}
