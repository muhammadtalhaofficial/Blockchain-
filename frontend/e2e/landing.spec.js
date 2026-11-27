const { test, expect } = require('@playwright/test');

test.describe('Landing page', () => {
  test('renders the hero, brand, and primary CTAs', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Verified receivables/ })).toBeVisible();
    await expect(page.locator('nav').getByText('VeriFlow').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enter App' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Beldex Privacy', exact: true })).toBeVisible();
  });

  test('navbar exposes the main sections', async ({ page }) => {
    await page.goto('/');
    for (const link of ['Protocol', 'Chains', 'Subnet', 'Vaults']) {
      await expect(page.getByRole('link', { name: link, exact: true })).toBeVisible();
    }
  });
});
