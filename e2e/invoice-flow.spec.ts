import { expect, test } from '@playwright/test'

test('quotation and invoice lists open after login', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel(/e-posta/i).fill('admin@demo.com')
  await page.getByLabel('Şifre').fill('demo123')
  await page.getByRole('button', { name: 'Giriş yap' }).click()

  await expect(page.getByRole('heading', { name: 'Genel Bakış' })).toBeVisible()
  for (const name of ['Teklifler', 'Faturalar']) {
    await page.getByRole('link', { name, exact: true }).first().click()
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  }
})
