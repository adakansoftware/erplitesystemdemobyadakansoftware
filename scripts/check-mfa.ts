import assert from 'node:assert/strict'
import { TOTP } from 'otpauth'
import { app } from '../server/app'
import { sql } from '../server/db/client'

async function main() {
  assert(process.env.ERP_TEST_RUN && process.env.DATABASE_URL?.startsWith('postgres://erp_test:'))
  const login = { email: 'admin@demo.com', tenantSlug: 'demo', password: 'demo123' }
  const request = (path: string, body?: unknown, token?: string) => app.request('/api/auth/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  })
  async function call(path: string, body?: unknown, token?: string) {
    const response = await request(path, body, token)
    assert.equal(response.status, 200, path)
    return (await response.json()).data
  }
  const first = await call('login', login)
  const other = await call('login', login)
  const { password } = login
  assert.equal((await request('mfa/setup', {password: 'incorrect'}, first.token)).status, 422)
  const setup = await call('mfa/setup', { password }, first.token)
  assert(setup.qr.startsWith('data:image/png;base64,'))
  const otp = new TOTP({ secret: setup.secret })
  const enable = { action:'enable', ticket: setup.ticket, code: otp.generate() }
  assert.equal((await request('mfa/change', enable, other.token)).status, 422)
  const { codes } = await call('mfa/change', enable, first.token)
  assert.equal(new Set(codes).size, 8)
  assert.equal((await request('me', undefined, other.token)).status, 401)
  const [stored] = await sql`select mfa_secret, mfa_recovery_hashes from users where id=${first.user.id}`
  assert(stored.mfa_secret && !stored.mfa_secret.includes(setup.secret))
  assert(!stored.mfa_recovery_hashes.includes(codes[0]))
  const challenge = await request('login', login)
  assert.equal(challenge.headers.get('set-cookie'), null)
  const proof = (await challenge.json()).data
  assert(proof.requiresMfa && proof.challenge)
  assert.equal((await request('me',undefined,proof.challenge)).status,401)
  assert.equal((await request('login/verify',{challenge:proof.challenge,code:enable.code})).status,401)
  const useOnce = () => request('login/verify', { challenge:proof.challenge, code:codes[0] })
  const attempts = await Promise.all([useOnce(), useOnce()])
  assert.deepEqual(attempts.map(item => item.status).sort(), [200,401])
  const session = (await attempts.find(item => item.ok)!.json()).data
  assert.equal((await request('login/verify',{challenge:proof.challenge,code:codes[1]})).status,401)
  assert.equal((await call('mfa', undefined, session.token)).remaining, 7)
  const renewed = await call('mfa/change', {action:'regenerate', password, code:codes[1]}, session.token)
  assert.equal((await request('me',undefined,first.token)).status, 401)
  assert.equal((await request('mfa/change',{action:'disable',password,code:codes[2]},session.token)).status, 422)
  await call('mfa/change',{action:'disable',password,code:renewed.codes[0]},session.token)
  assert.equal((await call('mfa',undefined,session.token)).enabled,false)
  await call('logout',{},session.token)
  console.log('MFA activation, session binding, concurrent recovery login and code rotation OK')
}

main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => sql.end())
