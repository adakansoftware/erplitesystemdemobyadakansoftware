import { createMiddleware } from 'hono/factory'
import type { ZodSchema } from 'zod'
import { sanitizeValue } from './sanitize'

export function validate<T>(schema: ZodSchema<T>, secretFields: readonly string[] = []) {
  return createMiddleware(async (c, next) => {
    const contentType = c.req.header('content-type') ?? ''
    if (!contentType.toLocaleLowerCase().includes('application/json')) {
      return c.json(
        { error: 'Validation failed', details: { formErrors: ['JSON body bekleniyor'] } },
        400,
      )
    }

    const body = await c.req.json().catch(() => null)
    if (body === null) {
      return c.json(
        { error: 'Validation failed', details: { formErrors: ['Gecersiz JSON gonderildi'] } },
        400,
      )
    }

    // Passwords are opaque strings. HTML normalization would change the credential.
    const input = secretFields.length && typeof body === 'object' && !Array.isArray(body)
      ? Object.fromEntries(Object.entries(body).map(([key, value]) =>
          [key, secretFields.includes(key) ? value : sanitizeValue(value)]))
      : sanitizeValue(body)
    const result = schema.safeParse(input)

    if (!result.success) {
      return c.json(
        { error: 'Validation failed', details: result.error.flatten() },
        400,
      )
    }

    c.set('validatedBody', result.data)
    await next()
  })
}
