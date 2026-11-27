// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./InvoiceRegistry.sol";

/**
 * @title InvoiceMarketplace
 * @dev On-chain secondary market for tokenized invoice receivables. A holder
 *      lists a funded receivable at a price; a buyer settles atomically in AVAX,
 *      payment goes to the seller, and the on-chain token holder is transferred.
 *      Enforces the lockup rule: only Funded (not yet Repaid) invoices trade.
 */
contract InvoiceMarketplace {
    InvoiceRegistry public registry;
    uint256 public nextListingId = 1;
    uint16 public feeBps;          // protocol fee in basis points (e.g. 50 = 0.5%)
    address public feeRecipient;
    address public owner;

    enum ListingStatus { Open, Sold, Cancelled }

    struct Listing {
        uint256 id;
        bytes32 invoiceHash;
        address seller;
        uint256 price;
        ListingStatus status;
        address buyer;
    }

    mapping(uint256 => Listing) public listings;
    mapping(bytes32 => address) public tokenHolder; // current on-chain holder
    mapping(bytes32 => uint256) public openListingOf;

    event Listed(uint256 indexed id, bytes32 indexed invoiceHash, address indexed seller, uint256 price);
    event Sold(uint256 indexed id, bytes32 indexed invoiceHash, address indexed buyer, uint256 price);
    event Cancelled(uint256 indexed id);
    event HolderTransferred(bytes32 indexed invoiceHash, address indexed from, address indexed to);

    modifier onlyOwner() {
        require(msg.sender == owner, "VeriFlow: not owner");
        _;
    }

    constructor(address _registry, address _feeRecipient, uint16 _feeBps) {
        owner = msg.sender;
        registry = InvoiceRegistry(_registry);
        feeRecipient = _feeRecipient;
        require(_feeBps <= 1000, "VeriFlow: fee too high"); // cap 10%
        feeBps = _feeBps;
    }

    function _holderOf(bytes32 h) internal view returns (address) {
        address held = tokenHolder[h];
        if (held != address(0)) return held;
        return registry.getInvoice(h).issuer; // default holder is the issuer
    }

    function list(bytes32 _invoiceHash, uint256 _price) external returns (uint256) {
        require(_price > 0, "VeriFlow: price must be positive");
        require(registry.isInvoiceRegistered(_invoiceHash), "VeriFlow: not registered");
        // Lockup: only a Funded receivable is tradable.
        require(
            registry.getInvoice(_invoiceHash).status == InvoiceRegistry.InvoiceStatus.Funded,
            "VeriFlow: token locked (not Funded)"
        );
        require(_holderOf(_invoiceHash) == msg.sender, "VeriFlow: not token holder");
        require(openListingOf[_invoiceHash] == 0, "VeriFlow: already listed");

        uint256 id = nextListingId++;
        listings[id] = Listing(id, _invoiceHash, msg.sender, _price, ListingStatus.Open, address(0));
        openListingOf[_invoiceHash] = id;
        emit Listed(id, _invoiceHash, msg.sender, _price);
        return id;
    }

    function buy(uint256 _id) external payable {
        Listing storage l = listings[_id];
        require(l.status == ListingStatus.Open, "VeriFlow: listing unavailable");
        require(msg.sender != l.seller, "VeriFlow: cannot buy own listing");
        require(msg.value >= l.price, "VeriFlow: insufficient payment");
        // Re-check lockup at settlement time.
        require(
            registry.getInvoice(l.invoiceHash).status == InvoiceRegistry.InvoiceStatus.Funded,
            "VeriFlow: token locked"
        );

        l.status = ListingStatus.Sold;
        l.buyer = msg.sender;
        openListingOf[l.invoiceHash] = 0;

        // Transfer the on-chain holder to the buyer.
        address prev = _holderOf(l.invoiceHash);
        tokenHolder[l.invoiceHash] = msg.sender;
        emit HolderTransferred(l.invoiceHash, prev, msg.sender);

        // Split payment: fee to recipient, remainder to seller; refund overpay.
        uint256 fee = (l.price * feeBps) / 10000;
        if (fee > 0) payable(feeRecipient).transfer(fee);
        payable(l.seller).transfer(l.price - fee);
        if (msg.value > l.price) payable(msg.sender).transfer(msg.value - l.price);

        emit Sold(_id, l.invoiceHash, msg.sender, l.price);
    }

    function cancel(uint256 _id) external {
        Listing storage l = listings[_id];
        require(l.status == ListingStatus.Open, "VeriFlow: not open");
        require(l.seller == msg.sender, "VeriFlow: not seller");
        l.status = ListingStatus.Cancelled;
        openListingOf[l.invoiceHash] = 0;
        emit Cancelled(_id);
    }

    function setFee(uint16 _feeBps, address _recipient) external onlyOwner {
        require(_feeBps <= 1000, "VeriFlow: fee too high");
        feeBps = _feeBps;
        feeRecipient = _recipient;
    }
}
