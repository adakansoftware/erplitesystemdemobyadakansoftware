import { and, eq } from 'drizzle-orm'
import { HTTPException } from 'hono/http-exception'
import type { db } from '../db/client'
import { currentAccounts } from '../db/schema'

// Share the row lock with other writers until commit. Deactivation takes FOR UPDATE.
export async function requireActiveAccount(
  tx: Pick<typeof db, 'select'>,
  tenantId: string,
  id?: string | null,
) {
  if (!id) return
  const [account] = await tx.select({ id: currentAccounts.id }).from(currentAccounts)
    .where(and(eq(currentAccounts.tenantId, tenantId), eq(currentAccounts.id, id), eq(currentAccounts.active, true)))
    .for('key share')
  if (!account) throw new HTTPException(404, { message: 'Current account not found' })
}
