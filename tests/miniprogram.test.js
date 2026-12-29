'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const base = path.resolve(__dirname, '../miniprogram');
const catalog = require('../miniprogram/utils/catalog');
const format = require('../miniprogram/utils/format');
const copy = data => JSON.parse(JSON.stringify(data));

function apiFor(config = { mode: 'demo', cloudEnv: '' }, cloudResult) {
  let storage = {};
  const wx = {
    getStorageSync: key => storage[key] && copy(storage[key]),
    setStorageSync: (key, value) => { storage[key] = copy(value); },
    cloud: { callFunction: async () => cloudResult }
  };
  const file = path.join(base, 'utils/api.js');
  const ownRequire = createRequire(file);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { module, exports: module.exports, wx,
    require: name => name === '../app.config' ? config : ownRequire(name), Date, console });
  return module.exports;
}
function payload(index, overrides = {}) {
  return { serviceId: 'bead', date: format.dateString(new Date(Date.now() + 2 * 86400000)),
    slotId: '1000', people: 1, contact: { name: '体验测试', phone: '13800000000' }, acceptedTerms: true,
    requestId: 'ui-test-request-' + index, ...overrides };
}

test('演示使用原点品牌、8座共享名额，重复提交只保留一个订单', async () => {
  const api = apiFor();
  const { store } = await api.call('bootstrap');
  assert.equal(store.name, '原点创客空间'); assert.equal(store.capacity, 8);
  const input = payload(1);
  const first = await api.call('createBooking', input);
  const retry = await api.call('createBooking', input);
  assert.equal(first.order.id, retry.order.id);
  assert.equal((await api.call('listOrders')).orders.length, 1);
  assert.equal((await api.call('availability', input)).slots[0].remaining, 7);
});
test('三类体验共享余位，满座拒绝，取消只释放自己的名额', async () => {
  const api = apiFor(); let first;
  for (let i = 0; i < 8; i++) {
    const result = await api.call('createBooking', payload(i, { serviceId: ['bead', 'print-intro', 'laser-intro'][i % 3] }));
    if (!i) first = result.order;
  }
  await assert.rejects(api.call('createBooking', payload(10)));
  await api.call('cancelOrder', { id: first.id });
  assert.equal((await api.call('availability', payload(99))).slots[0].remaining, 1);
  await assert.rejects(api.call('adminUpdate', { id: first.id, status: 'paid' }));
});
test('后台占位与客户共享库存，释放占位幂等且不损伤客户订单', async () => {
  const api = apiFor();
  await api.call('createBooking', payload(1));
  const { block } = await api.call('adminBlock', { date: payload(1).date, slotId: '1000', people: 3, note: '测试团体占位' });
  assert.equal((await api.call('availability', payload(1))).slots[0].remaining, 4);
  await api.call('adminUnblock', { id: block.id });
  await api.call('adminUnblock', { id: block.id });
  assert.equal((await api.call('availability', payload(1))).slots[0].remaining, 7);
});
test('演示付款不会标记已付，无实际付款记录不可登记退款', async () => {
  const api = apiFor(); const { order } = await api.call('createBooking', payload(1));
  assert.equal((await api.call('getPayment', { id: order.id })).enabled, false);
  assert.equal((await api.call('getOrder', { id: order.id })).order.status, 'pending_payment');
  await assert.rejects(api.call('adminRecordRefund', { id: order.id, reference: 'example-reference' }));
});
test('云模式错误直报，不静默回退本机演示', async () => {
  await assert.rejects(apiFor({ mode: 'cloud', cloudEnv: '' }).call('bootstrap'), { code: 'CONFIG_ERROR' });
  await assert.rejects(apiFor({ mode: 'cloud', cloudEnv: 'configured-env' }, { result: { ok: false,
    error: { code: 'FORBIDDEN', message: '未授权' } } }).call('adminList'), { code: 'FORBIDDEN' });
});
test('北京日期固定UTC+8，支付异常禁止付款且提供明确状态标签', () => {
  assert.equal(format.dateString(new Date('2026-11-01T17:30:00Z')), '2026-11-02');
  assert.equal(format.formatOrder({ status: 'refund_requested' }).statusLabel, '待人工退款');
  assert.equal(format.formatOrder({ status: 'refund_recorded' }).statusLabel, '退款已人工核对');
  assert.equal(format.formatOrder({ status: 'pending_payment', amountCents: 1, paymentCheckPending: true }).canPay, false);
});
test('所有原生页面事件都有方法，模板不使用HTML标签', () => {
  const app = require('../miniprogram/app.json');
  for (const path of ['pages/me/index', 'pages/works/index', 'pages/membership/index', 'pages/work-photo/index']) assert.ok(app.pages.includes(path));
  const nativeTags = new Set(['view', 'text', 'button', 'input', 'textarea', 'picker', 'scroll-view', 'image',
    'navigator', 'block', 'label', 'switch', 'checkbox', 'checkbox-group', 'radio', 'radio-group', 'form',
    'icon', 'rich-text', 'progress', 'swiper', 'swiper-item', 'cover-view', 'cover-image', 'map', 'canvas',
    'video', 'slot', 'template', 'import', 'include', 'wxs']);
  for (const page of app.pages) {
    const file = path.join(base, page + '.js'); let definition;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: value => { definition = value; },
      require: createRequire(file), wx: {}, getApp: () => ({ globalData: {} }), Date, console });
    const template = fs.readFileSync(path.join(base, page + '.wxml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const match of template.matchAll(/\b(?:bind|catch):?[a-z]+\s*=\s*["']([A-Za-z_]\w*)["']/g)) {
      assert.equal(typeof definition[match[1]], 'function', page + ' 缺少事件 ' + match[1]);
    }
    for (const match of template.matchAll(/<([a-z][a-z\d-]*)\b/g)) {
      assert.ok(nativeTags.has(match[1]), page + ' 使用非原生标签 ' + match[1]);
    }
  }
});
