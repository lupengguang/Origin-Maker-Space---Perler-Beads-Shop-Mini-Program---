'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createManagementServer } = require('./server');

const PREVIEW_ORIGIN = 'http://127.0.0.1:5173';
async function setup(t) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yuandian-customers-test-'));
  const dataFile = path.join(folder, 'store.json');
  const app = await createManagementServer({ mode: 'demo', dataFile, env: {} });
  const address = await app.listen(0);
  t.after(async () => { await app.close(); await fs.rm(folder, { recursive: true, force: true }); });
  const jar = new Map();
  async function request(url, body, origin) {
    const headers = body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin || address.origin };
    if (jar.size) headers.Cookie = [...jar].map(([key, value]) => key + '=' + value).join('; ');
    const response = await fetch(address.origin + url, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(';')[0], index = first.indexOf('='); jar.set(first.slice(0, index), first.slice(index + 1)); }
    const text = await response.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch (_) { /* 页面类响应保持文本 */ }
    return { status: response.status, body: parsed };
  }
  return { request,
    preview: body => request('/api/preview/login', body, PREVIEW_ORIGIN),
    action: (action, payload = {}) => request('/api/action', { action, payload }) };
}
function ok(result) { assert.equal(result.body.ok, true, JSON.stringify(result.body)); return result.body.data; }
function previewCustomer(result) { assert.equal(result.body.ok, true, JSON.stringify(result.body)); return result.body.customer; }

test('front-end login registers a customer and repeated logins keep the first profile', async t => {
  const f = await setup(t);
  const first = previewCustomer(await f.preview({ loginType: 'phone', phone: '13800001111', code: '123456', name: '林女士' }));
  assert.equal(first.name, '林女士');
  assert.equal(first.loginCount, 1);
  const created = first.createdAt;

  // 同一手机号再次登录并换了称呼：首次资料不被覆盖，只刷新登录时间与次数。
  const second = previewCustomer(await f.preview({ loginType: 'phone', phone: '13800001111', code: '123456', name: '林小女士' }));
  assert.equal(second.name, '林女士');
  assert.equal(second.createdAt, created);
  assert.equal(second.loginCount, 2);

  await f.request('/api/demo-login', { role: 'owner' });
  const list = ok(await f.action('adminCustomers'));
  assert.equal(list.customers.length, 1);
  assert.equal(list.customers[0].phone, '13800001111');
});

test('wechat login creates its own record next to phone logins', async t => {
  const f = await setup(t);
  previewCustomer(await f.preview({ loginType: 'phone', phone: '13800002222', code: '123456' }));
  const wx = previewCustomer(await f.preview({ loginType: 'wechat', openid: 'wx_demo_abc123' }));
  assert.equal(wx.loginType, 'wechat');
  await f.request('/api/demo-login', { role: 'owner' });
  const list = ok(await f.action('adminCustomers'));
  assert.deepEqual(list.customers.map(item => item.loginType).sort(), ['phone', 'wechat']);
});

test('annotation stores tags and notes without touching login fields', async t => {
  const f = await setup(t);
  const login = previewCustomer(await f.preview({ loginType: 'phone', phone: '13900005678', code: '123456', name: '周先生' }));
  const id = login.id;
  await f.request('/api/demo-login', { role: 'owner' });
  const annotated = ok(await f.action('customerAnnotate', { id, note: '需要发票', tags: ['常客', '拼豆'] }));
  assert.deepEqual(annotated.customer.tags, ['常客', '拼豆']);
  assert.equal(annotated.customer.note, '需要发票');
  assert.equal(annotated.customer.name, '周先生');
  assert.equal(annotated.customer.createdAt, login.createdAt);

  // 再次登录不会清掉后台标注。
  const again = previewCustomer(await f.preview({ loginType: 'phone', phone: '13900005678', code: '123456' }));
  assert.deepEqual(again.tags, ['常客', '拼豆']);
  assert.equal(again.note, '需要发票');

  const longTag = await f.action('customerAnnotate', { id, tags: ['这个标签实在太长了'] });
  assert.equal(longTag.body.error.code, 'INVALID_TAG');
  const missing = await f.action('customerAnnotate', { id: 'phone_13700000000', note: '不存在' });
  assert.equal(missing.body.error.code, 'CUSTOMER_NOT_FOUND');
});

test('customer list stays closed before login', async t => {
  const f = await setup(t);
  assert.equal((await f.action('adminCustomers')).status, 401);
  assert.equal((await f.action('customerAnnotate', { id: 'phone_13800000000' })).status, 401);
});
