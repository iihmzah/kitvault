import { expect } from '@playwright/test';

export const ADMIN = { email: 'admin@kitvault.test', password: 'Vault#Keeper2026' };
export const USER = { email: 'user@kitvault.test', password: 'Retro#Jersey2017' };

/** Collects CSP violations and page errors so a test can assert there were none. */
export function watchConsole(page) {
  const problems = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Content Security Policy|Refused to/i.test(msg.text())) problems.push(msg.text());
  });
  page.on('pageerror', (err) => problems.push(err.message));
  return problems;
}

export async function loginViaForm(page, { email, password }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

/** Logs in with fetch from inside the page (same path the app uses: proxy, CSRF, cookie). */
export async function loginViaApi(page, { email, password }) {
  if (page.url() === 'about:blank') await page.goto('/');
  const status = await page.evaluate(async (creds) => {
    const { csrfToken } = await (await fetch('/api/csrf-token', { credentials: 'same-origin' })).json();
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, { email, password });
  expect(status).toBe(200);
}
