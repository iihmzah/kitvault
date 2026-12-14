import { test, expect } from '@playwright/test';
import { ADMIN, USER, loginViaForm } from '../e2e/helpers.js';

const OUT = '../docs/screenshots';
// Let fonts and images settle so every capture looks finished.
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

test('capture README screenshots', async ({ page, browser }) => {
  await page.goto('/');
  await expect(page.locator('.kit-rail')).toBeVisible();
  await shot(page, 'home');

  await page.goto('/shop?era=vintage&sort=price_desc');
  await expect(page.locator('.card').first()).toBeVisible();
  await shot(page, 'shop');

  await loginViaForm(page, USER);
  await page.goto('/shop?era=vintage&sort=price_desc');
  await page.locator('.card a').first().click();
  await expect(page.getByRole('button', { name: 'Add to cart' })).toBeVisible();
  await shot(page, 'product');

  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('.cart-link__count')).toHaveText('1');
  await page.goto('/checkout');
  await page.getByLabel('Full name').fill('Sami Haddad');
  await page.getByLabel('Phone').fill('0791234567');
  await page.getByLabel('Street address').fill('Rainbow St 3');
  await page.getByLabel('City').fill('Amman');
  await page.getByLabel('Full name').focus();
  await shot(page, 'checkout');

  // Something for the monitoring pages to show: one IP trying 5 different unknown emails
  // triggers detector rule 2 (credential stuffing, critical).
  const attacker = await browser.newContext({ ignoreHTTPSErrors: true });
  const a = await attacker.newPage();
  await a.goto('/');
  await a.evaluate(async () => {
    for (let i = 1; i <= 5; i += 1) {
      const { csrfToken } = await (await fetch('/api/csrf-token')).json();
      await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ email: `guess${i}@example.test`, password: 'Password#12345' }),
      });
    }
  });
  await attacker.close();

  await page.getByRole('button', { name: 'Log out' }).click();
  await loginViaForm(page, ADMIN);
  await page.goto('/admin');
  await expect(page.getByRole('alert')).toBeVisible();
  await shot(page, 'admin-dashboard');

  await page.goto('/admin/logs');
  await expect(page.locator('.logs tbody tr').first()).toBeVisible();
  await shot(page, 'security-logs');
});
