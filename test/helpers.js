// Локальная сеть, развертывание и типовые действия
const ganache = require('ganache'), { ethers } = require('ethers');
const art = require('../scripts/compile');
const DAY = 86400, AMOUNT = 50_000n * 10n ** 6n;   // 50 000 mUSD
const DOCS = ethers.id('bill-of-lading|invoice|packing-list');

async function setup() {
  const g = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' } });
  const p = new ethers.BrowserProvider(g, undefined, { cacheTimeout: -1 });
  const [buyer, seller, carrier, arbiter, stranger] =
    await Promise.all([0, 1, 2, 3, 4].map(i => p.getSigner(i)));
  const deploy = async n => {
    const c = await new ethers.ContractFactory(art[n].abi, art[n].bytecode, buyer).deploy();
    await c.waitForDeployment();
    return c;
  };
  const usd = await deploy('MockUSD'), esc = await deploy('TradeEscrow');
  await (await usd.mint(buyer.address, AMOUNT * 10n)).wait();
  const now = async () => (await p.getBlock('latest')).timestamp;
  const skip = async s => { await p.send('evm_increaseTime', [s]); await p.send('evm_mine', []); };
  return { g, p, buyer, seller, carrier, arbiter, stranger, usd, esc, deploy, now, skip };
}

// Доводит новую сделку до нужной стадии и возвращает ее номер и расход газа
async function advance(c, stage) {
  const gas = {};
  const run = async (name, tx) => { gas[name] = (await (await tx).wait()).gasUsed; };
  await run('createDeal', c.esc.createDeal(c.seller.address, c.carrier.address, c.arbiter.address,
    c.usd.target, AMOUNT, (await c.now()) + 30 * DAY, 7 * DAY, ethers.id('contract-42')));
  const id = await c.esc.dealCount();
  if (stage === 'created') return { id, gas };
  await run('approve', c.usd.approve(c.esc.target, AMOUNT));
  await run('fund', c.esc.fund(id));
  if (stage === 'funded') return { id, gas };
  await run('submitDocs', c.esc.connect(c.seller).submitDocs(id, DOCS));
  if (stage === 'docs') return { id, gas };
  await run('confirmShipment', c.esc.connect(c.carrier).confirmShipment(id, DOCS));
  return { id, gas };
}
module.exports = { setup, advance, DAY, AMOUNT, DOCS, ethers };
