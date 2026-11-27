const { expect } = require('@playwright/test');

let counter = 0;

/** A unique email per test run so registration never collides. */
function uniqueEmail(prefix = 'e2e') {
  counter += 1;
  return `${prefix}_${Date.now()}_${counter}@test.com`;
}

/** Register a fresh account through the UI and wait for the signed-in state. */
async function registerUser(page, role = 'investor', email = uniqueEmail()) {
  await page.goto('/');
  // Open the auth modal from the navbar and scope interactions to the dialog.
  await page.locator('nav').getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Create one' }).click();
  await dialog.getByRole('button', { name: role === 'investor' ? 'Investor' : 'Business', exact: true }).click();
  await dialog.getByPlaceholder('Full name').fill('E2E User');
  await dialog.getByPlaceholder('Email').fill(email);
  await dialog.getByPlaceholder(/Password/).fill('password123');
  await dialog.getByRole('button', { name: 'Create account' }).click();
  // The notification bell only renders when signed in.
  await expect(page.getByLabel(/Notifications/)).toBeVisible();
  return email;
}

module.exports = { uniqueEmail, registerUser };
