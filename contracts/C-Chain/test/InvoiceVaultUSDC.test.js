const { expect } = require('chai');
const { ethers } = require('hardhat');
const { loadFixture } = require('@nomicfoundation/hardhat-network-helpers');

const USDC = (n) => ethers.parseUnits(String(n), 6); // 6-decimal USDC base units
const HASH = ethers.id('invoice-usdc-1');
const TAXID = ethers.id('taxid-u1');
const AMOUNT = USDC(5000); // $5,000 invoice
const DUE = Math.floor(Date.now() / 1000) + 30 * 86400;

async function deployFixture() {
  const [owner, issuer, lp1, lp2, repayer] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory('InvoiceRegistry');
  const registry = await Registry.deploy();
  const USDCToken = await ethers.getContractFactory('MockUSDC');
  const usdc = await USDCToken.deploy();
  const Vault = await ethers.getContractFactory('InvoiceVaultUSDC');
  const vault = await Vault.deploy(await registry.getAddress(), await usdc.getAddress());
  await registry.setVault(await vault.getAddress());
  await registry.connect(issuer).registerInvoice(HASH, TAXID, AMOUNT, DUE, 1);

  // Fund test wallets with mock USDC.
  for (const s of [lp1, lp2, repayer]) await usdc.mint(s.address, USDC(50000));
  return { registry, usdc, vault, owner, issuer, lp1, lp2, repayer };
}

async function depositAs(usdc, vault, lp, amount) {
  await usdc.connect(lp).approve(await vault.getAddress(), amount);
  await vault.connect(lp).depositLiquidity(amount);
}

describe('InvoiceVaultUSDC', function () {
  it('deposits USDC via approve + transferFrom', async function () {
    const { usdc, vault, lp1 } = await loadFixture(deployFixture);
    await usdc.connect(lp1).approve(await vault.getAddress(), USDC(10000));
    await expect(vault.connect(lp1).depositLiquidity(USDC(10000)))
      .to.changeTokenBalances(usdc, [lp1, vault], [-USDC(10000), USDC(10000)]);
    expect(await vault.providerBalances(lp1.address)).to.equal(USDC(10000));
    expect(await vault.totalShares()).to.equal(USDC(10000));
  });

  it('reverts a deposit without allowance', async function () {
    const { vault, lp1 } = await loadFixture(deployFixture);
    await expect(vault.connect(lp1).depositLiquidity(USDC(100))).to.be.reverted;
  });

  it('withdraws USDC back to the provider', async function () {
    const { usdc, vault, lp1 } = await loadFixture(deployFixture);
    await depositAs(usdc, vault, lp1, USDC(10000));
    await expect(vault.connect(lp1).withdrawLiquidity(USDC(4000)))
      .to.changeTokenBalances(usdc, [vault, lp1], [-USDC(4000), USDC(4000)]);
  });

  it('funds an approved invoice to the issuer in USDC (owner only)', async function () {
    const { usdc, vault, registry, issuer, lp1 } = await loadFixture(deployFixture);
    await depositAs(usdc, vault, lp1, USDC(10000));
    await expect(vault.connect(lp1).fundInvoice(HASH)).to.be.revertedWith('VeriFlow: Caller is not owner');
    await expect(vault.fundInvoice(HASH)).to.changeTokenBalance(usdc, issuer, AMOUNT);
    expect((await registry.getInvoice(HASH)).status).to.equal(2); // Funded
  });

  it('repays with interest and lets the LP claim the FULL interest in USDC', async function () {
    const { usdc, vault, lp1, repayer } = await loadFixture(deployFixture);
    await depositAs(usdc, vault, lp1, USDC(10000));
    await vault.fundInvoice(HASH);

    const interest = USDC(50); // $50 interest
    const repayAmount = AMOUNT + interest;
    await usdc.connect(repayer).approve(await vault.getAddress(), repayAmount);
    await vault.connect(repayer).repayInvoice(HASH, repayAmount);

    expect(await vault.pendingYield(lp1.address)).to.equal(interest);
    await expect(vault.connect(lp1).claimYield()).to.changeTokenBalance(usdc, lp1, interest);
    expect(await vault.pendingYield(lp1.address)).to.equal(0);
  });

  it('splits yield pro-rata between two USDC providers', async function () {
    const { usdc, vault, lp1, lp2, repayer } = await loadFixture(deployFixture);
    await depositAs(usdc, vault, lp1, USDC(30000)); // 75%
    await depositAs(usdc, vault, lp2, USDC(10000)); // 25%
    await vault.fundInvoice(HASH);

    const interest = USDC(40);
    await usdc.connect(repayer).approve(await vault.getAddress(), AMOUNT + interest);
    await vault.connect(repayer).repayInvoice(HASH, AMOUNT + interest);

    expect(await vault.pendingYield(lp1.address)).to.equal(USDC(30)); // 75%
    expect(await vault.pendingYield(lp2.address)).to.equal(USDC(10)); // 25%
  });

  it('rejects underpaid repayment', async function () {
    const { usdc, vault, lp1, repayer } = await loadFixture(deployFixture);
    await depositAs(usdc, vault, lp1, USDC(10000));
    await vault.fundInvoice(HASH);
    await usdc.connect(repayer).approve(await vault.getAddress(), USDC(100));
    await expect(vault.connect(repayer).repayInvoice(HASH, USDC(100))).to.be.revertedWith(
      'VeriFlow: Insufficient repayment amount'
    );
  });
});
