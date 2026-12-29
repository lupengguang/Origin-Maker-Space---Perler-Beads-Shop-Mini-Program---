'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('./domain');
const { memoryAdapter, COLLECTIONS: C } = require('./adapters');
const { createShopService } = require('./service');
const sample = require('./config.example.json');

function fixture(options = {}) {
  const config = D.clone(sample);
  config.bookingEnabled = true; config.store.isDemo = false;
  if (options.priced) { config.paymentsEnabled = true; config.services.forEach(service => { service.priceCents = 5000; }); }
  if (options.config) Object.assign(config, options.config);
  let time = new Date('2026-11-01T00:00:00.000Z');
  const adapter = memoryAdapter({ [C.config]: { main: config } });
  const state = { paid: false, closed: false, queryFails: false, transactionId: 'wechat-transaction-001', payCalls: 0 };
  const payment = options.payment || {
    enabled: Boolean(options.priced),
    outTradeNo: order => `W${order.id.slice(2, 32)}`,
    async getPayment() { state.payCalls++; return { enabled: true, payment: { timeStamp: '123', nonceStr: 'nonce', package: 'prepay_id=real-provider-only', signType: 'RSA', paySign: 'test-signature' } }; },
    async queryPayment({ order }) {
      if (state.queryFails) throw new Error('network failure');
      return state.paid ? { paid: true, tradeState: 'SUCCESS', transactionId: state.transactionId, paidCents: D.paymentAmount(order) } : { paid: false, tradeState: state.closed ? 'CLOSED' : 'NOTPAY' };
    },
    async closePayment() { return { closed: state.closed }; }
  };
  const service = createShopService({ adapter, payment, adminOpenids: ['admin'], now: () => time,
    paymentIdentity: { appid: 'app-id', mchid: 'merchant-id' } });
  const call = (action, payload = {}, openid = 'alice') => service.dispatch({ action, payload }, { openid });
  const booking = (extra = {}) => ({ serviceId: 'bead', date: '2026-11-02', slotId: '1000', people: 1,
    contact: { name: '张三', phone: '13800138000' }, acceptedTerms: true, requestId: 'request-0001', ...extra });
  const inquiry = (extra = {}) => ({ type: 'print', contact: { name: '李四', phone: '13900139000' }, requirements: '需要打印一个建筑模型', files: [], acceptedTerms: true, requestId: 'inquiry-0001', ...extra });
  return { config, adapter, service, state, call, booking, inquiry, advance(minutes) { time = new Date(+time + minutes * 60000); } };
}
function success(result) { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; }
function rejected(result, code) { assert.equal(result.ok, false, JSON.stringify(result)); assert.equal(result.error.code, code); }
async function book(f, extra = {}, openid = 'alice') { return success(await f.call('createBooking', f.booking(extra), openid)).order; }

test('bootstrap is public, uses server prices, and contains no owner or private config', async () => {
  const f = fixture(); const data = success(await f.call('bootstrap', {}, undefined));
  assert.equal(data.store.name, '原点创客空间');
  assert.equal(data.services[0].priceCents, null);
  assert.equal(data.services.length, 3);
  assert.equal(data.resources, undefined);
});

test('unconfigured cloud defaults do not accept real bookings or real payments', async () => {
  const f = fixture({ config: { bookingEnabled: false } });
  rejected(await f.call('createBooking', f.booking()), 'SLOT_UNAVAILABLE');
  const payment = success(await f.call('getPayment', { id: 'o_not-a-real-order' }));
  assert.equal(payment.enabled, false);
});

test('public availability is read only, including disabled out-of-range dates', async () => {
  const f = fixture();
  const current = success(await f.call('availability', { date: '2026-11-02', serviceId: 'bead', people: 1 }));
  assert.equal(current.slots.length, 4); assert.equal(current.slots[0].remaining, 8);
  const distant = success(await f.call('availability', { date: '2099-01-01', serviceId: 'bead', people: 1 }));
  assert.ok(distant.slots.every(slot => slot.enabled === false));
  assert.equal(f.adapter.snapshot()[C.inventory], undefined);
});

