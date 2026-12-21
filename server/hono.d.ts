import 'hono'

declare module 'hono' {
  interface ContextVariableMap {
    validatedBody: unknown
    accessClaims?: { id: string; tenantId: string; sid: string } | null
    user: {
      id?: string
      name?: string
      email?: string
      role?: string
      tenantId?: string
    }
    tenantId?: string
  }
}

export {}
