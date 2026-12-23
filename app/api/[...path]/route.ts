import type { NextRequest } from 'next/server'
import { isIP } from 'node:net'

const API_TARGET = (process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3001/api').replace(/\/$/, '')

function buildTargetUrl(path: string[], search: string) {
  const joinedPath = path.map(encodeURIComponent).join('/')
  return `${API_TARGET}/${joinedPath}${search}`
}

async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  try {
    const { path } = await context.params
    if (path.some(segment => !segment || segment === '.' || segment === '..' || /[\\/%?#]/.test(segment))) {
      return Response.json({ error: 'Invalid path' }, { status: 400 })
    }
    const origin = request.headers.get('origin')
    if (!['GET','HEAD','OPTIONS'].includes(request.method) && origin &&
      origin !== (process.env.APP_ORIGIN || request.nextUrl.origin)) {
      return Response.json({ error: 'Forbidden origin' }, { status: 403 })
    }
    const targetUrl = buildTargetUrl(path, request.nextUrl.search)
    const headers = new Headers()
    const contentType = request.headers.get('content-type')
    const authorization = request.headers.get('authorization')
    const tenantId = request.headers.get('x-tenant-id')
    const cookie = request.headers.get('cookie')
    const accept = request.headers.get('accept')
    const address = request.headers.get('x-real-ip')?.trim()
    if (process.env.TRUST_PROXY === '1' && address && isIP(address)) {
      headers.set('x-forwarded-for', address)
    }
    const agent = request.headers.get('user-agent')
    if (agent) headers.set('user-agent', agent.slice(0, 500))

    if (contentType) headers.set('content-type', contentType)
    if (authorization) headers.set('authorization', authorization)
    if (tenantId) headers.set('x-tenant-id', tenantId)
    if (cookie) {
      const session = cookie.split(';').map(value => value.trim()).filter(value => /^(erp_token|erp_refresh_token)=/.test(value))
      if (session.length) headers.set('cookie', session.join('; '))
    }
    if (accept) headers.set('accept', accept)

    const init: RequestInit = {
      method: request.method,
      headers,
      redirect: 'manual',
      cache: 'no-store',
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const reader = request.body?.getReader()
      const chunks: Uint8Array<ArrayBuffer>[] = []
      let size = 0
      while (reader) {
        const chunk = await reader.read()
        if (chunk.done) break
        size += chunk.value.byteLength
        if (size > 2 * 1024 * 1024) {
          await reader.cancel()
          return Response.json({ error: 'Request too large' }, { status: 413 })
        }
        chunks.push(new Uint8Array(chunk.value))
      }
      if (size) init.body = new Blob(chunks)
    }

    let upstream: Response
    if (process.env.NODE_ENV === 'production' && process.env.DATABASE_URL && !process.env.API_PROXY_TARGET) {
      const { app } = await import('@server/app')
      upstream = await app.fetch(new Request(targetUrl, init))
    } else {
      upstream = await fetch(targetUrl, init)
    }
    const responseHeaders = new Headers({ 'Cache-Control': 'private, no-store' })
    const upstreamContentType = upstream.headers.get('content-type')
    const cookieSource = upstream.headers as Headers & {
      getSetCookie?: () => string[]
    }
    const setCookies =
      typeof cookieSource.getSetCookie === 'function'
        ? cookieSource.getSetCookie()
        : upstream.headers.get('set-cookie')
          ? [upstream.headers.get('set-cookie') as string]
          : []

    if (upstreamContentType) responseHeaders.set('content-type', upstreamContentType)
    for (const value of setCookies) {
      responseHeaders.append('set-cookie', value)
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  } catch (error) {
    if (error instanceof Error) {
      const dependency = error.message.match(/(?:external module |Cannot find module ['"])([\w@./-]+)/)?.[1]
      console.error('API handler failed', error.name, 'code' in error ? error.code : '', dependency)
    }
    return Response.json(
      { message: 'API proxy su anda ulasilamiyor.' },
      { status: 502 },
    )
  }
}

export const GET = proxy
export const POST = proxy
export const PUT = proxy
export const PATCH = proxy
export const DELETE = proxy
export const OPTIONS = proxy
export const HEAD = proxy
