const { expect } = require('chai');
const { ethers } = require('hardhat');
const { loadFixture } = require('@nomicfoundation/hardhat-network-helpers');

const HASH = ethers.id('invoice-mkt-1');
const TAXID = ethers.id('taxid-m1');
const AMOUNT = ethers.parseEther('5');
const DUE = Math.floor(Date.now() / 1000) + 30 * 86400;
const PRICE = ethers.parseEther('4');
const FEE_BPS = 50; // 0.5%

async function deployFixture() {
  const [owner, issuer, buyer, feeAccount, other] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory('InvoiceRegistry');
  const registry = await Registry.deploy();
  const Vault = await ethers.getContractFactory('InvoiceVault');
  const vault = await Vault.deploy(await registry.getAddress());
  await registry.setVault(await vault.getAddress());
  const Market = await ethers.getContractFactory('InvoiceMarketplace');
  const market = await Market.deploy(await registry.getAddress(), feeAccount.address, FEE_BPS);

  // Register + fund so the token is tradable (status Funded, holder = issuer).
  await registry.connect(issuer).registerInvoice(HASH, TAXID, AMOUNT, DUE, 1);
  await vault.connect(buyer).depositLiquidity({ value: ethers.parseEther('10') });
  await vault.fundInvoice(HASH);
  return { registry, vault, market, owner, issuer, buyer, feeAccount, other };
}

describe('InvoiceMarketplace', function () {
  it('lets the funded-token holder list, and rejects non-holders', async function () {
    const { market, issuer, other } = await loadFixture(deployFixture);
    await expect(market.connect(other).list(HASH, PRICE)).to.be.revertedWith('VeriFlow: not token holder');
    await expect(market.connect(issuer).list(HASH, PRICE))
      .to.emit(market, 'Listed')
      .withArgs(1, HASH, issuer.address, PRICE);
    await expect(market.connect(issuer).list(HASH, PRICE)).to.be.revertedWith('VeriFlow: already listed');
  });

  it('enforces the lockup rule (only Funded trades)', async function () {
    const { registry, market, issuer } = await loadFixture(deployFixture);
    const h2 = ethers.id('not-funded');
    await registry.connect(issuer).registerInvoice(h2, TAXID, AMOUNT, DUE, 1); // Approved, not Funded
    await expect(market.connect(issuer).list(h2, PRICE)).to.be.revertedWith(
      'VeriFlow: token locked (not Funded)'
    );
  });

  it('settles a buy: pays seller minus fee, transfers holder, refunds overpay', async function () {
    const { market, issuer, buyer, feeAccount } = await loadFixture(deployFixture);
    await market.connect(issuer).list(HASH, PRICE);

    const fee = (PRICE * BigInt(FEE_BPS)) / 10000n; // 0.02 ETH
    await expect(
      market.connect(buyer).buy(1, { value: ethers.parseEther('5') }) // overpays by 1
    ).to.changeEtherBalances([issuer, feeAccount], [PRICE - fee, fee]);

    expect(await market.tokenHolder(HASH)).to.equal(buyer.address);
    const listing = await market.listings(1);
    expect(listing.status).to.equal(1); // Sold
    expect(listing.buyer).to.equal(buyer.address);
  });

  it('rejects buying your own listing and re-buying a sold one', async function () {
    const { market, issuer, buyer } = await loadFixture(deployFixture);
    await market.connect(issuer).list(HASH, PRICE);
    await expect(market.connect(issuer).buy(1, { value: PRICE })).to.be.revertedWith(
      'VeriFlow: cannot buy own listing'
    );
    await market.connect(buyer).buy(1, { value: PRICE });
    await expect(market.connect(buyer).buy(1, { value: PRICE })).to.be.revertedWith(
      'VeriFlow: listing unavailable'
    );
  });

  it('rejects underpayment', async function () {
    const { market, issuer, buyer } = await loadFixture(deployFixture);
    await market.connect(issuer).list(HASH, PRICE);
    await expect(
      market.connect(buyer).buy(1, { value: ethers.parseEther('1') })
    ).to.be.revertedWith('VeriFlow: insufficient payment');
  });

  it('lets the seller cancel an open listing', async function () {
    const { market, issuer, buyer } = await loadFixture(deployFixture);
    await market.connect(issuer).list(HASH, PRICE);
    await expect(market.connect(buyer).cancel(1)).to.be.revertedWith('VeriFlow: not seller');
    await expect(market.connect(issuer).cancel(1)).to.emit(market, 'Cancelled').withArgs(1);
    // Cancelled frees the token to be relisted.
    await expect(market.connect(issuer).list(HASH, PRICE)).to.emit(market, 'Listed');
  });

  it('only owner can change the fee', async function () {
    const { market, owner, other } = await loadFixture(deployFixture);
    await expect(market.connect(other).setFee(100, other.address)).to.be.revertedWith('VeriFlow: not owner');
    await market.connect(owner).setFee(100, other.address);
    expect(await market.feeBps()).to.equal(100);
  });
});
