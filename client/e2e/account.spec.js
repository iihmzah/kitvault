import { test, expect } from '@playwright/test';
import { USER, loginViaForm, watchConsole } from './helpers.js';
import { query } from './db.js';

const FAN = { name: 'Lina Haddad', email: 'lina.fan@kitvault.test', password: 'Matchday#Scarf2026', newPassword: 'Golden#Boot1998x' };

test('full shopper journey: register → verify → login → find → cart → pay → orders → profile → password', async ({ page, browser }) => {
  const problems = watchConsole(page);

  await test.step('register with a live strength meter', async () => {
    await page.goto('/register');
    await page.getByLabel('Full name').fill(FAN.name);
    await page.getByLabel('Email').fill(FAN.email);
    await page.getByLabel('Password', { exact: true }).fill('short');
    await expect(page.locator('.pw-strength__list li.is-ok')).not.toHaveCount(6);
    await page.getByLabel('Password', { exact: true }).fill(FAN.password);
    await expect(page.locator('.pw-strength__list li.is-ok')).toHaveCount(6);
    await page.getByLabel('Repeat password').fill(FAN.password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  });

  await test.step('unverified account cannot log in yet', async () => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(FAN.email);
    await page.getByLabel('Password', { exact: true }).fill(FAN.password);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Please verify your email');
  });

  await test.step('verify with the link from the mail outbox', async () => {
    const [mail] = await query('SELECT body_html FROM mail_outbox WHERE to_email = ? ORDER BY id DESC LIMIT 1', [FAN.email]);
    const token = /token=([A-Za-z0-9_-]{43})/.exec(mail.body_html)[1];
    await page.goto(`/verify-email?token=${token}`);
    await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
  });

  await test.step('log in through the form', async () => {
    await loginViaForm(page, FAN);
  });

  await test.step('search and filter, then add a vintage shirt and a current shirt', async () => {
    await page.goto('/shop');
    await page.getByLabel('Search clubs and kits').fill('liverpool');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByLabel('Era').selectOption('vintage');
    await expect(page).toHaveURL(/q=liverpool.*era=vintage|era=vintage.*q=liverpool/);
    await page.locator('.card a').first().click();
    await expect(page.getByRole('heading', { name: 'Liverpool Home Shirt 2004/05' })).toBeVisible();
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.locator('.cart-link__count')).toHaveText('1');

    await page.goto('/product/al-wehdat-home-shirt-2026-27');
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.locator('.cart-link__count')).toHaveText('2');
  });

  await test.step('declined test card: clear message, nothing charged, card fields emptied', async () => {
    await page.goto('/checkout');
    await page.getByLabel('Full name').fill(FAN.name);
    await page.getByLabel('Phone').fill('+962 79 123 4567');
    await page.getByLabel('Street address').fill('شارع الجامعة 12');
    await page.getByLabel('City').fill('عمّان');
    await page.getByLabel('Name on card').fill(FAN.name);
    await page.getByLabel('Card number').fill('4000 0000 0000 0002');
    await page.getByLabel('Expiry month').selectOption('12');
    await page.getByLabel('Expiry year').selectOption(String(new Date().getFullYear() + 3));
    await page.getByLabel('Security code').fill('123');
    await page.getByRole('button', { name: 'Pay and place order' }).click();
    await expect(page.getByRole('alert')).toContainText('The card was declined');
    await expect(page.getByLabel('Card number')).toHaveValue('');
    await expect(page.getByLabel('Security code')).toHaveValue('');
  });

  let orderNumber;
  await test.step('pay with 4242… and see the confirmation', async () => {
    await page.getByLabel('Name on card').fill(FAN.name);
    await page.getByLabel('Card number').fill('4242 4242 4242 4242');
    await page.getByLabel('Expiry month').selectOption('12');
    await page.getByLabel('Expiry year').selectOption(String(new Date().getFullYear() + 3));
    await page.getByLabel('Security code').fill('123');
    await page.getByRole('button', { name: 'Pay and place order' }).click();
    await expect(page.getByRole('heading', { name: `Thank you, ${FAN.name}.` })).toBeVisible();
    orderNumber = await page.getByTestId('order-number').textContent();
    expect(orderNumber).toMatch(/^KV-[0-9A-Z]{10}$/);
    await expect(page.getByText('Visa •••• 4242, approved')).toBeVisible();
    await expect(page.locator('.cart-link__count')).toHaveText('0');
  });

  await test.step('order history lists the order; detail shows the Arabic address', async () => {
    await page.getByRole('link', { name: 'Orders' }).click();
    await page.getByRole('link', { name: new RegExp(orderNumber) }).click();
    await expect(page.getByTestId('order-number')).toHaveText(orderNumber);
    await expect(page.locator('.order__address')).toContainText('شارع الجامعة 12');
    await expect(page.getByText('Liverpool Home Shirt 2004/05')).toBeVisible();
  });

  await test.step('profile update round-trips Arabic text; <script> stays text', async () => {
    await page.getByRole('link', { name: 'Profile' }).click();
    await page.getByLabel('Full name').fill('<script>alert(1)</script> لينا');
    await page.getByLabel('City').fill('إربد');
    await page.getByLabel('Street address').fill('Street 5');
    await page.getByLabel('Country').fill('Jordan');
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Profile saved')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Full name')).toHaveValue('<script>alert(1)</script> لينا');
    await expect(page.getByLabel('City')).toHaveValue('إربد');
  });

  await test.step('password change logs out other sessions; this one keeps working', async () => {
    const other = await browser.newContext({ ignoreHTTPSErrors: true });
    const otherPage = await other.newPage();
    await loginViaForm(otherPage, FAN);

    await page.getByLabel('Current password').fill(FAN.password);
    await page.getByLabel('New password', { exact: true }).fill(FAN.newPassword);
    await page.getByLabel('Repeat new password').fill(FAN.newPassword);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('Password changed. You were logged out on every other device.')).toBeVisible();

    // This session continues (new CSRF token adopted): a state-changing request still works.
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Profile saved')).toBeVisible();

    await otherPage.goto('/orders');
    await expect(otherPage).toHaveURL(/\/login\?next=%2Forders/);
    await other.close();
  });

  expect(problems).toEqual([]);
});

test('friendly message after too many failed logins (rate limit)', async ({ page }) => {
  await page.goto('/login');
  const email = 'nobody.here@kitvault.test';
  for (let i = 0; i < 6; i += 1) {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(`Wrong#Pass${i}xyz`);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  }
  await expect(page.getByRole('alert')).toHaveText('Too many attempts. Wait a few minutes, then try again.');
});

test('login ignores an external ?next= (no open redirect)', async ({ page }) => {
  await page.goto('/login?next=//evil.example/steal');
  await page.getByLabel('Email').fill('user@kitvault.test');
  await page.getByLabel('Password', { exact: true }).fill('Retro#Jersey2017');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/^https:\/\/localhost:5174\/$/);
});

test('an ended session is noticed: the next API call sends the user to log in, not a blank page', async ({ page }) => {
  await loginViaForm(page, USER);
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
  // The server ends the session (idle timeout, deactivation or a password change elsewhere).
  await query("DELETE FROM sessions WHERE JSON_EXTRACT(data, '$.userId') = (SELECT id FROM users WHERE email = ?)", [USER.email]);
  // Client-side navigation: the page is not reloaded, so only the 401 can tell the app.
  await page.getByRole('link', { name: 'Orders' }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Forders/);
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
});
