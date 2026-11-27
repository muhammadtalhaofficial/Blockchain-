const { test, expect } = require('@playwright/test');
const { registerUser } = require('./helpers');

test.describe('Marketplace & subnet', () => {
  test('marketplace tab renders with the lockup messaging', async ({ page }) => {
    await registerUser(page, 'investor');
    await page.getByRole('button', { name: 'Marketplace' }).click();
    await expect(page.getByText('Invoice-Token Secondary Market')).toBeVisible();
    await expect(page.getByText(/lockup enforced/i)).toBeVisible();
  });

  test('subnet section shows the validator set', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Subnet', exact: true }).click();
    await expect(page.getByText('P-Chain AI Validator Subnet')).toBeVisible();
    await expect(page.getByText('Lumino Prime')).toBeVisible();
    await expect(page.getByText(/simulated|live P-Chain/i)).toBeVisible();
  });
});
