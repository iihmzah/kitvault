import { test, expect } from '@playwright/test';
import { ADMIN, USER, loginViaForm, watchConsole } from './helpers.js';
import { query } from './db.js';

const TARGET = { email: 'deactivate.me@kitvault.test', password: USER.password };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.beforeAll(async () => {
  // A verified account to deactivate, sharing the seed user's (bcrypt) password hash.
  await query('DELETE FROM users WHERE email = ?', [TARGET.email]);
  await query(
    "INSERT INTO users (email, password_hash, full_name, role, is_verified) SELECT ?, password_hash, 'Deactivate Me', 'user', 1 FROM users WHERE email = ?",
    [TARGET.email, USER.email]
  );
  // A normal verification email (this spec must not depend on another spec having run first).
  await query(
    "INSERT INTO mail_outbox (to_email, subject, body_html) VALUES ('new.fan@kitvault.test', 'Verify your KitVault account', '<p>Hi,</p><p><a href=\"https://localhost:5174/verify-email?token=abc\">https://localhost:5174/verify-email?token=abc</a></p>')"
  );
  // An email whose HTML tries to run script: the outbox must show it as text only.
  await query(
    "INSERT INTO mail_outbox (to_email, subject, body_html) VALUES ('x@kitvault.test', 'Hostile mail', '<p>Hello<script>window.__pwned = 1</script><img src=x onerror=\"window.__pwned = 2\"></p><a href=\"javascript:alert(1)\">bad link</a>')"
  );
});

test('admin journey: dashboard → add product + image → shop → deactivate user → security logs', async ({ page, browser }) => {
  const problems = watchConsole(page);
  await loginViaForm(page, ADMIN);

  await test.step('dashboard shows counts', async () => {
    await page.getByRole('link', { name: 'Admin' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.locator('.stats')).toContainText('Active products');
  });

  await test.step('add a product with two sizes, then upload its image', async () => {
    await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Products' }).click();
    await page.getByRole('link', { name: 'Add product' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Al-Ramtha Home Shirt 2026/27');
    await page.getByLabel('Club').fill('Al-Ramtha');
    await page.getByLabel('Season').fill('2026/27');
    await page.getByLabel('Price (JOD)').fill('42.50');
    await page.getByLabel('Stock').first().fill('7');
    await page.getByRole('button', { name: 'Add a size' }).click();
    await page.getByLabel('Stock').nth(1).fill('3');
    await page.getByRole('button', { name: 'Add product' }).click();
    await expect(page.getByText('Product added: Al-Ramtha Home Shirt 2026/27')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Image' })).toBeVisible();

    await page.getByLabel('Upload PNG, JPEG or WEBP, up to 2 MB').setInputFiles({ name: 'ramtha.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('button', { name: 'Upload image' }).click();
    await expect(page.getByText('Image uploaded')).toBeVisible();

    // A script disguised as an image is refused by its content, not its name.
    await page.getByLabel('Upload PNG, JPEG or WEBP, up to 2 MB').setInputFiles({ name: 'shell.png', mimeType: 'image/png', buffer: Buffer.from('<?php echo 1; ?>') });
    await page.getByRole('button', { name: 'Upload image' }).click();
    await expect(page.getByText('Only PNG, JPEG or WEBP images are allowed')).toBeVisible();
  });

  await test.step('saving the form after a sale does not bring the sold stock back', async () => {
    // A customer buys the whole M size (stock 7 -> 0) while this edit form is open.
    await query(
      "UPDATE product_variants v JOIN products p ON p.id = v.product_id SET v.stock = 0 WHERE p.name = ? AND v.size = 'M'",
      ['Al-Ramtha Home Shirt 2026/27']
    );
    await page.getByLabel('Price (JOD)').fill('45.00');
    await page.getByRole('button', { name: 'Save product' }).click();
    await expect(page.getByText('Product saved: Al-Ramtha Home Shirt 2026/27')).toBeVisible();
    const [m] = await query(
      "SELECT v.stock FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.name = ? AND v.size = 'M'",
      ['Al-Ramtha Home Shirt 2026/27']
    );
    expect(m.stock).toBe(0);
    // The form now shows the live stock it saved (sizes come back in size order: XS 3, M 0).
    expect(await page.getByLabel('Stock').evaluateAll((els) => els.map((e) => e.value))).toEqual(['3', '0']);
  });

  await test.step('the new product is in the shop', async () => {
    await page.goto('/shop?q=Ramtha');
    await expect(page.locator('.card__name')).toHaveText(['Al-Ramtha Home Shirt 2026/27']);
    await expect(page.locator('.card__price')).toHaveText('45.000 JOD');
  });

  await test.step('Review Focus 4: deactivating a user ends their live session', async () => {
    const other = await browser.newContext({ ignoreHTTPSErrors: true });
    const victim = await other.newPage();
    await loginViaForm(victim, TARGET);

    await page.goto('/admin/users');
    const row = page.getByRole('row', { name: new RegExp(TARGET.email) });
    await row.getByRole('button', { name: 'Deactivate' }).click();
    await expect(page.getByText(`Deactivated ${TARGET.email}`)).toBeVisible();
    await expect(row.getByText('Deactivated', { exact: true })).toBeVisible();

    await victim.goto('/orders');
    await expect(victim).toHaveURL(/\/login\?next=%2Forders/);
    await other.close();

    // The admin cannot deactivate themselves (no button on their own row).
    await expect(page.getByRole('row', { name: new RegExp(ADMIN.email) }).getByText('You')).toBeVisible();
  });

  await test.step('both actions are in the security logs', async () => {
    await page.goto('/admin/logs');
    await page.getByLabel('Event').selectOption('ADMIN_ACTION');
    await expect(page).toHaveURL(/type=ADMIN_ACTION/);
    await expect(page.locator('.logs tbody tr').first()).toContainText('user.update');
    await expect(page.locator('.logs')).toContainText('product.create');
    await expect(page.locator('.logs')).toContainText('product.image');
  });

  await test.step('outbox shows hostile email HTML as inert text', async () => {
    await page.goto('/admin/outbox');
    const mail = page.locator('.outbox__mail', { hasText: 'Hostile mail' });
    await expect(mail).toContainText('Hello');
    await expect(mail.locator('a')).toHaveCount(0);
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    // A verification email offers its https link as a real, clickable link.
    await expect(page.locator('.outbox__link').first()).toHaveAttribute('href', /^https:\/\/.*verify-email\?token=/);
  });

  expect(problems).toEqual([]);
});

test('a normal user cannot reach the admin console (UI redirect + server 403 logged)', async ({ page }) => {
  await loginViaForm(page, USER);
  await page.goto('/admin/users');
  await expect(page).toHaveURL(/^https:\/\/localhost:5174\/$/);
  const status = await page.evaluate(async () => (await fetch('/api/admin/users', { credentials: 'same-origin' })).status);
  expect(status).toBe(403);
  const rows = await query(
    "SELECT l.id FROM security_logs l JOIN users u ON u.id = l.user_id WHERE l.event_type = 'ACCESS_DENIED' AND u.email = ?",
    [USER.email]
  );
  expect(rows.length).toBeGreaterThan(0);
});