test('public order hides payment routing and administrator identity while retaining refund receipt', () => {
  const order = D.publicOrder({ id: 'o_public-check', ownerOpenid: 'customer', fingerprint: 'private',
    paymentOutTradeNo: 'private-merchant-reference', paymentTransactionId: 'private-wechat-reference',
    manualRefund: { recordedBy: 'admin-openid', reference: 'refund-receipt', amountCents: 5000, recordedAt: '2026-11-01T00:00:00Z' }
  }, new Date('2026-11-01T00:00:00Z'));
  assert.equal(order.ownerOpenid, undefined); assert.equal(order.paymentOutTradeNo, undefined);
  assert.equal(order.manualRefund.recordedBy, undefined); assert.equal(order.manualRefund.reference, 'refund-receipt');
  assert.equal(order.manualRefund.amountCents, 5000); assert.ok(order.manualRefund.recordedAt);
});

test('parallel bookings across three services cannot oversell shared eight seats', async () => {
  const f = fixture();
  const results = await Promise.all(Array.from({ length: 24 }, (_, index) => f.call('createBooking', f.booking({
    serviceId: ['bead', 'print-intro', 'laser-intro'][index % 3], requestId: `request-${index.toString().padStart(4, '0')}`
  }), `user-${index}`)));
  assert.equal(results.filter(result => result.ok).length, 8);
  assert.equal(results.filter(result => result.error?.code === 'SLOT_FULL').length, 16);
  const inv = await f.adapter.get(C.inventory, '2026-11-02_1000');
  assert.equal(D.usedCapacity(inv), 8);
});

test('parallel retries of identical request consume capacity only once', async () => {
  const f = fixture();
  const results = await Promise.all(Array.from({ length: 20 }, () => f.call('createBooking', f.booking({ people: 3 }))));
  const ids = new Set(results.map(result => success(result).order.id));
  assert.equal(ids.size, 1);
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 3);
});

test('reusing request ID with a different payload is rejected', async () => {
  const f = fixture(); await book(f);
  rejected(await f.call('createBooking', f.booking({ people: 2 })), 'IDEMPOTENCY_CONFLICT');
});

test('strict validation rejects dates, fractional people, false consent and malformed phone', async () => {
  const f = fixture();
  rejected(await f.call('createBooking', f.booking({ date: '2026-02-30' })), 'INVALID_INPUT');
  rejected(await f.call('createBooking', f.booking({ people: 1.5 })), 'INVALID_INPUT');
  rejected(await f.call('createBooking', f.booking({ acceptedTerms: 'true' })), 'TERMS_REQUIRED');
  rejected(await f.call('createBooking', f.booking({ contact: { name: '客户', phone: '12345678901' } })), 'INVALID_INPUT');
});

test('orders are owner isolated and frontend role/owner claims have no effect', async () => {
  const f = fixture(); const order = await book(f, { ownerOpenid: 'bob', isAdmin: true });
  rejected(await f.call('getOrder', { id: order.id }, 'bob'), 'ORDER_NOT_FOUND');
  rejected(await f.call('cancelOrder', { id: order.id }, 'bob'), 'ORDER_NOT_FOUND');
  assert.equal(success(await f.call('listOrders', {}, 'bob')).orders.length, 0);
  rejected(await f.call('adminList', { isAdmin: true }), 'FORBIDDEN');
  assert.equal(success(await f.call('profile')).isAdmin, false);
  assert.equal(success(await f.call('profile', {}, 'admin')).isAdmin, true);
});

test('missing trusted identity cannot create orders', async () => {
  const f = fixture();
  rejected(await f.service.dispatch({ action: 'createBooking', payload: f.booking() }, {}), 'UNAUTHENTICATED');
});

test('uninitiated holds expire and are freed atomically by the next booking', async () => {
  const f = fixture(); const first = await book(f, { people: 8 });
  f.advance(16);
  const second = await book(f, { requestId: 'request-0002', people: 8 }, 'bob');
  assert.notEqual(first.id, second.id);
  assert.equal(success(await f.call('getOrder', { id: first.id })).order.status, 'expired');
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 8);
});

