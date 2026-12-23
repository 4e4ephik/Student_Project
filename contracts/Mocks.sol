// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Тестовый расчетный токен (только для тестовой сети)
contract MockUSD is ERC20 {
    constructor() ERC20("Mock USD", "mUSD") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 v) external { _mint(to, v); }
}

/// Стенд для сравнения двух способов хранения хешей документов
contract DocStorageBench {
    mapping(uint256 => bytes32[]) private many;
    mapping(uint256 => bytes32) private one;
    function storeEach(uint256 id, bytes32[] calldata h) external {
        for (uint256 i; i < h.length; ++i) many[id].push(h[i]);
    }
    function storeRoot(uint256 id, bytes32[] calldata h) external {
        one[id] = keccak256(abi.encodePacked(h));
    }
}
