const { expect } = require('chai');
const { ethers } = require('hardhat');

const HASH = ethers.id('invoice-1');
const TAXID = ethers.id('taxid-1');
const AMOUNT = ethers.parseEther('5');
const DUE = Math.floor(Date.now() / 1000) + 30 * 86400;

describe('InvoiceRegistry', function () {
  let registry, owner, issuer, other;

  beforeEach(async function () {
    [owner, issuer, other] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory('InvoiceRegistry');
    registry = await Registry.deploy();
  });

  it('registers an invoice as Approved and emits', async function () {
    await expect(registry.connect(issuer).registerInvoice(HASH, TAXID, AMOUNT, DUE, 1))
      .to.emit(registry, 'InvoiceRegistered')
      .withArgs(HASH, issuer.address, AMOUNT, 1);
    const inv = await registry.getInvoice(HASH);
    expect(inv.issuer).to.equal(issuer.address);
    expect(inv.status).to.equal(1); // Approved
  });

  it('rejects a duplicate invoice hash', async function () {
    await registry.registerInvoice(HASH, TAXID, AMOUNT, DUE, 1);
    await expect(registry.registerInvoice(HASH, TAXID, AMOUNT, DUE, 1)).to.be.revertedWith(
      'VeriFlow: Invoice hash already registered (Duplicate detected!)'
    );
  });

  it('rejects zero amount and invalid credit grades', async function () {
    await expect(registry.registerInvoice(HASH, TAXID, 0, DUE, 1)).to.be.revertedWith(
      'VeriFlow: Amount must be greater than zero'
    );
    await expect(registry.registerInvoice(HASH, TAXID, AMOUNT, DUE, 0)).to.be.revertedWith(
      'VeriFlow: Invalid credit score grade'
    );
    await expect(registry.registerInvoice(HASH, TAXID, AMOUNT, DUE, 5)).to.be.revertedWith(
      'VeriFlow: Invalid credit score grade'
    );
  });

  it('getInvoice reverts for an unknown hash', async function () {
    await expect(registry.getInvoice(ethers.id('nope'))).to.be.revertedWith(
      'VeriFlow: Invoice does not exist'
    );
  });

  it('only owner can set the vault', async function () {
    await expect(registry.connect(other).setVault(other.address)).to.be.revertedWith(
      'VeriFlow: Caller is not owner'
    );
    await expect(registry.setVault(other.address)).to.emit(registry, 'VaultSet').withArgs(other.address);
  });

  it('updateStatus is restricted to owner or vault', async function () {
    await registry.registerInvoice(HASH, TAXID, AMOUNT, DUE, 1);
    await expect(registry.connect(other).updateStatus(HASH, 2)).to.be.revertedWith(
      'VeriFlow: Not authorized to update status'
    );
    // Owner can.
    await registry.updateStatus(HASH, 2);
    expect((await registry.getInvoice(HASH)).status).to.equal(2); // Funded
    // Authorized vault can.
    await registry.setVault(other.address);
    await registry.connect(other).updateStatus(HASH, 3);
    expect((await registry.getInvoice(HASH)).status).to.equal(3); // Repaid
  });
});
