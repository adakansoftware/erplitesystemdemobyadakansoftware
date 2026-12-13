import assert from 'node:assert/strict'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { sql } from '../server/db/client'
import { app } from '../server/app'
import { backup, restore } from '../server/lib/backup'
import { remind } from '../server/lib/reminders'
import { makeWorkbook, readCatalog } from '../lib/excel'
import { columns } from '../lib/product-import'

async function main() {
  assert(process.env.ERP_TEST_RUN && process.env.DATABASE_URL?.startsWith('postgres://erp_test:'))
  let token = ''
  async function call(path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') {
    const response = await app.request('/api' + path, {
      method, headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token},
      body: JSON.stringify(body),
    })
    const json = await response.json()
    assert.equal(response.status,status,path + ' ' + (json.error || response.status))
    return json.data
  }
  token = (await call('/auth/login',{email:'admin@demo.com',password:'demo123',tenantSlug:'demo'})).token
  const bytes = await makeWorkbook([{title:'Katalog',headers:columns,rows:[['TT-100','Deneme ürünü','000132','Adet',15.45,20,20,2,'Test']]}])
  const rows = await readCatalog(new Uint8Array(bytes).buffer)
  assert.equal(rows[0].barcode,'000132')
  await call('/products/import',rows,201)
  await call('/products/import',[{...rows[0],sku:'TT-102',barcode:'0099'}, rows[0]],409)
  const found = await call('/products?search=TT-')
  assert.equal(found.length,1)
  const productId = found[0].id
  const warehouseId = (await call('/stock/warehouses'))[0].id
  const move = { productId, warehouseId, type:'in', barcode:'000132', qty:10 }
  await call('/stock/movements',move,201)
  await call('/stock/movements',{...move,barcode:'11111'},422)
  await call('/stock/movements',{...move,type:'out',qty:11},422)
  await call('/stock/movements',{...move,type:'out',qty:2},201)
  assert.equal((await call('/products?search=TT-'))[0].stock,8)
  const [account] = await sql`select id,tenant_id from current_accounts limit 1`
  await sql`update current_accounts set email='invoice@example.org' where id=${account.id}`
  const invoice = await call('/invoices',{
    currentAccountId:account.id, customer:'Deneme',issueDate:'2026-12-01', dueDate:'2026-12-17',
    lines:[{productId,product:'Deneme ürünü',unitPrice:20,quantity:2,taxRate:20}],
  },201)
  await call('/invoices/'+invoice.id+'/status',{status:'sent'},200,'PUT')
  const [other] = await sql`insert into tenants(slug,name) values('other','Other') returning id`
  await sql`insert into users(tenant_id,email,name,password_hash,role) values(${other.id},'other@example.org','Other','disabled','admin')`
  await sql`insert into invoices(id,tenant_id,customer,issue_date,due_date,status) values('OTHER-1',${other.id},'Other','2026-12-01','2026-12-14','sent')`
  const sent: string[] = []
  const mail = async (to:string, _subject:string, html:string) => {
    if (to === 'other@example.org') {
      assert(html.includes('OTHER-1'))
      assert(!html.includes(invoice.id))
    } else assert(!html.includes('OTHER-1'))
    sent.push(to)
  }
  await remind('2026-12-14',mail,true)
  assert(sent.includes('invoice@example.org'))
  assert(sent.includes('other@example.org'))
  assert.equal(await remind('2026-12-14',mail,true),0)
  await call('/invoices/'+invoice.id+'/status',{status:'paid'},200,'PUT')
  await call('/invoices/'+invoice.id+'/status',{status:'paid'},200,'PUT')
  const [payment] = await sql`select sum(amount) amount from transactions where related_doc_id=${invoice.id}`
  assert.equal(Number(payment.amount),48)
  sent.length = 0
  await remind('2026-12-17',mail,true)
  assert(!sent.includes('invoice@example.org'))
  console.log('Excel, rollback, barcode, invoice, reminders and payment OK')
  const archive = await backup()
  await sql`create database erp_restore`
  const target = postgres(process.env.DATABASE_URL!.replace(/\/postgres$/, '/erp_restore'),{max:1})
  try {
    await migrate(drizzle(target),{migrationsFolder:'server/db/migrations'})
    await restore(archive,target)
    const tables = await sql`select tablename from pg_tables where schemaname='public' and tablename <> 'refresh_tokens'`
    for (const { tablename } of tables) {
      const [original] = await sql`select count(*) from ${sql(tablename)}`
      const [copy] = await target`select count(*) from ${target(tablename)}`
      assert.equal(original.count,copy.count,tablename)
    }
    await assert.rejects(restore(archive,target),/boş/)
    console.log('Restore verified',tables.length,'tables')
  } finally { await target.end() }
}
main().catch(error => { console.error(error); process.exitCode=1 }).finally(() => sql.end())
