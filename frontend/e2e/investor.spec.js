const { test, expect } = require('@playwright/test');
const { registerUser } = require('./helpers');

test.describe('Investor vaults', () => {
  test('deposits liquidity and shows the position', async ({ page }) => {
    await registerUser(page, 'investor');

    await page.getByRole('button', { name: 'Investor Vaults' }).click();
    await expect(page.getByText('USDC Liquidity & Real-Yield Pool')).toBeVisible();

    await page.getByRole('button', { name: /Deposit USDC/ }).click();
    await expect(page.getByText('Pool updated.')).toBeVisible();
    await expect(page.getByText('Your Position')).toBeVisible();
    // Position tiles present after the deposit.
    await expect(page.getByText('Claimable')).toBeVisible();
  });
});