test('staff confirmation converts a manual hold to permanent occupied capacity', async () => {
  const f = fixture(); const order = await book(f, { people: 8 });
  const updated = success(await f.call('adminUpdate', { id: order.id, status: 'confirmed' }, 'admin')).order;
  assert.equal(updated.status, 'confirmed'); assert.equal(updated.paidCents, 0);
  f.advance(16);
  rejected(await f.call('createBooking', f.booking({ requestId: 'request-0002' }), 'bob'), 'SLOT_FULL');
});

test('expired holds cannot be manually confirmed into newly occupied seats', async () => {
  const f = fixture(); const order = await book(f); f.advance(16);
  rejected(await f.call('adminUpdate', { id: order.id, status: 'confirmed' }, 'admin'), 'ORDER_EXPIRED');
});

test('admin block deducts inventory; unblocking is idempotent and preserves bookings', async () => {
  const f = fixture(); const order = await book(f, { people: 5 });
  const block = success(await f.call('adminBlock', { date: '2026-11-02', slotId: '1000', people: 3, note: '学校团建预留' }, 'admin')).block;
  rejected(await f.call('adminBlock', { date: '2026-11-02', slotId: '1000', people: 1, note: '超额占位' }, 'admin'), 'SLOT_FULL');
  assert.equal(success(await f.call('adminList', {}, 'admin')).blocks.length, 1);
  rejected(await f.call('adminUnblock', { id: block.id }), 'FORBIDDEN');
  success(await f.call('adminUnblock', { id: block.id }, 'admin'));
  success(await f.call('adminUnblock', { id: block.id }, 'admin'));
  assert.equal(success(await f.call('adminList', {}, 'admin')).blocks.length, 0);
  const inv = await f.adapter.get(C.inventory, '2026-11-02_1000');
  assert.equal(D.usedCapacity(inv), 5); assert.ok(inv.reservations[order.id]);
});

test('customer supplied amounts never affect server-authoritative price', async () => {
  const f = fixture({ priced: true }); const order = await book(f, { people: 2, amountCents: 1, priceCents: 1 });
  assert.equal(order.amountCents, 10000); assert.equal(order.status, 'pending_payment');
  rejected(await f.call('adminUpdate', { id: order.id, status: 'confirmed' }, 'admin'), 'INVALID_TRANSITION');
  rejected(await f.call('adminUpdate', { id: order.id, status: 'paid' }, 'admin'), 'FORBIDDEN');
  rejected(await f.call('adminUpdate', { id: order.id, paidCents: 10000 }, 'admin'), 'FORBIDDEN');
});

test('starting payment pins inventory beyond expiry until provider verifies closure', async () => {
  const f = fixture({ priced: true }); const order = await book(f, { people: 8 });
  assert.equal(success(await f.call('getPayment', { id: order.id })).enabled, true);
  f.advance(16);
  assert.equal(success(await f.call('getPayment', { id: order.id })).enabled, false);
  rejected(await f.call('createBooking', f.booking({ requestId: 'request-0002' }), 'bob'), 'SLOT_FULL');
  let batch = await f.service.reconcilePayments(); assert.equal(batch.pending, 1);
  f.state.closed = true;
  batch = await f.service.reconcilePayments(); assert.equal(batch.closed, 1);
  assert.equal(success(await f.call('getOrder', { id: order.id })).order.status, 'expired');
  await book(f, { requestId: 'request-0002', people: 8 }, 'bob');
});

test('querying verified payment settles exactly once without buying a second seat allocation', async () => {
  const f = fixture({ priced: true }); const order = await book(f, { people: 8 });
  success(await f.call('getPayment', { id: order.id }));
  f.advance(16); f.state.paid = true;
  const paid = success(await f.call('getOrder', { id: order.id })).order;
  assert.equal(paid.status, 'confirmed'); assert.equal(paid.paidCents, 40000);
  assert.equal(success(await f.call('getOrder', { id: order.id })).order.paidCents, 40000);
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 8);
});

