// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Документарное эскроу для экспортно-импортных расчетов
/// @notice Аналог аккредитива: деньги блокируются до выполнения условий поставки
contract TradeEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum State { None, Created, Funded, DocsSubmitted, Shipped, Disputed, Completed, Cancelled }

    struct Deal {
        address buyer;          // импортер
        address seller;         // экспортер
        address carrier;        // перевозчик, подтверждает отгрузку
        address arbiter;        // арбитр
        IERC20 token;           // токен расчетов (ERC-20)
        uint256 amount;         // сумма сделки
        uint64 shipDeadline;    // крайний срок подтверждения отгрузки
        uint32 inspectPeriod;   // срок проверки покупателем, секунд
        uint64 actionDeadline;  // конец проверки или срока арбитража
        State state;
        bytes32 contractHash;   // хеш внешнеторгового контракта
        bytes32 docsHash;       // общий хеш пакета отгрузочных документов
    }

    uint32 public constant ARBITRATION_PERIOD = 30 days;
    uint16 private constant BPS = 10_000;

    uint256 public dealCount;
    mapping(uint256 => Deal) public deals;

    event DealCreated(uint256 indexed id, address indexed buyer, address indexed seller, uint256 amount);
    event Funded(uint256 indexed id);
    event DocsSubmitted(uint256 indexed id, bytes32 docsHash);
    event ShipmentConfirmed(uint256 indexed id, uint64 inspectUntil);
    event Disputed(uint256 indexed id, bytes32 claimHash);
    event Settled(uint256 indexed id, uint256 toSeller, uint256 toBuyer);
    event Cancelled(uint256 indexed id);

    error WrongState(State actual);
    error NotAllowed();
    error BadParams();
    error TooEarly();
    error TooLate();

    modifier inState(uint256 id, State s) {
        if (deals[id].state != s) revert WrongState(deals[id].state);
        _;
    }

    modifier only(address who) {
        if (msg.sender != who) revert NotAllowed();
        _;
    }

    /// @notice Покупатель открывает сделку; все четыре роли должны быть разными
    function createDeal(
        address seller, address carrier, address arbiter, IERC20 token,
        uint256 amount, uint64 shipDeadline, uint32 inspectPeriod, bytes32 contractHash
    ) external returns (uint256 id) {
        address b = msg.sender;
        if (seller == address(0) || carrier == address(0) || arbiter == address(0)) revert BadParams();
        if (b == seller || b == carrier || b == arbiter || seller == carrier ||
            seller == arbiter || carrier == arbiter) revert BadParams();
        if (address(token).code.length == 0 || amount == 0 || inspectPeriod == 0 ||
            shipDeadline <= block.timestamp) revert BadParams();

        id = ++dealCount;
        deals[id] = Deal(b, seller, carrier, arbiter, token, amount, shipDeadline,
                         inspectPeriod, 0, State.Created, contractHash, 0);
        emit DealCreated(id, b, seller, amount);
    }

    /// @notice Покупатель вносит полную сумму (нужен предварительный approve)
    function fund(uint256 id) external nonReentrant inState(id, State.Created) only(deals[id].buyer) {
        Deal storage d = deals[id];
        if (block.timestamp > d.shipDeadline) revert TooLate();
        d.state = State.Funded;
        uint256 before = d.token.balanceOf(address(this));
        d.token.safeTransferFrom(msg.sender, address(this), d.amount);
        // токены с комиссией за перевод не поддерживаются
        if (d.token.balanceOf(address(this)) - before != d.amount) revert BadParams();
        emit Funded(id);
    }

    /// @notice Отмена неоплаченной сделки любой из сторон
    function cancel(uint256 id) external inState(id, State.Created) {
        Deal storage d = deals[id];
        if (msg.sender != d.buyer && msg.sender != d.seller) revert NotAllowed();
        d.state = State.Cancelled;
        emit Cancelled(id);
    }

    /// @notice Экспортер регистрирует хеш документов (коносамент, инвойс и др.)
    function submitDocs(uint256 id, bytes32 docsHash) external only(deals[id].seller) {
        Deal storage d = deals[id];
        if (d.state != State.Funded && d.state != State.DocsSubmitted) revert WrongState(d.state);
        if (block.timestamp > d.shipDeadline) revert TooLate();
        if (docsHash == 0) revert BadParams();
        d.docsHash = docsHash;
        d.state = State.DocsSubmitted;
        emit DocsSubmitted(id, docsHash);
    }

    /// @notice Перевозчик подтверждает отгрузку именно по проверенному им пакету
    function confirmShipment(uint256 id, bytes32 expectedHash)
        external inState(id, State.DocsSubmitted) only(deals[id].carrier)
    {
        Deal storage d = deals[id];
        if (block.timestamp > d.shipDeadline) revert TooLate();
        if (expectedHash != d.docsHash) revert BadParams(); // защита от подмены
        d.state = State.Shipped;
        d.actionDeadline = uint64(block.timestamp) + d.inspectPeriod;
        emit ShipmentConfirmed(id, d.actionDeadline);
    }

    /// @notice Покупатель принимает поставку: вся сумма уходит экспортеру
    function accept(uint256 id) external nonReentrant inState(id, State.Shipped) only(deals[id].buyer) {
        _settle(id, BPS);
    }

    /// @notice Если покупатель промолчал весь срок проверки, платеж получает экспортер
    function claimAfterInspection(uint256 id)
        external nonReentrant inState(id, State.Shipped) only(deals[id].seller)
    {
        if (block.timestamp <= deals[id].actionDeadline) revert TooEarly();
        _settle(id, BPS);
    }

    /// @notice Покупатель оспаривает поставку в течение срока проверки
    function dispute(uint256 id, bytes32 claimHash)
        external inState(id, State.Shipped) only(deals[id].buyer)
    {
        Deal storage d = deals[id];
        if (block.timestamp > d.actionDeadline) revert TooLate();
        d.state = State.Disputed;
        d.actionDeadline = uint64(block.timestamp) + ARBITRATION_PERIOD;
        emit Disputed(id, claimHash);
    }

    /// @notice Арбитр делит сумму; sellerBps: доля экспортера в сотых долях процента
    function resolve(uint256 id, uint16 sellerBps)
        external nonReentrant inState(id, State.Disputed) only(deals[id].arbiter)
    {
        if (sellerBps > BPS) revert BadParams();
        if (block.timestamp > deals[id].actionDeadline) revert TooLate();
        _settle(id, sellerBps);
    }

    /// @notice Арбитр не ответил в срок: сумма делится пополам, деньги не зависают
    function closeStaleDispute(uint256 id) external nonReentrant inState(id, State.Disputed) {
        Deal storage d = deals[id];
        if (msg.sender != d.buyer && msg.sender != d.seller) revert NotAllowed();
        if (block.timestamp <= d.actionDeadline) revert TooEarly();
        _settle(id, BPS / 2);
    }

    /// @notice Возврат покупателю, если отгрузка не подтверждена в срок
    function refundExpired(uint256 id) external nonReentrant only(deals[id].buyer) {
        Deal storage d = deals[id];
        if (d.state != State.Funded && d.state != State.DocsSubmitted) revert WrongState(d.state);
        if (block.timestamp <= d.shipDeadline) revert TooEarly();
        _settle(id, 0);
    }

    /// @dev Сначала меняется состояние, затем переводятся токены (checks-effects-interactions)
    function _settle(uint256 id, uint16 sellerBps) private {
        Deal storage d = deals[id];
        d.state = State.Completed;
        uint256 toSeller = (d.amount * sellerBps) / BPS;
        uint256 toBuyer = d.amount - toSeller;
        if (toSeller > 0) d.token.safeTransfer(d.seller, toSeller);
        if (toBuyer > 0) d.token.safeTransfer(d.buyer, toBuyer);
        emit Settled(id, toSeller, toBuyer);
    }
}
