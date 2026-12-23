const test = require('node:test'), assert = require('node:assert');
const { setup, advance, DAY, AMOUNT, DOCS, ethers } = require('./helpers');

test('TradeEscrow', async t => {
  const c = await setup();
  const bal = a => c.usd.balanceOf(a.address);
  const fails = p => assert.rejects(async () => { await (await p).wait(); });
  // каждый тест начинается с одного и того же состояния сети
  let snap = await c.p.send('evm_snapshot', []);
  const it = async (name, fn) => {
    await t.test(name, fn);
    await c.p.send('evm_revert', [snap]);
    snap = await c.p.send('evm_snapshot', []);
  };

  await it('успешная сделка: экспортер получает всю сумму', async () => {
    const { id } = await advance(c, 'shipped');
    await (await c.esc.accept(id)).wait();
    assert.equal(await bal(c.seller), AMOUNT);
  });
  await it('молчание покупателя: выплата только после срока проверки', async () => {
    const { id } = await advance(c, 'shipped');
    await fails(c.esc.connect(c.seller).claimAfterInspection(id));
    await c.skip(8 * DAY);
    await (await c.esc.connect(c.seller).claimAfterInspection(id)).wait();
    assert.equal(await bal(c.seller), AMOUNT);
  });
  await it('просрочка отгрузки: возврат покупателю', async () => {
    const before = await bal(c.buyer);
    const { id } = await advance(c, 'docs');
    await fails(c.esc.refundExpired(id));
    await c.skip(31 * DAY);
    await fails(c.esc.connect(c.carrier).confirmShipment(id, DOCS));
    await (await c.esc.refundExpired(id)).wait();
    assert.equal(await bal(c.buyer), before);
  });
  await it('спор: арбитр делит сумму 70/30', async () => {
    const before = await bal(c.buyer);
    const { id } = await advance(c, 'shipped');
    await (await c.esc.dispute(id, ethers.id('damaged'))).wait();
    await (await c.esc.connect(c.arbiter).resolve(id, 7000)).wait();
    assert.equal(await bal(c.seller), AMOUNT * 7n / 10n);
    assert.equal(await bal(c.buyer), before - AMOUNT * 7n / 10n);
  });
  await it('арбитр не ответил: деление пополам', async () => {
    const { id } = await advance(c, 'shipped');
    await (await c.esc.dispute(id, ethers.id('x'))).wait();
    await fails(c.esc.closeStaleDispute(id));
    await c.skip(31 * DAY);
    await fails(c.esc.connect(c.arbiter).resolve(id, 0));
    await (await c.esc.closeStaleDispute(id)).wait();
    assert.equal(await bal(c.seller), AMOUNT / 2n);
  });
  await it('посторонний и неверная роль получают отказ', async () => {
    const { id } = await advance(c, 'docs');
    await fails(c.esc.connect(c.stranger).confirmShipment(id, DOCS));
    await fails(c.esc.connect(c.seller).confirmShipment(id, DOCS));
    await fails(c.esc.connect(c.stranger).submitDocs(id, DOCS));
  });
  await it('перевозчик не может подтвердить подмененные документы', async () => {
    const { id } = await advance(c, 'docs');
    await (await c.esc.connect(c.seller).submitDocs(id, ethers.id('forged'))).wait();
    await fails(c.esc.connect(c.carrier).confirmShipment(id, DOCS));
  });
  await it('повторная выплата и поздний спор невозможны', async () => {
    const { id } = await advance(c, 'shipped');
    await c.skip(8 * DAY);
    await fails(c.esc.dispute(id, ethers.id('late')));
    await (await c.esc.accept(id)).wait();
    await fails(c.esc.accept(id));
    await fails(c.esc.connect(c.seller).claimAfterInspection(id));
  });
  await it('некорректные параметры и отмена до оплаты', async () => {
    const t0 = await c.now();
    await fails(c.esc.createDeal(c.buyer.address, c.carrier.address, c.arbiter.address,
      c.usd.target, AMOUNT, t0 + DAY, DAY, ethers.id('a')));
    await fails(c.esc.createDeal(c.seller.address, c.carrier.address, c.arbiter.address,
      c.usd.target, 0n, t0 + DAY, DAY, ethers.id('a')));
    const { id } = await advance(c, 'created');
    await (await c.esc.connect(c.seller).cancel(id)).wait();
    await fails(c.esc.fund(id));
  });
});
