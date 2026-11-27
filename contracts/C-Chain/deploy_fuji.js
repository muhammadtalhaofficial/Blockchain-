/**
 * VeriFlow — compile & deploy InvoiceRegistry + InvoiceVault to Avalanche Fuji.
 *
 * Usage (from contracts/C-Chain):
 *   npm install            # installs ethers + solc (see package.json)
 *   PRIVATE_KEY=0x<your funded Fuji testnet key> node deploy_fuji.js
 *
 * Get test AVAX for the deployer first: https://core.app/tools/testnet-faucet/
 * After it prints the InvoiceVault address, put it in frontend/.env.local as
 *   NEXT_PUBLIC_VAULT_ADDRESS=0x...
 * and restart `npm run dev` — the Investor Pool then does real on-chain deposits.
 */
const fs = require('fs');
const path = require('path');
const solc = require('solc');
const { ethers } = require('ethers');

const RPC_URL = process.env.FUJI_RPC || 'https://api.avax-test.network/ext/bc/C/rpc';

function readSol(name) {
  return fs.readFileSync(path.join(__dirname, 'contracts', name), 'utf8');
}

function compile() {
  const input = {
    language: 'Solidity',
    sources: {
      'InvoiceRegistry.sol': { content: readSol('InvoiceRegistry.sol') },
      'InvoiceVault.sol': { content: readSol('InvoiceVault.sol') },
      'InvoiceMarketplace.sol': { content: readSol('InvoiceMarketplace.sol') },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  };
  const findImports = (p) => {
    try {
      return { contents: readSol(path.basename(p)) };
    } catch (e) {
      return { error: `File not found: ${p}` };
    }
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
  const fatal = (out.errors || []).filter((e) => e.severity === 'error');
  if (fatal.length) {
    fatal.forEach((e) => console.error(e.formattedMessage));
    throw new Error('Solidity compilation failed');
  }
  return out.contracts;
}

async function deployContract(wallet, artifact, args = []) {
  const factory = new ethers.ContractFactory(artifact.abi, artifact.evm.bytecode.object, wallet);
  const contract = await factory.deploy(...args);
  await contract.waitForDeployment();
  return contract.getAddress();
}

async function main() {
  console.log('Compiling VeriFlow contracts with solc', solc.version());
  const contracts = compile();
  const registryArt = contracts['InvoiceRegistry.sol'].InvoiceRegistry;
  const vaultArt = contracts['InvoiceVault.sol'].InvoiceVault;
  const marketArt = contracts['InvoiceMarketplace.sol'].InvoiceMarketplace;

  // Key source: PRIVATE_KEY env var, else a local `deployer.key` file (gitignored).
  let privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    try {
      privateKey = fs.readFileSync(path.join(__dirname, 'deployer.key'), 'utf8').trim();
    } catch (e) {
      /* no file — handled below */
    }
  }
  if (!privateKey) {
    console.error('\nNo deployer key found. Do one of these, then re-run `node deploy_fuji.js`:');
    console.error('  • paste your funded Fuji key into contracts/C-Chain/deployer.key, OR');
    console.error('  • set the PRIVATE_KEY environment variable.\n');
    process.exit(1);
  }
  privateKey = privateKey.trim();
  if (!privateKey.startsWith('0x')) privateKey = '0x' + privateKey;

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const wallet = new ethers.Wallet(privateKey, provider);
  const balance = await provider.getBalance(wallet.address);
  console.log(`Deployer: ${wallet.address}`);
  console.log(`Balance:  ${ethers.formatEther(balance)} AVAX`);
  if (balance === 0n) {
    console.error('Deployer has 0 AVAX. Fund it at https://core.app/tools/testnet-faucet/');
    process.exit(1);
  }

  console.log('\nDeploying InvoiceRegistry...');
  const registryAddr = await deployContract(wallet, registryArt);
  console.log('  InvoiceRegistry:', registryAddr);

  console.log('Deploying InvoiceVault...');
  const vaultAddr = await deployContract(wallet, vaultArt, [registryAddr]);
  console.log('  InvoiceVault:   ', vaultAddr);

  // Authorize the vault to drive invoice status transitions in the registry.
  console.log('Authorizing vault on registry (setVault)...');
  const registry = new ethers.Contract(registryAddr, registryArt.abi, wallet);
  await (await registry.setVault(vaultAddr)).wait();
  console.log('  registry.vault set.');

  console.log('Deploying InvoiceMarketplace...');
  // feeRecipient = deployer, 0.5% protocol fee (50 bps).
  const marketAddr = await deployContract(wallet, marketArt, [registryAddr, wallet.address, 50]);
  console.log('  InvoiceMarketplace:', marketAddr);

  console.log('\nDone. Add these to frontend/.env.local then restart the dev server:');
  console.log(`  NEXT_PUBLIC_REGISTRY_ADDRESS=${registryAddr}`);
  console.log(`  NEXT_PUBLIC_VAULT_ADDRESS=${vaultAddr}`);
  console.log(`  NEXT_PUBLIC_MARKETPLACE_ADDRESS=${marketAddr}`);
  console.log(`\nExplorer (registry):    https://testnet.snowtrace.io/address/${registryAddr}`);
  console.log(`Explorer (vault):       https://testnet.snowtrace.io/address/${vaultAddr}`);
  console.log(`Explorer (marketplace): https://testnet.snowtrace.io/address/${marketAddr}`);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
