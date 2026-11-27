const { test, expect } = require('@playwright/test');
const { registerUser, uniqueEmail } = require('./helpers');

test.describe('Authentication', () => {
  test('registers a new investor and shows the signed-in chip', async ({ page }) => {
    await registerUser(page, 'investor');
    await expect(page.locator('nav').getByText('investor')).toBeVisible();
    await expect(page.locator('nav').getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  });

  test('shows an error on invalid credentials', async ({ page }) => {
    await page.goto('/');
    await page.locator('nav').getByRole('button', { name: 'Sign in' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder('Email').fill(uniqueEmail());
    await dialog.getByPlaceholder(/Password/).fill('wrong-password');
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog.getByText(/INVALID_CREDENTIALS|failed/i)).toBeVisible();
  });

  test('signs out through the account modal', async ({ page }) => {
    await registerUser(page, 'business');
    await page.locator('nav').getByText('business').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Account & security')).toBeVisible();
    await dialog.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.locator('nav').getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('opens the forgot-password flow', async ({ page }) => {
    await page.goto('/');
    await page.locator('nav').getByRole('button', { name: 'Sign in' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Forgot password?' }).click();
    await expect(dialog.getByRole('button', { name: 'Send reset code' })).toBeVisible();
    await dialog.getByPlaceholder('Email').fill(uniqueEmail());
    await dialog.getByRole('button', { name: 'Send reset code' }).click();
    await expect(dialog.getByPlaceholder('Reset code')).toBeVisible();
  });
});
