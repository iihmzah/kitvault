import { test, expect } from '@playwright/test';
import { USER, loginViaForm, watchConsole } from '../e2e/helpers.js';

test('production build: home, deep link reload, login and cart work with no CSP violations', async ({ page, request }) => {
  const problems = watchConsole(page);

  await page.goto('/');
  await expect(page.locator('.kit-rail')).toBeVisible();

  // A deep link loaded directly (not via client navigation) still gets the app.
  await page.goto('/shop?era=vintage');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('.card').first()).toBeVisible();

  await loginViaForm(page, USER);
  await page.locator('.card a').first().click();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('.cart-link__count')).toHaveText('1');

  // Cookies come from the same HTTPS origin: Secure + HttpOnly + SameSite=Strict.
  const sid = (await page.context().cookies()).find((c) => c.httpOnly);
  expect(sid).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Strict' });

  // The API still answers JSON 404s, never the HTML page.
  const res = await request.get('/api/does-not-exist');
  expect(res.status()).toBe(404);
  expect(await res.json()).toEqual({ error: 'Not found' });

  expect(problems).toEqual([]);
});
