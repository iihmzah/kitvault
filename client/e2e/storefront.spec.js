import { test, expect } from '@playwright/test';
import { USER, loginViaApi, watchConsole } from './helpers.js';
import { query } from './db.js';

test.beforeAll(async () => {
  // The seeded shopper starts every run with an empty cart.
  await query("DELETE c FROM cart_items c JOIN users u ON u.id = c.user_id WHERE u.email = ?", [USER.email]);
});

test('home: kit rail, current and vintage rails, sport tiles; no CSP violations', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Every shirt has a season.' })).toBeVisible();
  await expect(page.locator('.kit-rail__shirt img').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Current season' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vintage vault' })).toBeVisible();
  await expect(page.locator('.card')).toHaveCount(16);
  await expect(page.getByRole('link', { name: /Basketball Icon and Association/ })).toBeVisible();
  // Artwork really loads (served through the proxy from /uploads/seed).
  const loaded = await page.locator('.card img').first().evaluate((img) => img.complete && img.naturalWidth > 0);
  expect(loaded).toBe(true);
  expect(problems).toEqual([]);
});

test('shop: search, filters and sort are reflected in the URL', async ({ page }) => {
  await page.goto('/shop');
  await page.getByLabel('Search clubs and kits').fill('real');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/q=real/);
  await expect(page.locator('.card__club').first()).toHaveText('Real Madrid');
  const clubs = await page.locator('.card__club').allTextContents();
  expect(clubs.every((c) => c === 'Real Madrid')).toBe(true);

  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await page.getByLabel('Era').selectOption('vintage');
  await expect(page).toHaveURL(/era=vintage/);
  await expect(page.locator('.card').first()).toBeVisible();
  const cards = await page.locator('.card').count();
  await expect(page.locator('.card .stamp')).toHaveCount(cards);

  await page.getByLabel('Sport').selectOption('basketball');
  await page.getByLabel('Sort by').selectOption('price_desc');
  await expect(page).toHaveURL(/sport=basketball/);
  await expect(page).toHaveURL(/sort=price_desc/);
  await expect(page.locator('.card__name').first()).toContainText('Chicago Bulls');

  // A search that is SQL-like text is just text: empty result, no error.
  await page.getByLabel('Search clubs and kits').fill("' OR 1=1 --");
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing on this rail' })).toBeVisible();
});

test('product: guest is sent to log in; vintage shows "Only N left"', async ({ page }) => {
  await page.goto('/shop?era=vintage&q=Real%20Madrid');
  await page.locator('.card a').first().click();
  await expect(page).toHaveURL(/\/product\/real-madrid-home-shirt-2017-18/);
  await expect(page.getByRole('status').filter({ hasText: /Only \d left in this size/ })).toBeVisible();
  await page.getByRole('button', { name: 'Log in to add to cart' }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Fproduct%2Freal-madrid-home-shirt-2017-18/);
});

test('cart: add, change quantity, shipping rule, remove', async ({ page }) => {
  await loginViaApi(page, USER);
  await page.goto('/product/al-faisaly-home-shirt-2026-27');
  await page.getByText('M', { exact: true }).click();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByText(/Added to cart: Al-Faisaly Home Shirt/)).toBeVisible();
  await expect(page.locator('.cart-link__count')).toHaveText('1');

  await page.getByRole('link', { name: /Cart, 1 items/ }).click();
  await expect(page.getByTestId('subtotal')).toHaveText('45.000 JOD');
  await expect(page.getByText('Add 5.000 JOD more for free shipping.')).toBeVisible();

  await page.getByLabel('Quantity').selectOption('2');
  await expect(page.getByTestId('subtotal')).toHaveText('90.000 JOD');
  await expect(page.getByText('Shipping is free on orders from 50.000 JOD.')).toBeVisible();

  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
});

test('responsive: shop and product at 360px have no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ['/', '/shop', '/product/real-madrid-home-shirt-2017-18']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect([path, overflow]).toEqual([path, false]);
  }
});
