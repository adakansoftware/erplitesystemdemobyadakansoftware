import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'

const maxPageValue = 2_147_483_647

function invalidPagination() {
  return new HTTPException(400, { message: 'Geçersiz sayfa veya kayıt sayısı.' })
}

function pageParameter(c: Context, name: 'page' | 'limit', fallback: number) {
  const values = c.req.queries(name)
  if (!values) return fallback
  if (values.length !== 1 || !/^\d+$/.test(values[0])) throw invalidPagination()
  const value = Number(values[0])
  if (value < 1 || value > maxPageValue) throw invalidPagination()
  return value
}

export function pagination(c: Context) {
  const page = pageParameter(c, 'page', 1)
  const limit = Math.min(100, pageParameter(c, 'limit', 50))
  const offset = (page - 1) * limit
  if (offset > maxPageValue) throw invalidPagination()
  return { page, limit, offset }
}

export function ok<T>(c: Context, data: T, meta?: Record<string, unknown>) {
  return c.json(meta ? { data, meta } : { data }, 200)
}

export function created<T>(c: Context, data: T) {
  return c.json({ data }, 201)
}

export function fail(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500,
  error: string,
  details?: unknown,
) {
  return c.json(details ? { error, details } : { error }, status)
}
