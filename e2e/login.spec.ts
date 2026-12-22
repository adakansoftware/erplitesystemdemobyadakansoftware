import { expect, test } from '@playwright/test'

test.describe('Login flow', () => {
  test('valid credentials navigate to dashboard', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel(/e-posta/i).fill('admin@demo.com')
    await page.getByLabel('Şifre').fill('demo123')
    await page.getByRole('button', { name: 'Giriş yap' }).click()

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { name: 'Genel Bakış' })).toBeVisible()
  })

  test('invalid credentials show an error state', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel(/e-posta/i).fill('admin@demo.com')
    await page.getByLabel('Şifre').fill('yanlis123')
    await page.getByRole('button', { name: 'Giriş yap' }).click()

    await expect(page.locator('form').getByRole('alert')).toHaveText('E-posta veya şifre yanlış.')
    await expect(page).toHaveURL(/\/login$/)
  })
})

