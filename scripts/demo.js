// Локальная демонстрационная сеть: npm run demo
const ganache = require('ganache'), { ethers } = require('ethers');
const art = require('./compile');
(async () => {
  const server = ganache.server({ logging: { quiet: true }, wallet: { deterministic: true },
    chain: { hardfork: 'shanghai' } });
  await server.listen(8545);
  const p = new ethers.JsonRpcProvider('http://127.0.0.1:8545');
  const s = await p.getSigner(0);
  const out = {};
  for (const name of ['MockUSD', 'TradeEscrow']) {
    const c = await new ethers.ContractFactory(art[name].abi, art[name].bytecode, s).deploy();
    await c.waitForDeployment();
    out[name] = c.target;
    if (name === 'MockUSD') await (await c.mint(s.address, 1_000_000n * 10n ** 6n)).wait();
  }
  const accounts = await p.send('eth_accounts', []);
  console.log(JSON.stringify({ ...out, buyer: accounts[0], seller: accounts[1],
    carrier: accounts[2], arbiter: accounts[3] }));
  // Ключи тестовых счетов (только локальная сеть) для импорта в MetaMask
  for (const [a, v] of Object.entries(server.provider.getInitialAccounts()).slice(0, 4))
    console.error(a, v.secretKey);
})();
