'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { TRANSITIONS } = require('../cloudfunctions/shop/service');

function rules() {
  const window = {}, document = { documentElement: { dataset: {} } };
  const source = fs.readFileSync(path.join(__dirname, 'board.js'), 'utf8').replace('window.OrderBoard = Object.freeze({', 'window.__Board = Board; window.OrderBoard = Object.freeze({');
  vm.runInNewContext(source, { window, document, console });
  return window;
}
const context = rules();
const api = context.OrderBoard;
const work = override => ({ id: 'order-one', type: 'print', status: 'submitted', quoteCents: null, ...override });

test('五列映射明确，支付核对/付款异常不混入生产列', () => {
  assert.deepEqual(Array.from(api.stages, stage => stage.id), ['inbox', 'confirmed', 'processing', 'ready', 'completed']);
  for (const status of ['submitted', 'quoted', 'pending_review', 'pending']) assert.equal(api.stageFor(work({ status })), 'inbox');
  for (const status of ['confirmed', 'processing', 'ready', 'completed']) assert.equal(api.stageFor(work({ status })), status);
  for (const status of ['pending_payment', 'cancelled', 'expired', 'refund_requested', 'payment_exception', 'refund_recorded', 'refunded', 'paid', 'unknown']) assert.equal(api.stageFor(work({ status })), null);
  assert.equal(api.stageFor(work({ status: 'confirmed', paymentCheckPending: true })), null);
  assert.equal(api.stageFor(work({ status: 'processing', paymentException: '金额不符' })), null);
  assert.equal(api.stageFor(null), null);
});
test('未报价询价只进详情，已报价和无待核对交易的预约可以确认履约', () => {
  assert.equal(api.allowedTargets(work()).length, 0);
  assert.deepEqual(Array.from(api.allowedTargets(work({ type: 'booking' }))), ['confirmed']);
  assert.deepEqual(Array.from(api.allowedTargets(work({ status: 'quoted', quoteCents: 12850 }))), ['confirmed']);
  for (const quoteCents of [null, 0, -1, '12850', 1.5]) assert.equal(api.allowedTargets(work({ status: 'quoted', quoteCents })).length, 0);
  assert.equal(api.allowedTargets(work({ status: 'quoted', quoteCents: 12850, type: 'booking' })).length, 0);
});
test('不能绕过支付核对或占位到期，也不提供手工确认付款', () => {
  const quoted = work({ status: 'quoted', quoteCents: 12850, paymentIntent: true });
  assert.equal(api.allowedTargets(quoted).length, 0);
  assert.deepEqual(Array.from(api.allowedTargets({ ...quoted, paymentClosed: true })), ['confirmed']);
  assert.equal(api.allowedTargets(work({ type: 'booking', holdExpiresAt: '2000-01-01T00:00:00Z' })).length, 0);
  for (const status of ['pending_payment', 'pending_review', 'pending', 'refund_requested', 'payment_exception', 'completed']) assert.equal(api.allowedTargets(work({ status })).length, 0);
  for (const status of ['submitted', 'quoted', 'confirmed', 'processing', 'ready']) {
    for (const type of ['booking', 'print', 'laser', 'group']) {
      const targets = api.allowedTargets(work({ status, type, quoteCents: 12850 }));
      assert.ok(Array.from(targets).every(target => TRANSITIONS[status].includes(target)));
      assert.ok(!Array.from(targets).includes('paid'));
    }
  }
});
test('推进只包含服务端许可的前进动作，不提供后退或取消付款的拖拽动作', () => {
  assert.deepEqual(Array.from(api.allowedTargets(work({ status: 'confirmed' }))), ['processing', 'completed']);
  assert.deepEqual(Array.from(api.allowedTargets(work({ status: 'processing' }))), ['ready', 'completed']);
  assert.deepEqual(Array.from(api.allowedTargets(work({ status: 'ready' }))), ['completed']);
  assert.equal(api.focusStage({}, 'inbox'), false);
});
test('父级重载已启动跨列动画时只解锁，不二次render打断；无新数据或取消时不伪造成功', async () => {
  function boardFixture(mode) {
    const board = Object.create(context.__Board.prototype);
    const order = work({ status: 'confirmed' });
    let renders = 0, unlocks = 0, flight = false, lastMessage = '';
    Object.assign(board, { orders: [order], dataVersion: 1, pending: null, cards: new Map(),
      renderCards() { renders++; if (renders > 1) flight = false; },
      syncPendingControls() { unlocks++; },
      announce(message) { lastMessage = message; },
      options: { async move(id, from, to) {
        assert.equal(id, order.id); assert.equal(from, 'confirmed'); assert.equal(to, 'processing');
        if (mode === 'cancel') return false;
        if (mode === 'reload') { board.orders = [{ ...order, status: to }]; board.dataVersion++; flight = true; }
        return true;
      } }
    });
    return { board, result: () => ({ renders, unlocks, flight, lastMessage }) };
  }
  const updated = boardFixture('reload'); await updated.board.requestMove('order-one', 'processing');
  assert.equal(updated.result().renders, 1); assert.equal(updated.result().unlocks, 1); assert.equal(updated.result().flight, true);
  assert.match(updated.result().lastMessage, /已进入制作中/);
  const stale = boardFixture('no-reload'); await stale.board.requestMove('order-one', 'processing');
  assert.equal(stale.board.orders[0].status, 'confirmed'); assert.match(stale.result().lastMessage, /尚未更新/);
  const cancelled = boardFixture('cancel'); await cancelled.board.requestMove('order-one', 'processing');
  assert.equal(cancelled.board.orders[0].status, 'confirmed'); assert.match(cancelled.result().lastMessage, /未确认/);
});
