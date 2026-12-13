import { createServer } from 'node:http'
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { chromium } from '@playwright/test'
import next from 'next'
import assert from 'node:assert/strict'
import { app } from '../server/app'
import { makeWorkbook } from '../lib/excel'
import { columns } from '../lib/product-import'
import { sql } from '../server/db/client'

async function main() {
  assert(process.env.ERP_TEST_RUN && process.env.DATABASE_URL?.startsWith('postgres://erp_test:'))
  const api = serve({fetch:app.fetch, hostname:'127.0.0.1',port:0})
  await once(api,'listening')
  const address = api.address()
  assert(address && typeof address !== 'string')
  process.env.API_PROXY_TARGET = 'http://127.0.0.1:' + address.port + '/api'
  const web = next({dev:false})
  await web.prepare()
  const server = createServer(web.getRequestHandler()).listen(0,'127.0.0.1')
  await once(server,'listening')
  const bound = server.address()
  assert(bound && typeof bound !== 'string')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport:{width:1400,height:920} })
    page.setDefaultTimeout(9000)
    page.on('pageerror', error => console.error(error.message))
    await page.goto('http://127.0.0.1:' + bound.port + '/login')
    await page.getByLabel('Şifre').fill('demo123')
    await page.getByRole('button',{name:'Giriş yap'}).click()
    await page.getByRole('heading',{name:'Genel Bakış'}).waitFor()
    const nav = (name:string) => page.getByRole('link',{name,exact:true}).first().click()
    await nav('Ürünler')
    await page.getByRole('button',{name:'İçe aktar'}).click()
    const file = await makeWorkbook([{title:'Ürünler',headers:columns,rows:[['UI-100','Yeni ürün testi','000123456','Adet',25,40,20,2,'Marka']]}])
    await page.getByLabel('Ürün dosyası').setInputFiles({ name:'urunler.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(file) })
    await page.getByText('1 ürünü ekle',{exact:true}).click()
    await page.getByText('1 ürün eklendi.',{exact:true}).first().waitFor()
    const downloaded = page.waitForEvent('download')
    await page.getByRole('button',{name:'Excel indir'}).click()
    assert.equal((await downloaded).suggestedFilename(),'urunler.xlsx')
    await nav('Stok')
    await page.getByText('Barkod okut',{exact:true}).click()
    const code = page.getByLabel('Barkod',{exact:true})
    await code.fill('000123456')
    await code.press('Enter')
    await page.getByLabel('Miktar',{exact:true}).fill('5')
    await page.getByText('Girişi kaydet',{exact:true}).click()
    await page.getByRole('dialog').waitFor({state:'hidden'})
    const [row] = await sql`select sum(m.qty) qty from stock_movements m join products p on p.id=m.product_id where p.sku='UI-100'`
    assert.equal(Number(row.qty),5)
    await nav('Raporlar')
    await page.getByRole('tab',{name:'Kâr / zarar'}).click()
    await page.getByText('Tahmini faaliyet sonucu',{exact:true}).waitFor()
    await page.getByRole('tab',{name:'Nakit akışı'}).click()
    await page.getByText('Günlük nakit akışı',{exact:true}).waitFor()
    console.log('Browser + PostgreSQL: login, Excel, barcode, reports OK')
  } finally {
    await browser.close()
    server.close()
    api.close()
    await web.close()
  }
}
main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1) })
