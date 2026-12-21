import { createMiddleware } from 'hono/factory'
import { fail } from '../lib/http'
import { accessClaims, hasAccountRole, requestClaims } from '../lib/auth'

import { and, eq, gt } from 'drizzle-orm'
import { db } from '../db/client'
import { users, tenants, refreshTokens } from '../db/schema'

export async function activeSession(token: string) {
  const claims = await accessClaims(token)
  return claims ? findSession(claims) : null
}

async function findSession({ id, tenantId, sid }: { id: string; tenantId: string; sid: string }) {
  const [user] = await db.select({
    id: users.id, name: users.name, email: users.email, role: users.role, tenantId: tenants.id,
  }).from(users)
    .innerJoin(tenants, eq(users.tenantId, tenants.id))
    .innerJoin(refreshTokens, eq(refreshTokens.userId, users.id))
    .where(and(eq(users.id, id), eq(tenants.id, tenantId), eq(users.active, true),
      eq(tenants.active, true), eq(refreshTokens.id, sid), eq(refreshTokens.revoked, false),
      gt(refreshTokens.expiresAt, new Date())))
  return user && hasAccountRole(user.role) ? user : null
}

export const authMiddleware = createMiddleware(async (c, next) => {
  const claims = await requestClaims(c)
  if (!claims) return fail(c, 401, 'Unauthorized')
  const user = await findSession(claims)
  if (!user) return fail(c, 401, 'Invalid session')
  c.set('user', user)
  await next()
})

export function requireRole(...roles: string[]) {
  return createMiddleware(async (c, next) => {
    const user = c.get('user') as { role?: string } | undefined
    if (!user?.role || !roles.includes(user.role)) {
      return fail(c, 403, 'Forbidden')
    }
    await next()
  })
}
