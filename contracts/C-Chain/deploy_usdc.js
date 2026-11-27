/**
 * VeriFlow — deploy the USDC stack (MockUSDC + InvoiceRegistry + InvoiceVaultUSDC)
 * to Avalanche Fuji. This is the ERC-20 variant of the vault (real stablecoin
 * flow: approve + transferFrom) and is independent of the native-AVAX vault.
 *
 * Usage (from contracts/C-Chain), after `npm install`:
 *   put a funded Fuji key in contracts/C-Chain/deployer.key, then:
 *   node deploy_usdc.js
 *
 * Mints 1,000,000 mUSDC to the deployer for testing and prints the addresses.
 */
const fs = require('fs');
const path = require('path');
const solc = require('solc');
const { ethers } = require('ethers');

const RPC_URL = process.env.FUJI_RPC || 'https://api.avax-test.network/ext/bc/C/rpc';
const readSol = (name) => fs.readFileSync(path.join(__dirname, 'contracts', name), 'utf8');

function compile() {
  const input = {
    language: 'Solidity',
    sources: {
      'InvoiceRegistry.sol': { content: readSol('InvoiceRegistry.sol') },
      'MockUSDC.sol': { content: readSol('MockUSDC.sol') },
      'InvoiceVaultUSDC.sol': { content: readSol('InvoiceVaultUSDC.sol') },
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

async function deploy(wallet, art, args = []) {
  const f = new ethers.ContractFactory(art.abi, art.evm.bytecode.object, wallet);
  const c = await f.deploy(...args);
  await c.waitForDeployment();
  return c;
}

async function main() {
  console.log('Compiling VeriFlow USDC stack with solc', solc.version());
  const c = compile();
  const registryArt = c['InvoiceRegistry.sol'].InvoiceRegistry;
  const usdcArt = c['MockUSDC.sol'].MockUSDC;
  const vaultArt = c['InvoiceVaultUSDC.sol'].InvoiceVaultUSDC;

  let key = process.env.PRIVATE_KEY;
  if (!key) {
    try {
      key = fs.readFileSync(path.join(__dirname, 'deployer.key'), 'utf8').trim();
    } catch (e) {
      /* handled below */
    }
  }
  if (!key) {
    console.error('\nNo deployer key. Put a funded Fuji key in contracts/C-Chain/deployer.key, then re-run.\n');
    process.exit(1);
  }
  if (!key.startsWith('0x')) key = '0x' + key;

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const wallet = new ethers.Wallet(key, provider);
  const balance = await provider.getBalance(wallet.address);
  console.log(`Deployer: ${wallet.address}`);
  console.log(`Balance:  ${ethers.formatEther(balance)} AVAX`);
  if (balance === 0n) {
    console.error('Deployer has 0 AVAX. Fund it at https://core.app/tools/testnet-faucet/');
    process.exit(1);
  }

  console.log('\nDeploying MockUSDC...');
  const usdc = await deploy(wallet, usdcArt);
  const usdcAddr = await usdc.getAddress();
  console.log('  MockUSDC (mUSDC):   ', usdcAddr);

  console.log('Deploying InvoiceRegistry...');
  const registry = await deploy(wallet, registryArt);
  const registryAddr = await registry.getAddress();
  console.log('  InvoiceRegistry:    ', registryAddr);

  console.log('Deploying InvoiceVaultUSDC...');
  const vault = await deploy(wallet, vaultArt, [registryAddr, usdcAddr]);
  const vaultAddr = await vault.getAddress();
  console.log('  InvoiceVaultUSDC:   ', vaultAddr);

  console.log('Authorizing vault on registry (setVault)...');
  await (await registry.setVault(vaultAddr)).wait();

  console.log('Minting 1,000,000 mUSDC to the deployer for testing...');
  await (await usdc.mint(wallet.address, 1_000_000n * 1_000_000n)).wait(); // 6 decimals

  console.log('\nDone. Add these to frontend/.env.local then restart the dev server:');
  console.log(`  NEXT_PUBLIC_REGISTRY_ADDRESS=${registryAddr}`);
  console.log(`  NEXT_PUBLIC_USDC_ADDRESS=${usdcAddr}`);
  console.log(`  NEXT_PUBLIC_USDC_VAULT_ADDRESS=${vaultAddr}`);
  console.log(`\nExplorer (USDC token): https://testnet.snowtrace.io/address/${usdcAddr}`);
  console.log(`Explorer (USDC vault): https://testnet.snowtrace.io/address/${vaultAddr}`);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
