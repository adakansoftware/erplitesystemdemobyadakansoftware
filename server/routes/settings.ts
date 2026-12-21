import { Hono } from 'hono'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { companySettings } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { cached, invalidate, tenantCacheKey, tenantCachePattern } from '../lib/cache'
import { fail, ok } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(255),
  taxNumber: z.string().max(20).optional().nullable(),
  taxOffice: z.string().max(100).optional().nullable(),
  address: z.string().optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  phone: z.string().max(30).optional().nullable(),
  email: z.union([z.string().trim().email().max(255), z.literal('')]).nullish(),
  website: z.string().max(255).optional().nullable(),
  logoUrl: z.string().max(500).optional().nullable(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('TRY'),
})

export const settingsRoutes = new Hono()

settingsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) {
    return fail(c, 403, 'Tenant scope required')
  }
  const cacheKey = tenantCacheKey('settings:company', tenantId)
  const row = await cached(cacheKey, 3600, async () => {
    const [settings] = await db
      .select()
      .from(companySettings)
      .where(eq(companySettings.tenantId, tenantId))
    return settings ?? null
  })
  return ok(c, row)
})

settingsRoutes.put('/', requireRole('admin'), validate(settingsSchema), async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) {
    return fail(c, 403, 'Tenant scope required')
  }
  const body = c.get('validatedBody') as z.infer<typeof settingsSchema>
  const { previous, row } = await db.transaction(async tx => {
    // Existing installations have an integer primary key with a fixed default of 1.
    // Serialize first-time allocation without changing legacy settings or backup IDs.
    const [previous] = await tx.select().from(companySettings)
      .where(eq(companySettings.tenantId, tenantId)).for('update')
    if (!previous) await tx.execute(sql`select pg_advisory_xact_lock(hashtext('company_settings.id'))`)
    const [row] = await tx.insert(companySettings)
      .values({
        ...body, tenantId, updatedAt: new Date(),
        id: previous?.id ?? sql`(select coalesce(max(id), 0) + 1 from ${companySettings})`,
      })
      .onConflictDoUpdate({
        target: companySettings.tenantId,
        set: { ...body, updatedAt: new Date() },
      }).returning()
    return { previous, row }
  })
  await invalidate(tenantCachePattern('settings:company', tenantId))
  await audit({
    userId: (c.get('user') as { id?: string } | undefined)?.id,
    action: 'update',
    entity: 'settings',
    entityId: `company:${tenantId}`,
    oldValues: previous ?? null,
    newValues: row,
    ip: clientAddress(c),
    userAgent: c.req.header('user-agent'),
  })
  return ok(c, row)
})
