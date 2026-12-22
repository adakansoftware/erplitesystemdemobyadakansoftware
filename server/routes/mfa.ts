import { Hono, type Context } from 'hono'
import { and, eq, gt, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { refreshTokens, users } from '../db/schema'
import { audit } from '../lib/audit'
import { verifyPassword } from '../lib/auth'
import { fail, ok } from '../lib/http'
import { confirmEnrollment, createEnrollment, mfaAvailable, newRecoveryCodes, verifyFactor } from '../lib/mfa'
import { clientAddress } from '../lib/request'
import { authMiddleware } from '../middleware/auth'
import { mfaRateLimit } from '../middleware/rate-limit'
import { tenantMiddleware } from '../middleware/tenant'
import { validate } from '../middleware/validate'

const password = z.string().min(6).max(256)
const setupSchema = z.object({ password })
const changeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enable'), ticket: z.string().min(1).max(2048), code: z.string().trim().regex(/^\d{6}$/) }),
  z.object({ action: z.enum(['disable', 'regenerate']), password, code: z.string().trim().min(1).max(40) }),
  z.object({ action: z.literal('signOutOthers'), password }),
])

export const mfaRoutes = new Hono()
mfaRoutes.use('*', authMiddleware, tenantMiddleware, mfaRateLimit)

function userScope(c: Context) {
  const { id, tenantId } = c.get('accessClaims')!
  return and(eq(users.id, id), eq(users.tenantId, tenantId), eq(users.active, true))
}

function otherSessions(userId: string, sid: string) {
  return and(eq(refreshTokens.userId, userId), ne(refreshTokens.id, sid),
    eq(refreshTokens.revoked, false), gt(refreshTokens.expiresAt, new Date()))
}

mfaRoutes.get('/', async c => {
  const { id, sid } = c.get('accessClaims')!
  const [user] = await db.select({
    enabled: sql<boolean>`${users.mfaSecret} is not null`,
    remaining: sql<number>`coalesce(jsonb_array_length(${users.mfaRecoveryHashes}), 0)`,
  }).from(users).where(userScope(c))
  if (!user) return fail(c, 401, 'Invalid session')
  const [count] = await db.select({ value: sql<number>`count(*)::int` }).from(refreshTokens)
    .where(otherSessions(id, sid))
  return ok(c, { ...user, available: mfaAvailable(), otherSessions: count.value })
})

mfaRoutes.post('/setup', validate(setupSchema, ['password']), async c => {
  const { password } = c.get('validatedBody') as z.infer<typeof setupSchema>
  if (!mfaAvailable()) return fail(c, 409, 'Kurulum için sunucuda MFA_ENCRYPTION_KEY ayarı gerekli.')
  const [user] = await db.select().from(users).where(userScope(c))
  if (!user || !await verifyPassword(password, user.passwordHash)) return fail(c, 422, 'Mevcut şifre yanlış.')
  if (user.mfaSecret) return fail(c, 409, 'İki adımlı doğrulama zaten açık.')
  return ok(c, await createEnrollment(user, c.get('accessClaims')!.sid))
})

mfaRoutes.post('/change', validate(changeSchema, ['password']), async c => {
  const body = c.get('validatedBody') as z.infer<typeof changeSchema>
  const { id, sid } = c.get('accessClaims')!
  const result = await db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(userScope(c)).for('update')
    if (!user) return { status: 401 as const, error: 'Invalid session' }
    const [session] = await tx.select({ id: refreshTokens.id }).from(refreshTokens).where(and(
      eq(refreshTokens.userId, id), eq(refreshTokens.id, sid), eq(refreshTokens.revoked, false),
      gt(refreshTokens.expiresAt, new Date()),
    )).for('update')
    if (!session) return { status: 401 as const, error: 'Invalid session' }
    if (body.action !== 'enable' && !await verifyPassword(body.password, user.passwordHash)) {
      return { status: 422 as const, error: 'Mevcut şifre yanlış.' }
    }

    let codes: string[] | undefined
    if (body.action === 'enable') {
      if (user.mfaSecret) return { status: 409 as const, error: 'İki adımlı doğrulama zaten açık.' }
      const enrolled = await confirmEnrollment(user, sid, body.ticket, body.code)
      if (!enrolled) return { status: 422 as const, error: 'Kod hatalı veya kurulum süresi doldu.' }
      const recovery = newRecoveryCodes()
      codes = recovery.codes
      await tx.update(users).set({ ...enrolled, mfaRecoveryHashes: recovery.hashes, updatedAt: new Date() })
        .where(userScope(c))
    } else if (body.action !== 'signOutOthers') {
      const verified = await verifyFactor(user, body.code)
      if (!verified) return { status: 422 as const, error: 'Doğrulama kodu geçersiz veya kullanılmış.' }
      if (body.action === 'disable') {
        await tx.update(users).set({
          mfaSecret: null, mfaRecoveryHashes: null, mfaLastCounter: null, updatedAt: new Date(),
        }).where(userScope(c))
      } else {
        const recovery = newRecoveryCodes()
        codes = recovery.codes
        await tx.update(users).set({ ...verified, mfaRecoveryHashes: recovery.hashes, updatedAt: new Date() })
          .where(userScope(c))
      }
    }
    await tx.update(refreshTokens).set({ revoked: true }).where(otherSessions(id, sid))
    return { codes }
  })
  if (result.status) return fail(c, result.status, result.error)
  await audit({
    userId: id, action: 'update', entity: 'account_security', entityId: id,
    newValues: { action: body.action }, ip: clientAddress(c), userAgent: c.req.header('user-agent'),
  })
  return ok(c, { success: true, codes: result.codes })
})
