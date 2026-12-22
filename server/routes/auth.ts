import { randomUUID } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { and, eq, gt, or } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { refreshTokens, tenants, users } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import {
  createRefreshToken,
  refreshDigest,
  hashPassword,
  hasAccountRole,
  signAccessToken,
  signLoginChallenge,
  verifyLoginChallenge,
  verifyToken,
  verifyPassword,
} from '../lib/auth'
import { fail, ok } from '../lib/http'
import { authMiddleware } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { verifyFactor } from '../lib/mfa'
import { mfaRoutes } from './mfa'

const loginSchema = z.object({
  tenantSlug: z.string().min(2).default('demo'),
  email: z.string().email(),
  password: z.string().min(6).max(256),
})

const factorSchema = z.object({
  challenge: z.string().min(1).max(2048),
  code: z.string().trim().min(1).max(40),
})

const passwordSchema = z.object({
  currentPassword: z.string().min(6).max(256),
  newPassword: z.string().min(12).max(256),
})

export const authRoutes = new Hono()
authRoutes.route('/mfa', mfaRoutes)

function getRefreshTokenFromRequest(c: Context) {
  return c.req.header('x-refresh-token') ?? getCookie(c, 'erp_refresh_token')
}

authRoutes.post('/login', validate(loginSchema, ['password']), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof loginSchema>
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_LOGIN !== '1' && body.password === 'demo123') {
    return fail(c, 401, 'Invalid email or password')
  }
  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, body.tenantSlug))
  if (!tenant || !tenant.active) {
    return fail(c, 401, 'Invalid tenant or credentials')
  }
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, body.email), eq(users.tenantId, tenant.id)))

  if (!user || !user.active || !hasAccountRole(user.role) || !(await verifyPassword(body.password, user.passwordHash))) {
    return fail(c, 401, 'Invalid email or password')
  }
  if (user.mfaSecret) {
    return ok(c, { requiresMfa: true, challenge: await signLoginChallenge(user, tenant.id) })
  }
  return issueSession(c, user, tenant.id)
})

const retryLogin = 'Giriş doğrulaması sona erdi. Şifrenizle tekrar giriş yapın.'
authRoutes.post('/login/verify', validate(factorSchema), async c => {
  const body = c.get('validatedBody') as z.infer<typeof factorSchema>
  const proof = await verifyLoginChallenge(body.challenge)
  if (!proof) return fail(c, 401, retryLogin)
  const [user] = await db.select().from(users)
    .where(and(eq(users.id, proof.sub), eq(users.tenantId, proof.tenantId), eq(users.active, true)))
  if (!user?.mfaSecret || !hasAccountRole(user.role) || proof.version !== user.updatedAt.toISOString()) {
    return fail(c, 401, retryLogin)
  }
  const [tenant] = await db.select({ id: tenants.id }).from(tenants)
    .where(and(eq(tenants.id, proof.tenantId), eq(tenants.active, true)))
  if (!tenant) return fail(c, 401, retryLogin)
  return issueSession(c, user, tenant.id, { code: body.code, version: proof.version })
})

async function issueSession(c: Context, user: typeof users.$inferSelect, tenantId: string, factor?: { code: string; version: string }) {
  const sid = randomUUID()
  const token = await signAccessToken({
    sid,
    id: user.id,
    tenantId: user.tenantId,
    name: user.name,
    email: user.email,
    role: user.role,
  })
  const refreshToken = createRefreshToken()
  const refreshExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)

  const issued = await db.transaction(async tx => {
    // Serialize session creation with password changes and account deactivation.
    const [active] = await tx.select({
      id: users.id,
      mfaSecret: users.mfaSecret,
      mfaLastCounter: users.mfaLastCounter,
      mfaRecoveryHashes: users.mfaRecoveryHashes,
      updatedAt: users.updatedAt,
    }).from(users).where(and(
      eq(users.id, user.id), eq(users.tenantId, tenantId), eq(users.active, true),
      eq(users.passwordHash, user.passwordHash), eq(users.role, user.role),
    )).for('update')
    if (!active) return 'invalid'
    if (Boolean(active.mfaSecret) !== Boolean(factor)) return 'invalid'
    if (factor) {
      if (active.updatedAt.toISOString() !== factor.version) return 'invalid'
      const change = await verifyFactor(active, factor.code)
      if (!change) return 'rejected'
      await tx.update(users).set({ ...change, updatedAt: new Date() }).where(eq(users.id, active.id))
    }
    await tx.insert(refreshTokens).values({
      userId: user.id,
      id: sid,
      token: refreshDigest(refreshToken),
      expiresAt: refreshExpiry,
    })
    return 'issued'
  })
  if (issued === 'invalid') return fail(c, 401, retryLogin)
  if (issued === 'rejected') return fail(c, 401, 'Doğrulama kodu geçersiz veya daha önce kullanılmış.')

  setCookie(c, 'erp_token', token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 15,
    path: '/',
  })
  setCookie(c, 'erp_refresh_token', refreshToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
  })

  await audit({
    userId: user.id,
    action: 'login',
    entity: 'auth',
    entityId: user.id,
    ip: clientAddress(c),
    userAgent: c.req.header('user-agent'),
  })

  return ok(c, {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      tenantId: user.tenantId,
    },
  })
}