test('failed payment lookup returns a transient pending notice and clears it once settled', async () => {
  const f = fixture({ priced: true }); const order = await book(f);
  success(await f.call('getPayment', { id: order.id }));
  f.state.queryFails = true;
  const pending = success(await f.call('getOrder', { id: order.id })).order;
  assert.equal(pending.paymentCheckPending, true);
  assert.equal(pending.paidCents, 0);
  f.state.queryFails = false; f.state.paid = true;
  const paid = success(await f.call('getOrder', { id: order.id })).order;
  assert.equal(paid.paymentCheckPending, false);
  assert.equal(paid.status, 'confirmed');
});

test('paid cancellation creates a refund request and never fabricates a refunded balance', async () => {
  const f = fixture({ priced: true }); const order = await book(f, { people: 8 });
  success(await f.call('getPayment', { id: order.id })); f.state.paid = true;
  success(await f.call('getOrder', { id: order.id }));
  const cancelled = success(await f.call('cancelOrder', { id: order.id })).order;
  assert.equal(cancelled.status, 'refund_requested'); assert.equal(cancelled.paidCents, 40000);
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 8);
});

test('manual refund recording requires admin, paid refund state, reference and is idempotent', async () => {
  const f = fixture({ priced: true }); const order = await book(f, { people: 8 });
  rejected(await f.call('adminRecordRefund', { id: order.id, reference: 'wx-refund-001' }), 'FORBIDDEN');
  rejected(await f.call('adminRecordRefund', { id: order.id, reference: 'wx-refund-001' }, 'admin'), 'INVALID_TRANSITION');
  success(await f.call('getPayment', { id: order.id })); f.state.paid = true;
  success(await f.call('getOrder', { id: order.id }));
  success(await f.call('cancelOrder', { id: order.id }));
  const recorded = success(await f.call('adminRecordRefund', { id: order.id, reference: 'wx-refund-001' }, 'admin')).order;
  assert.equal(recorded.status, 'refund_recorded'); assert.equal(recorded.paidCents, 40000);
  assert.equal(recorded.manualRefund.amountCents, 40000); assert.equal(recorded.manualRefund.recordedBy, undefined);
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 0);
  await book(f, { requestId: 'request-0002', people: 8 }, 'bob');
  success(await f.call('adminRecordRefund', { id: order.id, reference: 'wx-refund-001' }, 'admin'));
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 8);
  rejected(await f.call('adminRecordRefund', { id: order.id, reference: 'other-refund-002' }, 'admin'), 'IDEMPOTENCY_CONFLICT');
  const cancelledAgain = success(await f.call('cancelOrder', { id: order.id })).order;
  assert.equal(cancelledAgain.status, 'refund_recorded');
  assert.equal(cancelledAgain.manualRefund.reference, 'wx-refund-001');
});

test('unpaid cancellation frees ordinary hold while initiated payment stays pinned until close', async () => {
  const f = fixture(); const order = await book(f, { people: 8 });
  assert.equal(success(await f.call('cancelOrder', { id: order.id })).order.status, 'cancelled');
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 0);
  const g = fixture({ priced: true }); const other = await book(g, { people: 8 });
  success(await g.call('getPayment', { id: other.id }));
  success(await g.call('cancelOrder', { id: other.id }));
  assert.equal(D.usedCapacity(await g.adapter.get(C.inventory, '2026-11-02_1000')), 8);
  g.state.closed = true;
  await g.service.reconcilePayments();
  assert.equal(D.usedCapacity(await g.adapter.get(C.inventory, '2026-11-02_1000')), 0);
});

