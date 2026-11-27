// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./InvoiceRegistry.sol";

/**
 * @title InvoiceVault
 * @dev Manages liquidity deposits, invoice loan disbursements, and ON-CHAIN
 *      yield distribution + claim on Avalanche C-Chain.
 *
 * Yield uses the standard accumulator ("reward-per-share") pattern so interest
 * from repayments is distributed to liquidity providers pro-rata by their share,
 * in O(1) gas, and each provider can claim their accrued yield to their wallet.
 */
contract InvoiceVault {
    address public owner;
    InvoiceRegistry public registry;

    uint256 public totalPoolLiquidity;   // contract liquidity accounting
    uint256 public totalShares;          // sum of provider principal (yield denominator)
    uint256 public totalFinancedAmount;

    uint256 private constant ACC_PRECISION = 1e18;
    uint256 public accYieldPerShare; // scaled by ACC_PRECISION
    uint256 public totalYieldDistributed;
    uint256 public totalYieldClaimed;

    mapping(address => uint256) public providerBalances;
    mapping(address => uint256) public yieldBalances;  // settled, claimable
    mapping(address => uint256) private rewardDebt;     // accumulator bookkeeping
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

    constructor(address _registryAddress) {
        owner = msg.sender;
        registry = InvoiceRegistry(_registryAddress);
    }

    // ── Yield accounting (accumulator pattern) ────────────────────────────
    function pendingYield(address _provider) public view returns (uint256) {
        uint256 accrued = (providerBalances[_provider] * accYieldPerShare) / ACC_PRECISION;
        uint256 settled = yieldBalances[_provider] + (accrued - rewardDebt[_provider]);
        return settled;
    }

    function _settle(address _provider) internal {
        uint256 accrued = (providerBalances[_provider] * accYieldPerShare) / ACC_PRECISION;
        uint256 owed = accrued - rewardDebt[_provider];
        if (owed > 0) {
            yieldBalances[_provider] += owed;
        }
        rewardDebt[_provider] = accrued;
    }

    // ── Liquidity ─────────────────────────────────────────────────────────
    function depositLiquidity() external payable {
        require(msg.value > 0, "VeriFlow: Must deposit positive amount");
        _settle(msg.sender);
        providerBalances[msg.sender] += msg.value;
        totalPoolLiquidity += msg.value;
        totalShares += msg.value;
        rewardDebt[msg.sender] = (providerBalances[msg.sender] * accYieldPerShare) / ACC_PRECISION;
        emit LiquidityDeposited(msg.sender, msg.value);
    }

    function withdrawLiquidity(uint256 _amount) external {
        require(providerBalances[msg.sender] >= _amount, "VeriFlow: Insufficient provider balance");
        require(address(this).balance >= _amount, "VeriFlow: Insufficient contract liquidity");

        _settle(msg.sender);
        providerBalances[msg.sender] -= _amount;
        totalPoolLiquidity -= _amount;
        totalShares -= _amount;
        rewardDebt[msg.sender] = (providerBalances[msg.sender] * accYieldPerShare) / ACC_PRECISION;
        payable(msg.sender).transfer(_amount);
        emit LiquidityWithdrawn(msg.sender, _amount);
    }

    // Claim accrued yield as a REAL on-chain transfer to the provider's wallet.
    function claimYield() external returns (uint256) {
        _settle(msg.sender);
        uint256 amount = yieldBalances[msg.sender];
        require(amount > 0, "VeriFlow: No yield to claim");
        require(address(this).balance >= amount, "VeriFlow: Insufficient liquidity for payout");
        yieldBalances[msg.sender] = 0;
        totalYieldClaimed += amount;
        payable(msg.sender).transfer(amount);
        emit YieldClaimed(msg.sender, amount);
        return amount;
    }

    // ── Financing lifecycle ───────────────────────────────────────────────
    function fundInvoice(bytes32 _invoiceHash) external onlyOwner {
        require(registry.isInvoiceRegistered(_invoiceHash), "VeriFlow: Invoice not registered");
        InvoiceRegistry.InvoiceRecord memory inv = registry.getInvoice(_invoiceHash);
        require(inv.status == InvoiceRegistry.InvoiceStatus.Approved, "VeriFlow: Invoice not approved for funding");
        require(address(this).balance >= inv.amount, "VeriFlow: Insufficient liquidity pool funds");

        fundedInvoiceAmounts[_invoiceHash] = inv.amount;
        totalFinancedAmount += inv.amount;
        registry.updateStatus(_invoiceHash, InvoiceRegistry.InvoiceStatus.Funded);

        payable(inv.issuer).transfer(inv.amount);
        emit InvoiceFunded(_invoiceHash, inv.issuer, inv.amount);
    }

    function repayInvoice(bytes32 _invoiceHash) external payable {
        uint256 principal = fundedInvoiceAmounts[_invoiceHash];
        require(principal > 0, "VeriFlow: Invoice not funded or already repaid");
        require(msg.value >= principal, "VeriFlow: Insufficient repayment amount");

        uint256 interest = msg.value - principal;
        totalPoolLiquidity += msg.value;
        fundedInvoiceAmounts[_invoiceHash] = 0;

        // Distribute interest to liquidity providers via the accumulator,
        // divided by staked shares (not totalPoolLiquidity, which now includes
        // the repaid principal) so providers receive the full interest.
        if (interest > 0 && totalShares > 0) {
            accYieldPerShare += (interest * ACC_PRECISION) / totalShares;
            totalYieldDistributed += interest;
            emit YieldDistributed(interest, accYieldPerShare);
        }

        registry.updateStatus(_invoiceHash, InvoiceRegistry.InvoiceStatus.Repaid);
        emit InvoiceRepaid(_invoiceHash, principal, interest);
    }

    // Admin: force-settle a funded invoice that cannot be repaid normally
    // (e.g. default handling / manual reconciliation).
    function forceSettleInvoice(bytes32 _invoiceHash) external onlyOwner {
        fundedInvoiceAmounts[_invoiceHash] = 0;
        registry.updateStatus(_invoiceHash, InvoiceRegistry.InvoiceStatus.Repaid);
        emit InvoiceForceSettled(_invoiceHash, msg.sender);
    }

    receive() external payable {
        totalPoolLiquidity += msg.value;
    }
}