authRoutes.post('/logout', async (c) => {
  const refreshToken = getRefreshTokenFromRequest(c)
  const accessToken = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? getCookie(c, 'erp_token')
  const session = accessToken ? await verifyAccessTokenSafely(accessToken) : null
  if (refreshToken || session?.sid) {
    await db
      .update(refreshTokens)
      .set({ revoked: true })
      .where(or(
        refreshToken ? eq(refreshTokens.token, refreshDigest(refreshToken)) : undefined,
        session?.sid ? eq(refreshTokens.id, session.sid) : undefined,
      ))
  }
  await audit({
    userId: session?.id,
    action: 'logout',
    entity: 'auth',
    entityId: session?.id,
    ip: clientAddress(c),
    userAgent: c.req.header('user-agent'),
  })
  deleteCookie(c, 'erp_token', { path: '/' })
  deleteCookie(c, 'erp_refresh_token', { path: '/' })
  return ok(c, { success: true })
})

authRoutes.post('/refresh', async (c) => {
  const token = getRefreshTokenFromRequest(c)
  if (!token) {
    return fail(c, 401, 'Refresh token missing')
  }

  const [refreshToken] = await db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.token, refreshDigest(token)))
  if (!refreshToken || refreshToken.revoked || refreshToken.expiresAt < new Date()) {
    return fail(c, 401, 'Refresh token invalid')
  }

  const [user] = await db.select().from(users).where(eq(users.id, refreshToken.userId))
  if (!user || !user.active || !hasAccountRole(user.role)) {
    return fail(c, 401, 'User not found')
  }

  const [tenant] = user.tenantId ? await db.select().from(tenants).where(eq(tenants.id, user.tenantId)) : []
  if (!tenant?.active) return fail(c, 401, 'Invalid session')
  const sid = randomUUID()
  const accessToken = await signAccessToken({
    sid,
    id: user.id,
    tenantId: user.tenantId,
    name: user.name,
    email: user.email,
    role: user.role,
  })
  const nextRefreshToken = createRefreshToken()
  const nextExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)

  const [rotated] = await db.update(refreshTokens)
    .set({ id: sid, token: refreshDigest(nextRefreshToken), expiresAt: nextExpiry })
    .where(and(eq(refreshTokens.id, refreshToken.id), eq(refreshTokens.revoked, false),
      eq(refreshTokens.token, refreshDigest(token)), gt(refreshTokens.expiresAt, new Date())))
    .returning({ id: refreshTokens.id })
  if (!rotated) return fail(c, 401, 'Invalid session')

  setCookie(c, 'erp_token', accessToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 15,
    path: '/',
  })
  setCookie(c, 'erp_refresh_token', nextRefreshToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
  })

  return ok(c, { token: accessToken })
})

authRoutes.get('/me', authMiddleware, async (c) => {
  const user = c.get('user')
  return ok(c, user)
})

authRoutes.patch('/password', authMiddleware, validate(passwordSchema, ['currentPassword', 'newPassword']), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof passwordSchema>
  const sessionUser = c.get('user') as { id?: string } | undefined

  if (!sessionUser?.id) {
    return fail(c, 401, 'Unauthorized')
  }

  const [user] = await db.select().from(users).where(eq(users.id, sessionUser.id))
  if (!user || !(await verifyPassword(body.currentPassword, user.passwordHash))) {
    return fail(c, 401, 'Current password is incorrect')
  }

  const passwordHash = await hashPassword(body.newPassword)
  const changed = await db.transaction(async tx => {
    const [updated] = await tx.update(users).set({ passwordHash, updatedAt: new Date() })
      .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash))).returning({id:users.id})
    if (!updated) return false
    await tx.update(refreshTokens).set({ revoked: true }).where(eq(refreshTokens.userId, user.id))
    return true
  })
  if (!changed) return fail(c, 409, 'Session changed')
  deleteCookie(c, 'erp_token', { path: '/' })
  deleteCookie(c, 'erp_refresh_token', { path: '/' })

  return ok(c, { ok: true })
})

async function verifyAccessTokenSafely(token: string) {
  try {
    const payload = await verifyToken(token)
    return {
      sid: typeof payload.sid === 'string' ? payload.sid : undefined,
      id: typeof payload.id === 'string' ? payload.id : undefined,
    }
  } catch {
    return null
  }
}
