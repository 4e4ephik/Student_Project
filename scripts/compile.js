// Компиляция контрактов локальным компилятором solc
const solc = require('solc'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const sources = {};
for (const f of ['TradeEscrow.sol', 'Mocks.sol'])
  sources[f] = { content: fs.readFileSync(path.join(root, 'contracts', f), 'utf8') };
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity', sources,
  settings: { evmVersion: 'shanghai', optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } }
}), { import: p => ({ contents: fs.readFileSync(path.join(root, 'node_modules', p), 'utf8') }) }));
for (const e of out.errors || []) console.error(e.formattedMessage);
if ((out.errors || []).some(e => e.severity === 'error')) process.exit(1);
const art = {};
for (const file of Object.values(out.contracts))
  for (const [name, c] of Object.entries(file))
    art[name] = { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
module.exports = art;
