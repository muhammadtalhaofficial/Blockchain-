// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title InvoiceRegistry
 * @dev Stores unique cryptographic invoice hashes on the Avalanche C-Chain to prevent duplicate financing.
 */
contract InvoiceRegistry {
    address public owner;
    address public vault; // authorized to update invoice status (set after deploy)

    enum InvoiceStatus { Pending, Approved, Funded, Repaid, Rejected }

    struct InvoiceRecord {
        bytes32 invoiceHash;
        bytes32 taxIdHash;
        uint256 amount;
        uint256 dueDate;
        uint8 creditScore; // 1 = Grade A, 2 = Grade B, 3 = Grade C, 4 = Grade D
        address issuer;
        uint256 timestamp;
        InvoiceStatus status;
    }

    mapping(bytes32 => InvoiceRecord) public invoices;
    mapping(bytes32 => bool) public registeredHashes;

    event InvoiceRegistered(bytes32 indexed invoiceHash, address indexed issuer, uint256 amount, uint8 creditScore);
    event InvoiceStatusUpdated(bytes32 indexed invoiceHash, InvoiceStatus newStatus);
    event VaultSet(address indexed vault);

    modifier onlyOwner() {
        require(msg.sender == owner, "VeriFlow: Caller is not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    // Authorize the vault to drive invoice status transitions (fund/repay/settle).
    function setVault(address _vault) external onlyOwner {
        vault = _vault;
        emit VaultSet(_vault);
    }

    function registerInvoice(
        bytes32 _invoiceHash,
        bytes32 _taxIdHash,
        uint256 _amount,
        uint256 _dueDate,
        uint8 _creditScore
    ) external returns (bool) {
        require(!registeredHashes[_invoiceHash], "VeriFlow: Invoice hash already registered (Duplicate detected!)");
        require(_amount > 0, "VeriFlow: Amount must be greater than zero");
        require(_creditScore >= 1 && _creditScore <= 4, "VeriFlow: Invalid credit score grade");

        registeredHashes[_invoiceHash] = true;
        invoices[_invoiceHash] = InvoiceRecord({
            invoiceHash: _invoiceHash,
            taxIdHash: _taxIdHash,
            amount: _amount,
            dueDate: _dueDate,
            creditScore: _creditScore,
            issuer: msg.sender,
            timestamp: block.timestamp,
            status: InvoiceStatus.Approved
        });

        emit InvoiceRegistered(_invoiceHash, msg.sender, _amount, _creditScore);
        return true;
    }

    function updateStatus(bytes32 _invoiceHash, InvoiceStatus _newStatus) external {
        require(msg.sender == owner || msg.sender == vault, "VeriFlow: Not authorized to update status");
        require(registeredHashes[_invoiceHash], "VeriFlow: Invoice does not exist");
        invoices[_invoiceHash].status = _newStatus;
        emit InvoiceStatusUpdated(_invoiceHash, _newStatus);
    }

    function isInvoiceRegistered(bytes32 _invoiceHash) external view returns (bool) {
        return registeredHashes[_invoiceHash];
    }

    function getInvoice(bytes32 _invoiceHash) external view returns (InvoiceRecord memory) {
        require(registeredHashes[_invoiceHash], "VeriFlow: Invoice does not exist");
        return invoices[_invoiceHash];
    }
}
