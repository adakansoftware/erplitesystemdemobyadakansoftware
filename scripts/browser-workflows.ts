import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { TOTP } from 'otpauth'
import { sql } from '../server/db/client'

export async function checkWorkflows(page: Page, scenario: string) {
  const nav = (name: string) => page.getByRole('link', {name, exact: true}).first().click()
  const button = (name: string) => page.getByRole('button', {name, exact: true})
  const dialog = page.getByRole('dialog')
  async function checkLayout(name: string) {
    const preview = process.env.ERP_TEST_SCREENSHOTS
    if (preview) await page.locator('[data-sonner-toast]').first().waitFor({state:'hidden'})
    for (const width of [390, 1400]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 920 })
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert(overflow <= 1, name + ' overflows at ' + width + 'px by ' + overflow + 'px')
      if (preview) await page.screenshot({ path:join(preview, name + '-' + width + '.png'), animations:'disabled' })
    }
  }
  const save = async (name = 'Kaydet') => {
    await dialog.getByRole('button', {name, exact: true}).click()
    await dialog.waitFor({state:'hidden'})
  }

  if (scenario === 'sales') {
    await nav('Kasa & Banka')
    await button('Yeni hesap').click()
    await dialog.getByLabel('Hesap adı').fill('Şube kasası')
    await save('Hesabı kaydet')
    await button('Gelir ekle').click()
    const target = await dialog.getByLabel('Hesap', {exact:true}).inputValue()
    await dialog.getByLabel('Tutar').fill('1.250,50')
    await dialog.getByLabel('Açıklama').fill('Şube ilk satış')
    const renewals: number[] = []
    page.on('response', response => {
      if (response.url().endsWith('/api/auth/refresh')) renewals.push(response.status())
    })
    await page.context().clearCookies({name:'erp_token'})
    await save('İşlemi kaydet')
    assert.deepEqual(renewals, [200])
    await page.getByText('Şube ilk satış', {exact:true}).waitFor()
    const entries = await sql`select a.name, t.amount from transactions t join finance_accounts a on a.id=t.finance_account_id
      where a.id=${target} and t.description='Şube ilk satış'`
    assert.equal(entries.length,1)
    const [entry] = entries
    assert.equal(entry.name, 'Şube kasası')
    assert.equal(Number(entry.amount), 1250.50)
    await checkLayout('kasa')
    await nav('Faturalar')
    await nav('Yeni fatura')
    await page.getByLabel('Müşteri', {exact:true}).fill('CARI-001')
    await page.getByLabel('Ürün / Hizmet').fill('000123456')
    await page.getByLabel('Miktar').fill('1,5')
    assert.equal(await page.getByLabel('Birim fiyat (₺)').inputValue(), '40')
    await checkLayout('fatura')
    await button('Taslağı kaydet').click()
    await button('Düzenle').waitFor()
    const invoiceId = new URL(page.url()).pathname.split('/').at(-1)!
    await button('Düzenle').click()
    await page.getByLabel('Miktar').fill('2')
    await button('Taslağı kaydet').click()
    await button('Kopyasını oluştur').click()
    assert.equal(await page.getByLabel('Miktar').inputValue(), '2')
    await button('Geri dön').click()
    await button('Faturayı iptal et').click()
    await save('Vazgeç')
    await button('Gönderildi olarak işaretle').click()
    await button('Tahsilat al').waitFor()
    await button('Takip görevi ekle').click()
    assert.equal(await dialog.locator('select[name="document"]').inputValue(), 'invoice:' + invoiceId)
    await save()
    const [task] = await sql`select related_id from tasks where related_type='invoice' and related_id=${invoiceId}`
    assert.equal(task.related_id, invoiceId)
    await button('Tahsilat al').click()
    assert(await button('Tahsilatı kaydet').isDisabled())
    await dialog.getByLabel('Tahsilat hesabı').selectOption(target)
    await save('Tahsilatı kaydet')
    const [payment] = await sql`select t.amount,t.finance_account_id,t.current_account_id,p.sku
      from transactions t join invoice_lines l on l.invoice_id=t.related_doc_id join products p on p.id=l.product_id
      where t.related_doc_id=${invoiceId}`
    assert.deepEqual([Number(payment.amount),payment.finance_account_id,payment.current_account_id,payment.sku],
      [96,target,'CARI-001','UI-100'])
    await nav('Görevler')
    await nav(invoiceId)
    await button('Kopyasını oluştur').waitFor()
    console.log('Browser + PostgreSQL: account, Turkish amount, barcode invoice edit, copy preview and selected payment account OK')
    return
  }
  if (scenario === 'crm') {
    await nav('Aday Müşteriler')
    await button('Yeni aday').click()
    await dialog.getByLabel('Ad soyad').fill('Şule Yıldırım')
    await dialog.getByLabel('Tutar (₺)').fill('2520,25')
    await save()
    await page.getByPlaceholder('Ad, şirket, telefon veya e-posta ara').fill('sule yildirim')
    await page.getByText('Şule Yıldırım', {exact:true}).waitFor()
    await nav('Anlaşmalar')
    await button('Yeni fırsat').click()
    await dialog.getByLabel('Fırsat adı').fill('Toplu sipariş')
    await dialog.getByLabel('Cari hesap').selectOption('CARI-001')
    await save()
    await nav('Satış panosu')
    await page.getByRole('button',{name:/Toplu sipariş/}).waitFor()
    await checkLayout('satis')
    await page.getByRole('button',{name:/Toplu sipariş/}).click()
    await dialog.getByLabel('Aşama').selectOption('won')
    await save()
    const [deal] = await sql`select stage,current_account_id from deals where title='Toplu sipariş'`
    assert.equal(deal.stage, 'won')
    assert.equal(deal.current_account_id, 'CARI-001')
    await nav('Görevler')
    await button('Yeni görev').click()
    await dialog.getByLabel('Görev adı').fill('Satış sonrası görüşme')
    await save()
    const row = page.locator('article').filter({hasText:'Satış sonrası görüşme'})
    await row.getByRole('button',{name:'Tamamla'}).click()
    await row.getByRole('button',{name:'Yeniden aç'}).click()
    await row.getByRole('button',{name:'Tamamla'}).waitFor()
    await row.getByRole('button',{name:'Görevi sil'}).click()
    await save('Sil')
    assert.equal(await row.count(),0)
    console.log('Browser + PostgreSQL: lead search, deal stage, task completion, reopen and deletion OK')
    await nav('Firmalar')
    await button('Yeni firma').click()
    await dialog.getByLabel('Firma adı').fill('Deneme şirketi')
    await save()
    const [company] = await sql`select id from companies where name='Deneme şirketi'`
    await nav('Müşteriler')
    await button('Yeni kişi').click()
    await dialog.getByLabel('Ad soyad').fill('Gül Öz')
    await dialog.getByRole('combobox', {name:'Firma'}).selectOption(company.id)
    await save()
    const [contact] = await sql`select company_id from contacts where name='Gül Öz'`
    assert.equal(contact.company_id,company.id)
    await button('Yeni müşteri').click()
    await dialog.getByLabel('Müşteri adı').fill('Şube müşterisi')
    await dialog.getByLabel('Kredi limiti (₺)').fill('2400,50')
    await save()
    await page.getByRole('article',{name:'Şube müşterisi'}).waitFor()
    const [customer] = await sql`select credit_limit from current_accounts where name='Şube müşterisi'`
    assert.equal(Number(customer.credit_limit),2400.50)
    await checkLayout('musteriler')
    console.log('Browser + PostgreSQL: directory company and contact link OK')
    return
  }
  assert.equal(scenario, 'security')
  const security = async () => {
    await nav('Ayarlar')
    await page.getByRole('tab',{name:'Güvenlik'}).click()
  }
  await security()
  await button('Kurulumu başlat').click()
  await dialog.getByLabel('Mevcut şifreniz').fill('demo123')
  await button('Devam et').click()
  await dialog.getByRole('img').waitFor()
  assert(await dialog.getByRole('img').evaluate(image => (image as HTMLImageElement).naturalWidth > 0))
  const secret = await dialog.locator('details code').textContent()
  assert(secret)
  await dialog.getByLabel('6 haneli doğrulama kodu').fill(new TOTP({secret}).generate())
  await button('Kodu doğrula').click()
  await button('Kodları kaydettim').waitFor()
  const codes = await dialog.locator('code').allTextContents()
  assert.equal(codes.length,8)
  await button('Kodları kaydettim').click()
  await page.getByRole('button',{name:/Mehmet Adakan/}).click()
  await page.getByRole('menuitem',{name:/Cikis Yap|Çıkış Yap/i}).click()
  await page.waitForURL('**/login')
  await page.getByLabel('E-posta').fill('admin@demo.com')
  await page.getByLabel('Şifre').fill('demo123')
  await button('Giriş yap').click()
  await page.getByLabel('Doğrulama kodu',{exact:true}).fill(codes[0])
  await button('Doğrula ve giriş yap').click()
  await page.getByRole('heading',{name:'Genel Bakış'}).waitFor()
  await security()
  await page.getByText('7 tek kullanımlık kurtarma kodunuz kaldı.').waitFor()
  await button('Doğrulamayı kapat').click()
  await dialog.getByLabel('Mevcut şifreniz').fill('demo123')
  await dialog.getByLabel('Doğrulama veya kurtarma kodu').fill(codes[1])
  await save('İki adımlı doğrulamayı kapat')
  await button('Kurulumu başlat').waitFor()
  console.log('Browser + PostgreSQL: QR enrollment, MFA login, one-time recovery and disable OK')
}
