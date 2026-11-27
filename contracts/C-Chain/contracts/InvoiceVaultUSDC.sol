// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./InvoiceRegistry.sol";

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/**
 * @title InvoiceVaultUSDC
 * @dev Liquidity vault denominated in an ERC-20 stablecoin (USDC) instead of
 *      native AVAX. Liquidity providers `approve` then `depositLiquidity`;
 *      withdrawals, yield claims, funding and repayment all move USDC via
 *      transfer / transferFrom. Yield uses the same O(1) accumulator as the
 *      native vault (divided by staked shares so LPs receive the full interest).
 */
contract InvoiceVaultUSDC {
    address public owner;
    InvoiceRegistry public registry;
    IERC20 public usdc;

    uint256 public totalPoolLiquidity;
    uint256 public totalShares;
    uint256 public totalFinancedAmount;

    uint256 private constant ACC_PRECISION = 1e18;
    uint256 public accYieldPerShare;
    uint256 public totalYieldDistributed;
    uint256 public totalYieldClaimed;

    mapping(address => uint256) public providerBalances;
    mapping(address => uint256) public yieldBalances;
    mapping(address => uint256) private rewardDebt;
    mapping(bytes32 => uint256) public fundedInvoiceAmounts;

    event LiquidityDeposited(address indexed provider, uint256 amount);
    event LiquidityWithdrawn(address indexed provider, uint256 amount);
    event InvoiceFunded(bytes32 indexed invoiceHash, address indexed borrower, uint256 amount);
    event InvoiceRepaid(bytes32 indexed invoiceHash, uint256 principal, uint256 interest);
    event YieldDistributed(uint256 interest, uint256 accYieldPerShare);
    event YieldClaimed(address indexed provider, uint256 amount);
    event InvoiceForceSettled(bytes32 indexed invoiceHash, address indexed admin);

    modifier onlyOwner() {
        require(msg.sender == owner, "VeriFlow: Caller is not owner");
        _;
    }

    constructor(address _registry, address _usdc) {
        owner = msg.sender;
        registry = InvoiceRegistry(_registry);
        usdc = IERC20(_usdc);
    }

    // ── Yield accounting (accumulator) ────────────────────────────────────
    function pendingYield(address _provider) public view returns (uint256) {
        uint256 accrued = (providerBalances[_provider] * accYieldPerShare) / ACC_PRECISION;
        return yieldBalances[_provider] + (accrued - rewardDebt[_provider]);
    }

    function _settle(address _provider) internal {
        uint256 accrued = (providerBalances[_provider] * accYieldPerShare) / ACC_PRECISION;
        uint256 owed = accrued - rewardDebt[_provider];
        if (owed > 0) yieldBalances[_provider] += owed;
        rewardDebt[_provider] = accrued;
    }

    // ── Liquidity (USDC) ──────────────────────────────────────────────────
    function depositLiquidity(uint256 _amount) external {
        require(_amount > 0, "VeriFlow: Must deposit positive amount");
        require(usdc.transferFrom(msg.sender, address(this), _amount), "VeriFlow: USDC transfer failed");
        _settle(msg.sender);
        providerBalances[msg.sender] += _amount;
        totalPoolLiquidity += _amount;
        totalShares += _amount;
        rewardDebt[msg.sender] = (providerBalances[msg.sender] * accYieldPerShare) / ACC_PRECISION;
        emit LiquidityDeposited(msg.sender, _amount);
    }

    function withdrawLiquidity(uint256 _amount) external {
        require(providerBalances[msg.sender] >= _amount, "VeriFlow: Insufficient provider balance");
        _settle(msg.sender);
        providerBalances[msg.sender] -= _amount;
        totalPoolLiquidity -= _amount;
        totalShares -= _amount;
        rewardDebt[msg.sender] = (providerBalances[msg.sender] * accYieldPerShare) / ACC_PRECISION;
        require(usdc.transfer(msg.sender, _amount), "VeriFlow: USDC transfer failed");
        emit LiquidityWithdrawn(msg.sender, _amount);
    }

    function claimYield() external returns (uint256) {
        _settle(msg.sender);
        uint256 amount = yieldBalances[msg.sender];
        require(amount > 0, "VeriFlow: No yield to claim");
        yieldBalances[msg.sender] = 0;
        totalYieldClaimed += amount;
        require(usdc.transfer(msg.sender, amount), "VeriFlow: USDC transfer failed");
        emit YieldClaimed(msg.sender, amount);
        return amount;
    }

    // ── Financing lifecycle (USDC) ────────────────────────────────────────
    function fundInvoice(bytes32 _invoiceHash) external onlyOwner {
        require(registry.isInvoiceRegistered(_invoiceHash), "VeriFlow: Invoice not registered");
        InvoiceRegistry.InvoiceRecord memory inv = registry.getInvoice(_invoiceHash);
        require(inv.status == InvoiceRegistry.InvoiceStatus.Approved, "VeriFlow: Invoice not approved for funding");
        require(usdc.balanceOf(address(this)) >= inv.amount, "VeriFlow: Insufficient liquidity pool funds");

        fundedInvoiceAmounts[_invoiceHash] = inv.amount;
        totalFinancedAmount += inv.amount;
        registry.updateStatus(_invoiceHash, InvoiceRegistry.InvoiceStatus.Funded);

        require(usdc.transfer(inv.issuer, inv.amount), "VeriFlow: USDC transfer failed");
        emit InvoiceFunded(_invoiceHash, inv.issuer, inv.amount);
    }

    /// Repay principal + interest in USDC. Caller must `approve` >= `_amount` first.
    function repayInvoice(bytes32 _invoiceHash, uint256 _amount) external {
        uint256 principal = fundedInvoiceAmounts[_invoiceHash];
        require(principal > 0, "VeriFlow: Invoice not funded or already repaid");
        require(_amount >= principal, "VeriFlow: Insufficient repayment amount");
        require(usdc.transferFrom(msg.sender, address(this), _amount), "VeriFlow: USDC transfer failed");

        uint256 interest = _amount - principal;
        totalPoolLiquidity += _amount;
        fundedInvoiceAmounts[_invoiceHash] = 0;

        if (interest > 0 && totalShares > 0) {
            accYieldPerShare += (interest * ACC_PRECISION) / totalShares;
            totalYieldDistributed += interest;
            emit YieldDistributed(interest, accYieldPerShare);
        }

        registry.updateStatus(_invoiceHash, InvoiceRegistry.InvoiceStatus.Repaid);
        emit InvoiceRepaid(_invoiceHash, principal, interest);
    }

    function forceSettleInvoice(bytes32 _invoiceHash) external onlyOwner {
        fundedInvoiceAmounts[_invoiceHash] = 0;
        registry.updateStatus(_invoiceHash, InvoiceRegistry.InvoiceStatus.Repaid);
        emit InvoiceForceSettled(_invoiceHash, msg.sender);
    }
}
