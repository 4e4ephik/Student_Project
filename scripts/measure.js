// Измерение расхода газа; результаты записываются в results.json
const fs = require('fs'), path = require('path');
const { setup, advance, DAY, ethers } = require('../test/helpers');
(async () => {
  const c = await setup(), r = { gas: {}, docs: [] };
  const used = async tx => Number((await (await tx).wait()).gasUsed);
  r.gas.deploy = Number((await c.esc.deploymentTransaction().wait()).gasUsed);
  await advance(c, 'shipped');                       // первая сделка "прогревает" балансы
  const a = await advance(c, 'shipped');
  for (const [k, v] of Object.entries(a.gas)) r.gas[k] = Number(v);
  r.gas.accept = await used(c.esc.accept(a.id));
  const b = await advance(c, 'shipped');
  r.gas.dispute = await used(c.esc.dispute(b.id, ethers.id('claim')));
  r.gas.resolve = await used(c.esc.connect(c.arbiter).resolve(b.id, 7000));
  const d = await advance(c, 'funded'); await c.skip(31 * DAY);
  r.gas.refundExpired = await used(c.esc.refundExpired(d.id));
  const bench = await c.deploy('DocStorageBench');
  for (let n = 1; n <= 8; n++) {
    const h = Array.from({ length: n }, (_, i) => ethers.id('doc' + i));
    r.docs.push({ n, each: await used(bench.storeEach(n, h)), root: await used(bench.storeRoot(n, h)) });
  }
  // линейная регрессия gas = a + b*n и коэффициент детерминации
  const fit = key => {
    const xs = r.docs.map(x => x.n), ys = r.docs.map(x => x[key]);
    const m = v => v.reduce((s, x) => s + x, 0) / v.length, mx = m(xs), my = m(ys);
    const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
    const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0), k = sxy / sxx, q = my - k * mx;
    const res = ys.reduce((s, y, i) => s + (y - q - k * xs[i]) ** 2, 0);
    return { a: q, b: k, r2: 1 - res / ys.reduce((s, y) => s + (y - my) ** 2, 0) };
  };
  r.fitEach = fit('each'); r.fitRoot = fit('root');
  fs.writeFileSync(path.join(__dirname, '..', 'results.json'), JSON.stringify(r, null, 2));
  console.log(JSON.stringify(r));
})();
