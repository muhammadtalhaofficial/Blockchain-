const { expect } = require('chai');
const { ethers } = require('hardhat');
const { loadFixture } = require('@nomicfoundation/hardhat-network-helpers');

const HASH = ethers.id('invoice-vault-1');
const TAXID = ethers.id('taxid-v1');
const AMOUNT = ethers.parseEther('5');
const DUE = Math.floor(Date.now() / 1000) + 30 * 86400;

async function deployFixture() {
  const [owner, issuer, lp1, lp2, repayer] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory('InvoiceRegistry');
  const registry = await Registry.deploy();
  const Vault = await ethers.getContractFactory('InvoiceVault');
  const vault = await Vault.deploy(await registry.getAddress());
  await registry.setVault(await vault.getAddress());
  // Issuer registers an approved invoice.
  await registry.connect(issuer).registerInvoice(HASH, TAXID, AMOUNT, DUE, 1);
  return { registry, vault, owner, issuer, lp1, lp2, repayer };
}

describe('InvoiceVault', function () {
  it('tracks deposits and withdrawals', async function () {
    const { vault, lp1 } = await loadFixture(deployFixture);
    await expect(vault.connect(lp1).depositLiquidity({ value: ethers.parseEther('10') }))
      .to.emit(vault, 'LiquidityDeposited')
      .withArgs(lp1.address, ethers.parseEther('10'));
    expect(await vault.providerBalances(lp1.address)).to.equal(ethers.parseEther('10'));
    expect(await vault.totalShares()).to.equal(ethers.parseEther('10'));

    await vault.connect(lp1).withdrawLiquidity(ethers.parseEther('4'));
    expect(await vault.providerBalances(lp1.address)).to.equal(ethers.parseEther('6'));
    await expect(
      vault.connect(lp1).withdrawLiquidity(ethers.parseEther('100'))
    ).to.be.revertedWith('VeriFlow: Insufficient provider balance');
  });

  it('funds an approved invoice to the issuer (owner only)', async function () {
    const { vault, registry, issuer, lp1 } = await loadFixture(deployFixture);
    await vault.connect(lp1).depositLiquidity({ value: ethers.parseEther('10') });

    await expect(vault.connect(lp1).fundInvoice(HASH)).to.be.revertedWith('VeriFlow: Caller is not owner');

    await expect(vault.fundInvoice(HASH)).to.changeEtherBalance(issuer, AMOUNT);
    expect(await vault.fundedInvoiceAmounts(HASH)).to.equal(AMOUNT);
    expect((await registry.getInvoice(HASH)).status).to.equal(2); // Funded
  });

  it('repays with interest and lets the LP claim the FULL interest', async function () {
    const { vault, issuer, lp1, repayer } = await loadFixture(deployFixture);
    await vault.connect(lp1).depositLiquidity({ value: ethers.parseEther('10') });
    await vault.fundInvoice(HASH);

    const interest = ethers.parseEther('0.5');
    await vault.connect(repayer).repayInvoice(HASH, { value: AMOUNT + interest });

    // Single LP accrues the entire interest (fixed accumulator denominator).
    expect(await vault.pendingYield(lp1.address)).to.equal(interest);

    await expect(vault.connect(lp1).claimYield()).to.changeEtherBalance(lp1, interest);
    expect(await vault.pendingYield(lp1.address)).to.equal(0);
    await expect(vault.connect(lp1).claimYield()).to.be.revertedWith('VeriFlow: No yield to claim');
  });

  it('splits yield pro-rata between two providers', async function () {
    const { vault, lp1, lp2, repayer } = await loadFixture(deployFixture);
    await vault.connect(lp1).depositLiquidity({ value: ethers.parseEther('30') }); // 75%
    await vault.connect(lp2).depositLiquidity({ value: ethers.parseEther('10') }); // 25%
    await vault.fundInvoice(HASH);

    const interest = ethers.parseEther('4');
    await vault.connect(repayer).repayInvoice(HASH, { value: AMOUNT + interest });

    expect(await vault.pendingYield(lp1.address)).to.equal(ethers.parseEther('3')); // 75%
    expect(await vault.pendingYield(lp2.address)).to.equal(ethers.parseEther('1')); // 25%
  });

  it('rejects underpaid repayment and double repayment', async function () {
    const { vault, lp1, repayer } = await loadFixture(deployFixture);
    await vault.connect(lp1).depositLiquidity({ value: ethers.parseEther('10') });
    await vault.fundInvoice(HASH);
    await expect(
      vault.connect(repayer).repayInvoice(HASH, { value: ethers.parseEther('1') })
    ).to.be.revertedWith('VeriFlow: Insufficient repayment amount');
    await vault.connect(repayer).repayInvoice(HASH, { value: AMOUNT });
    await expect(
      vault.connect(repayer).repayInvoice(HASH, { value: AMOUNT })
    ).to.be.revertedWith('VeriFlow: Invoice not funded or already repaid');
  });

  it('admin can force-settle a funded invoice', async function () {
    const { vault, registry, lp1 } = await loadFixture(deployFixture);
    await vault.connect(lp1).depositLiquidity({ value: ethers.parseEther('10') });
    await vault.fundInvoice(HASH);
    await expect(vault.forceSettleInvoice(HASH)).to.emit(vault, 'InvoiceForceSettled');
    expect(await vault.fundedInvoiceAmounts(HASH)).to.equal(0);
    expect((await registry.getInvoice(HASH)).status).to.equal(3); // Repaid
  });
});
