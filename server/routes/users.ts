import { Hono, type Context } from 'hono'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { users, refreshTokens } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { accountRoles, hashPassword } from '../lib/auth'
import { created, fail, ok } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(255),
  email: z.string().email().max(255),
  password: z.string().min(12).max(256),
  role: z.enum(accountRoles),
})

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(255).optional(),
  role: z.enum(accountRoles).optional(),
  active: z.boolean().optional(),
})

export const usersRoutes = new Hono()

usersRoutes.use('*', requireRole('admin'))

usersRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const limit = Math.min(100, Number(c.req.query('limit') ?? 50))
  const offset = (page - 1) * limit

  const [items, countResult] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        active: users.active,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(tenantId ? eq(users.tenantId, tenantId) : undefined)
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<string>`count(*)` })
      .from(users)
      .where(tenantId ? eq(users.tenantId, tenantId) : undefined),
  ])

  const total = Number(countResult[0]?.count ?? 0)
  return ok(c, items, { total, page, limit, pages: Math.ceil(total / limit) })
})

usersRoutes.post('/', validate(createUserSchema, ['password']), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof createUserSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'Tenant scope required')
  const [createdUser] = await db
    .insert(users)
    .values({
      tenantId,
      name: body.name,
      email: body.email,
      passwordHash: await hashPassword(body.password),
      role: body.role,
      active: true,
    })
    .onConflictDoNothing()
    .returning({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      active: users.active,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })

  if (!createdUser) return fail(c, 409, 'User already exists')
  await audit({ ip: clientAddress(c), userId: c.get('user')?.id, action: 'create', entity: 'user', entityId: createdUser.id,
    newValues: { role: createdUser.role, active: createdUser.active } })
  return created(c, createdUser)
})

async function changeUser(c: Context, body: z.infer<typeof updateUserSchema>) {
  const id = c.req.param('id')?.toLowerCase()
  const actorId = c.get('user')?.id
  const tenantId = c.get('tenantId')
  if (!tenantId || !actorId) return fail(c, 403, 'Forbidden')
  if (!id || !z.uuid().safeParse(id).success) return fail(c, 400, 'Invalid user ID')
  if (id === actorId && (body.active === false || (body.role && body.role !== 'admin'))) {
    return fail(c, 409, 'Kendi yönetici yetkinizi kaldıramaz veya hesabınızı kapatamazsınız.')
  }

  const result = await db.transaction(async tx => {
    // Lock in stable order so two administrators cannot deactivate each other concurrently.
    const locked = await tx.select({ id: users.id, active: users.active, role: users.role }).from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, [actorId, id])))
      .orderBy(asc(users.id)).for('update')
    if (!locked.some(row => row.id === actorId && row.active && row.role === 'admin')) {
      return { code: 403 as const, error: 'Forbidden' }
    }
    const previous = locked.find(row => row.id === id)
    if (!previous) return { code: 404 as const, error: 'User not found' }
    const [row] = await tx.update(users).set({ ...body, updatedAt: new Date() })
      .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        active: users.active,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
    if (previous.role !== row.role || previous.active !== row.active) {
      await tx.update(refreshTokens).set({ revoked: true }).where(eq(refreshTokens.userId, row.id))
    }
    return { row, previous }
  })
  if (result.code) return fail(c, result.code, result.error)
  await audit({ ip: clientAddress(c), userId: actorId, action: 'update', entity: 'user', entityId: id,
    oldValues: result.previous, newValues: { role: result.row.role, active: result.row.active } })
  return ok(c, result.row)
}

usersRoutes.put('/:id', validate(updateUserSchema), c =>
  changeUser(c, c.get('validatedBody') as z.infer<typeof updateUserSchema>))

usersRoutes.delete('/:id', c => changeUser(c, { active: false }))