test('inquiry accepts multiline requirements, ignores client quote, and rejects every unverified file', async () => {
  const f = fixture();
  const order = success(await f.call('createInquiry', f.inquiry({ requirements: '材料：PLA\n数量：5 个\n用途：展览', quoteCents: 1 }))).order;
  assert.ok(order.requirements.includes('\n')); assert.equal(order.quoteCents, null);
  rejected(await f.call('createInquiry', f.inquiry({ files: [{ fileID: 'cloud://unverified-file' }], requestId: 'inquiry-0002' })), 'UPLOAD_DISABLED');
  rejected(await f.call('createInquiry', f.inquiry({ requirements: 'test\u0000invalid', requestId: 'inquiry-0002' })), 'INVALID_INPUT');
  rejected(await f.call('adminUpdate', { id: order.id, quoteCents: 5000 }), 'FORBIDDEN');
  const quoted = success(await f.call('adminUpdate', { id: order.id, quoteCents: 5000 }, 'admin')).order;
  assert.equal(quoted.status, 'quoted'); assert.equal(quoted.quoteCents, 5000); assert.ok(quoted.quoteExpiresAt);
});

test('inquiry payment gets finite expiry, locks quote changes and is reconciled after expiry', async () => {
  const f = fixture({ priced: true }); const inquiry = success(await f.call('createInquiry', f.inquiry())).order;
  success(await f.call('adminUpdate', { id: inquiry.id, quoteCents: 5000 }, 'admin'));
  assert.equal(success(await f.call('getPayment', { id: inquiry.id })).enabled, true);
  const internal = await f.adapter.get(C.orders, inquiry.id); assert.ok(internal.paymentExpiresAt);
  rejected(await f.call('adminUpdate', { id: inquiry.id, quoteCents: 6000 }, 'admin'), 'INVALID_TRANSITION');
  f.advance(16); f.state.closed = true;
  assert.equal((await f.service.reconcilePayments()).closed, 1);
  assert.equal(success(await f.call('getOrder', { id: inquiry.id })).order.status, 'expired');
});

test('verified notification checks merchant, payer and amount; late payment requests refund without overselling', async () => {
  const f = fixture({ priced: true }); const first = await book(f, { people: 8 });
  const raw = await f.adapter.get(C.orders, first.id);
  const transaction = { appid: 'app-id', mchid: 'merchant-id', attach: first.id, trade_state: 'SUCCESS',
    out_trade_no: `W${first.id.slice(2, 32)}`, transaction_id: 'late-wechat-payment', payer: { openid: 'alice' }, amount: { total: 40000, currency: 'CNY' } };
  await assert.rejects(() => f.service.applyPaymentNotification({ ...transaction, appid: 'wrong-app' }), { code: 'PAYMENT_MISMATCH' });
  await assert.rejects(() => f.service.applyPaymentNotification({ ...transaction, amount: { total: 1, currency: 'CNY' } }), { code: 'PAYMENT_MISMATCH' });
  f.advance(16); await book(f, { requestId: 'request-0002', people: 8 }, 'bob');
  await f.service.applyPaymentNotification(transaction);
  const paid = await f.adapter.get(C.orders, first.id);
  assert.equal(paid.status, 'refund_requested'); assert.equal(paid.paidCents, raw.amountCents);
  assert.equal(D.usedCapacity(await f.adapter.get(C.inventory, '2026-11-02_1000')), 8);
  await f.service.applyPaymentNotification(transaction); // Replay remains idempotent.
});

test('ordinary action dispatch cannot invoke settlement or scheduler reconciliation', async () => {
  const f = fixture();
  rejected(await f.call('applyPaymentNotification', { paid: true }), 'UNKNOWN_ACTION');
  rejected(await f.call('reconcilePayments', { token: 'forged' }, 'admin'), 'UNKNOWN_ACTION');
});

test('memory transaction rollbacks are atomic', async () => {
  const f = fixture();
  await assert.rejects(() => f.adapter.transaction(async tx => {
    await tx.set(C.orders, 'rollback-test', { paidCents: 999 });
    throw new Error('rollback');
  }));
  assert.equal(await f.adapter.get(C.orders, 'rollback-test'), null);
});

test('overlapping and non-two-hour server slots are rejected', () => {
  const config = D.clone(sample);
  config.slots[1].start = '11:00'; config.slots[1].end = '13:00';
  assert.throws(() => D.configFromDocument(config), { code: 'CONFIG_INVALID' });
});
