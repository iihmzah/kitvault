import { test, expect } from '@playwright/test';
import { USER, watchConsole } from './helpers.js';

test('layout renders: header, main, footer, no CSP violations or page errors', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'KitVault' }).first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByText('4242 4242 4242 4242')).toBeVisible();
  expect(problems).toEqual([]);
});

test('Review Focus 1: login through the Vite proxy sets a Secure, HttpOnly, SameSite=Strict cookie that works', async ({ page, context }) => {
  await page.goto('/');
  const status = await page.evaluate(async ({ email, password }) => {
    const { csrfToken } = await (await fetch('/api/csrf-token', { credentials: 'same-origin' })).json();
    const login = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ email, password }),
    });
    const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
    return { login: login.status, me: me.status };
  }, USER);
  expect(status).toEqual({ login: 200, me: 200 });

  const cookie = (await context.cookies()).find((c) => c.name === 'kv.sid');
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });
  // The cookie is not readable from JavaScript (HttpOnly).
  expect(await page.evaluate(() => document.cookie)).not.toContain('kv.sid');

  await page.reload();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
});

test('responsive at 360px: the menu collapses behind a toggle', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(nav).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});
