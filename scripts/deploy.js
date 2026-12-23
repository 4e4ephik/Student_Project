// Развертывание в сеть: RPC_URL=... PRIVATE_KEY=... node scripts/deploy.js
// Использовать только отдельный тестовый кошелек (например, в сети Sepolia)!
const { ethers } = require('ethers');
const art = require('./compile');
(async () => {
  const { RPC_URL, PRIVATE_KEY } = process.env;
  if (!RPC_URL || !PRIVATE_KEY) throw new Error('Задайте RPC_URL и PRIVATE_KEY');
  const w = new ethers.NonceManager(new ethers.Wallet(PRIVATE_KEY, new ethers.JsonRpcProvider(RPC_URL)));
  for (const name of ['MockUSD', 'TradeEscrow']) {
    const c = await new ethers.ContractFactory(art[name].abi, art[name].bytecode, w).deploy();
    await c.waitForDeployment();
    console.log(name, c.target);
    if (name === 'MockUSD') await (await c.mint(await w.getAddress(), 1_000_000n * 10n ** 6n)).wait();
  }
})();
