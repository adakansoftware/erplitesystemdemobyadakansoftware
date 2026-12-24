import assert from 'node:assert/strict'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { sql } from '../server/db/client'
import { app } from '../server/app'
import { backup, restore } from '../server/lib/backup'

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
  const admin = await call('/auth/login',{email:'admin@demo.com',password:'demo123',tenantSlug:'demo'})
  token = admin.token
  const [product] = await sql`select id,tenant_id from products where sku='TT-100'`
  const productId = product.id
  const [cashAccount] = await sql`select id from finance_accounts where tenant_id=${product.tenant_id} and currency='TRY' and type='cash' and active limit 1`
  const stock = async () => {
    const [row] = await sql`select sum(case when type='out' then -qty else qty end) as qty from stock_movements where product_id=${productId} and warehouse_id='WH-01'`
    return Number(row.qty)
  }
  const voucher = {kind:'post',reference:'TEST-1',note:'Tahsilat',date:'2024-03-01',
    lines:[{code:'102',side:'D',cents:'1030'},{code:'120',side:'C',cents:'1030'}]}
  await call('/journal',{...voucher,lines:[voucher.lines[0],{...voucher.lines[1],cents:'1029'}]},400)
  const original = await call('/journal',voucher,201)
  await call('/journal',voucher,409)
  await call('/journal',{kind:'close',date:voucher.date},201)
  await call('/journal',{...voucher,reference:'TEST-2'},409)
  const reverse = {kind:'reverse',date:'2024-03-02',id:original.id}
  await call('/journal',reverse,201)
  await call('/journal',reverse,409)
  const book = await call('/journal')
  assert.equal(book.vouchers.length,2)
  assert.equal(book.vouchers[0].lines[0].side,'C')
  assert.equal(book.closedThrough,voucher.date)
  const before = await stock()
  const basket = {requestId:crypto.randomUUID(),financeAccountId:cashAccount.id,customer:'Test',
    items:[{id:productId,quantity:1,price:20,tax:20}]}
  await call('/invoices/counter',{...basket,financeAccountId:'missing'},422)
  assert.equal(await stock(),before)
  const buy = () => call('/invoices/counter',basket,201)
  const [one,two] = await Promise.all([buy(),buy()])
  assert.equal(one.id,two.id)
  assert.equal(await stock(),before-1)
  await call('/invoices/counter',{...basket,customer:'Diğer'},409)
  const receipts = await sql`select amount from transactions where related_doc_id=${one.id}`
  assert.equal(receipts.length,1)
  assert.equal(Number(receipts[0].amount),24)
  await call('/reports/margins?from=2025-02-01&to=2025-01-01',undefined,400)
  const margins = await call('/reports/margins?from=1900-01-01&to=2099-12-31')
  const margin = margins.find((row:{id:string}) => row.id === productId)
  assert.equal(margin.revenue,'6000')
  assert.equal(margin.cost,'4635')
  console.log('Journal locking, reversal, counter rollback and concurrent checkout OK')
  const paper = {serial:'C001',kind:'check',direction:'pay',amount:'100,50',currency:'USD',rate:'30',due:'2026-12-31',party:'Test'}
  await call('/instruments',{...paper,currency:'TRY'},400)
  const instrument = await call('/instruments',paper,201)
  await call('/instruments',paper,409)
  const paidPaper = {id:instrument.id,status:'settled',rate:'31,5'}
  await call('/instruments/close',paidPaper,200)
  await call('/instruments/close',paidPaper,409)
  const [settled] = await call('/instruments')
  assert.equal(Number(settled.difference),-150.75)
  const [output] = await sql`select id from products where tenant_id=${product.tenant_id} and status='active' and id<>${productId} limit 1`
  const batch = {batch:'B1',warehouseId:'WH-01',output:{id:output.id,qty:2},inputs:[{id:productId,qty:2}]}
  await call('/stock/production',{...batch,inputs:[{id:productId,qty:100000}]},409)
  const assembled = await call('/stock/production',batch,201)
  assert.equal(assembled.unitCost,'15.45')
  await call('/stock/production',batch,409)
  assert.equal(await stock(),before-3)
  const employee = {kind:'add',code:'P1',department:'Satış',name:'Örnek Personel',joined:'2024-01-01'}
  const person = await call('/personnel',employee,201)
  await call('/personnel',employee,409)
  const leave = {kind:'leave',employeeId:person.id,start:'2024-02-01',end:'2024-02-10'}
  const firstLeave = await call('/personnel',leave,201)
  await call('/personnel',{...leave,start:'2024-02-10',end:'2024-02-11'},409)
  await call('/personnel',{kind:'cancel',id:firstLeave.id})
  await call('/personnel',leave,201)
  await call('/personnel',{kind:'active',id:person.id,active:false})
  await call('/personnel',{...leave,start:'2024-02-11',end:'2024-02-12'},404)
  assert.equal((await call('/personnel')).leaves.length,1)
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
