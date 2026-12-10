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
