import { expect, test } from '@playwright/test'

test('manager can review sales postings and download the workbook', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel(/e-posta/i).fill('admin@demo.com')
  await page.getByLabel('Şifre').fill('demo123')
  await page.getByRole('button', { name: 'Giriş yap' }).click()
  await page.getByRole('link', { name: 'Muhasebe', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Alıcılar', exact:true })).toBeVisible()
  await page.getByRole('tab', { name:'Yevmiye' }).click()
  await expect(page.getByRole('columnheader', { name:'Belge' })).toBeVisible()
  await page.getByLabel('Başlangıç', { exact:true }).fill('2025-01-01')
  await page.getByLabel('Bitiş', { exact:true }).fill('2024-01-01')
  await expect(page.getByText('Başlangıç tarihi bitişten sonra olamaz.')).toBeVisible()
  await page.getByRole('button', { name:'Tüm tarihler' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name:'Excel indir' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/)
})
