'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createManagementServer, hashPassword, AUDIT_COLLECTION } = require('./server');
const { createStore, cloudbaseAdapter, seedDemo } = require('./store');
const { memoryAdapter } = require('../cloudfunctions/shop/adapters');
const { createShopService } = require('../cloudfunctions/shop/service');

let passwordHash;
async function accounts() {
  passwordHash ||= await hashPassword('local-test-password-123');
  return [{ username: 'owner-test', name: '测试店主', role: 'owner', passwordHash }, { username: 'staff-test', name: '测试店员', role: 'staff', passwordHash }];
}
async function setup(t, options = {}) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yuandian-management-test-'));
  const dataFile = path.join(folder, 'store.json');
  let app = await createManagementServer({ mode: 'demo', dataFile, env: {}, ...options });
  let address = await app.listen(0);
  t.after(async () => { await app.close(); await fs.rm(folder, { recursive: true, force: true }); });
  function browser() {
    const jar = new Map();
    async function request(url, input = {}) {
      const method = input.method || (input.body === undefined ? 'GET' : 'POST');
      const headers = { ...(method === 'POST' ? { 'Content-Type': 'application/json', Origin: address.origin } : {}), ...input.headers };
      if (jar.size) headers.Cookie = [...jar].map(([key, value]) => key + '=' + value).join('; ');
      const response = await fetch(address.origin + url, { method, headers, body: input.body === undefined ? undefined : JSON.stringify(input.body) });
      for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(';')[0], index = first.indexOf('='); if (first.slice(index + 1)) jar.set(first.slice(0, index), first.slice(index + 1)); else jar.delete(first.slice(0, index)); }
      const text = await response.text();
      const body = response.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : text;
      return { response, body, status: response.status, text };
    }
    return { request, jar, async login(role = 'owner') { const result = await request('/api/demo-login', { body: { role } }); assert.equal(result.status, 200, result.text); return result; },
      action(action, payload = {}) { return request('/api/action', { body: { action, payload } }); } };
  }
  return { folder, dataFile, browser, get app() { return app; }, get address() { return address; },
    async restart() { await app.close(); app = await createManagementServer({ mode: 'demo', dataFile, env: {}, ...options }); address = await app.listen(0); } };
}
function ok(result) { assert.equal(result.body.ok, true, result.text); return result.body.data; }

test('demo binds only loopback, issues HttpOnly sessions, supports login and logout', async t => {
  const f = await setup(t), browser = f.browser();
  assert.equal(f.app.server.address().address, '127.0.0.1');
  assert.deepEqual((await browser.request('/api/session')).body, { user: null, mode: 'demo' });
  assert.equal((await browser.action('adminList')).status, 401);
  const login = await browser.login('staff');
  assert.equal(login.body.user.role, 'staff');
  const cookie = login.response.headers.get('set-cookie'); assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  assert.ok(ok(await browser.action('adminList')).orders.length >= 4);
  await browser.request('/api/logout', { body: {} });
  assert.equal((await browser.request('/api/session')).body.user, null);
  assert.equal((await browser.action('adminList')).status, 401);
});

test('both roles have the same management and refund permissions; no action can invent payment', async t => {
  const f = await setup(t), owner = f.browser(), staff = f.browser();
  await owner.login('owner'); await staff.login('staff');
  const seed = ok(await owner.action('adminList')).orders.find(order => order.id === 'DEMO-REFUND-001');
  assert.equal(seed.isDemo, true); assert.equal(seed.paymentSimulation, true);
  assert.equal(ok(await staff.action('adminRecordRefund', { id: seed.id, reference: 'DEMO-ONLY-REFUND-001' })).order.status, 'refund_recorded');
  assert.equal(ok(await owner.action('adminRecordRefund', { id: seed.id, reference: 'DEMO-ONLY-REFUND-001' })).order.paidCents, seed.paidCents);
  const forbidden = await staff.action('adminUpdate', { id: 'DEMO-PRINT-001', status: 'paid', paidCents: 500 });
  assert.equal(forbidden.body.ok, false); assert.equal(forbidden.body.error.code, 'FORBIDDEN');
  assert.equal((await staff.action('settlePaid', { id: 'DEMO-PRINT-001' })).status, 403);
  const audits = [];
  for (const file of [JSON.parse(await fs.readFile(f.dataFile, 'utf8'))]) audits.push(...Object.values(file.collections[AUDIT_COLLECTION]));
  assert.ok(audits.some(record => record.actor.role === 'staff' && record.action === 'adminRecordRefund'));
  assert.ok(audits.some(record => record.actor.role === 'owner' && record.action === 'adminRecordRefund'));
});

test('server rejects cross-origin, same-site cross-port, missing-origin and non-JSON writes', async t => {
  const f = await setup(t), browser = f.browser(); await browser.login();
  for (const headers of [{ Origin: 'https://attacker.invalid' }, { Origin: 'null' }, { Origin: '' }, { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'http://127.0.0.1:1' }]) {
    const result = await browser.request('/api/action', { headers, body: { action: 'adminUpdate', payload: { id: 'DEMO-PRINT-001', quoteCents: 1 } } });
    assert.equal(result.status, 403); assert.equal(result.body.error.code, 'CROSS_SITE_FORBIDDEN');
  }
  assert.equal((await browser.request('/api/action', { headers: { 'Content-Type': 'text/plain' }, body: { action: 'adminList' } })).status, 415);
  assert.equal(ok(await browser.action('adminFindOrder', { id: 'DEMO-PRINT-001' })).order.quoteCents, null);
});

test('server renders only fixed static files and blocks framing, traversal and DNS rebinding hosts', async t => {
  const f = await setup(t), browser = f.browser();
  for (const file of ['/', '/app.js', '/style.css', '/equipment.js', '/equipment.css', '/board.js', '/board.css', '/motion.js', '/motion.css']) assert.equal((await browser.request(file)).status, 200);
  const main = await browser.request('/'); assert.match(main.response.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(main.response.headers.get('x-frame-options'), 'DENY');
  for (const file of ['/server.js', '/store.json', '/package.json', '/%2e%2e/cloudfunctions/shop/payment.js', '/data/store.json']) assert.equal((await browser.request(file)).status, 404);
  // fetch intentionally rewrites/forbids Host, so verify the raw HTTP Host boundary with node:http.
  const status = await new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port: f.address.port, path: '/api/session', headers: { Host: 'attacker.invalid' } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
  });
  assert.equal(status, 403);
});

test('quotes and shared seat blocks survive restart, sessions do not, and duplicate writers are refused', async t => {
  const f = await setup(t), browser = f.browser(); await browser.login();
  const initial = ok(await browser.action('adminList')).orders.find(order => order.type === 'booking');
  ok(await browser.action('adminUpdate', { id: 'DEMO-PRINT-001', quoteCents: 25600 }));
  const block = ok(await browser.action('adminBlock', { date: initial.date, slotId: initial.slotId, people: 3, note: '重启测试占位' })).block;
  await assert.rejects(createStore({ mode: 'demo', dataFile: f.dataFile }), { code: 'STORE_LOCKED' });
  await f.restart();
  assert.equal((await browser.request('/api/session')).body.user, null);
  await browser.login();
  assert.equal(ok(await browser.action('adminFindOrder', { id: 'DEMO-PRINT-001' })).order.quoteCents, 25600);
  assert.ok(ok(await browser.action('adminList')).blocks.some(item => item.id === block.id));
  assert.equal(ok(await browser.action('adminSeatDay', { date: initial.date })).slots[0].remaining, 3);
  ok(await browser.action('adminUnblock', { id: block.id }));
  assert.equal(ok(await browser.action('adminSeatDay', { date: initial.date })).slots[0].remaining, 6);
});

test('seat-day overview is read only, includes all service orders and payment locks, and exact lookup finds old records', async t => {
  const f = await setup(t), browser = f.browser(); await browser.login();
  const booking = ok(await browser.action('adminList')).orders.find(order => order.type === 'booking');
  const inv = await f.app.adapter.get('shop_inventory', booking.date + '_1000');
  inv.reservations['payment-lock'] = { kind: 'payment_hold', people: 2, expiresAt: '2000-01-01T00:00:00Z' };
  await f.app.adapter.set('shop_inventory', booking.date + '_1000', inv);
  const overview = ok(await browser.action('adminSeatDay', { date: booking.date })); assert.equal(overview.slots[0].remaining, 4);
  const before = await fs.readFile(f.dataFile, 'utf8');
  ok(await browser.action('adminSeatDay', { date: '2099-01-01' }));
  assert.equal(await fs.readFile(f.dataFile, 'utf8'), before);
  await f.app.adapter.set('shop_orders', 'OLD-ORDER-TEST', { ...booking, id: 'OLD-ORDER-TEST', createdAt: '2000-01-01T00:00:00Z', ownerOpenid: 'private', fingerprint: 'hidden' });
  const old = ok(await browser.action('adminFindOrder', { id: 'OLD-ORDER-TEST' })).order;
  assert.equal(old.id, 'OLD-ORDER-TEST'); assert.equal(old.ownerOpenid, undefined); assert.equal(old.fingerprint, undefined);
});

test('configured password accounts work and repeated bad attempts are rate limited', async t => {
  const f = await setup(t, { users: await accounts(), loginLimit: 3 }), browser = f.browser();
  const login = await browser.request('/api/login', { body: { username: 'staff-test', password: 'local-test-password-123' } });
  assert.equal(login.status, 200); assert.equal(login.body.user.role, 'staff');
  assert.equal((await browser.request('/api/session')).body.user.name, '测试店员');
  for (let index = 0; index < 3; index++) assert.equal((await browser.request('/api/login', { body: { username: 'wrong-user', password: 'wrong-password' } })).status, 401);
  assert.equal((await browser.request('/api/login', { body: { username: 'wrong-user', password: 'wrong-password' } })).status, 429);
});

test('demo customer orders arrive in management and quotes return; cookies never confer management permissions', async t => {
  const f = await setup(t), customer = f.browser(), stranger = f.browser(), manager = f.browser();
  assert.equal((await customer.request('/customer')).status, 200);
  assert.equal((await stranger.request('/customer')).status, 200);
  assert.equal((await customer.request('/customer.js')).status, 200);
  assert.equal((await customer.action('adminList')).status, 401);
  const result = await customer.request('/api/customer', { body: { action: 'createInquiry', payload: { type: 'print', contact: { name: '顾客联调', phone: '13800138000' },
    requirements: '顾客联调：打印一个展览模型', files: [], acceptedTerms: true, requestId: 'customer-request-0001', ownerOpenid: 'admin' } } });
  const order = ok(result).order;
  await manager.login();
  assert.ok(ok(await manager.action('adminList')).orders.some(item => item.id === order.id));
  ok(await manager.action('adminUpdate', { id: order.id, quoteCents: 8900 }));
  assert.equal(ok(await customer.request('/api/customer', { body: { action: 'getOrder', payload: { id: order.id } } })).order.quoteCents, 8900);
  const other = await stranger.request('/api/customer', { body: { action: 'getOrder', payload: { id: order.id } } });
  assert.equal(other.body.ok, false); assert.equal(other.body.error.code, 'ORDER_NOT_FOUND');
  const attack = await customer.request('/api/customer', { body: { action: 'adminUpdate', payload: { id: order.id, status: 'paid' } } });
  assert.equal(attack.status, 403);
  assert.equal(ok(await customer.request('/api/customer', { body: { action: 'listOrders', payload: {} } })).orders.length, 1);
  await f.restart(); // Guest cookie mapping is persisted separately from management sessions.
  assert.equal(ok(await customer.request('/api/customer', { body: { action: 'getOrder', payload: { id: order.id } } })).order.quoteCents, 8900);
});

test('cloud startup is fail-closed for absent credentials/configuration and never seeds demo data', async () => {
  await assert.rejects(createStore({ mode: 'cloud', env: {} }), { code: 'CLOUD_CONFIG_MISSING' });
  await assert.rejects(createManagementServer({ mode: 'cloud', env: { MANAGEMENT_USERS_FILE: path.join(os.tmpdir(), 'yuandian-absent-users-' + process.pid + '.json') } }), { code: 'AUTH_CONFIG_INVALID' });
  let writes = 0;
  const sdk = { init: () => ({ database: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ data: [] }), set: async () => { writes++; } }) }) }) }) };
  await assert.rejects(createStore({ mode: 'cloud', env: { CLOUDBASE_ENV_ID: 'test', CLOUDBASE_SECRET_ID: 'test', CLOUDBASE_SECRET_KEY: 'test' }, cloudSdk: sdk }), { code: 'CLOUD_STORE_UNCONFIGURED' });
  assert.equal(writes, 0);
});

test('cloud server exposes neither demo-login nor customer endpoints', async t => {
  const f = await setup(t, { mode: 'cloud', users: await accounts(), adapter: memoryAdapter(seedDemo()), allowInsecureCloudForTests: true, secureCookie: false }), browser = f.browser();
  for (const url of ['/customer', '/customer.js']) assert.equal((await browser.request(url)).status, 404);
  assert.equal((await browser.request('/api/demo-login', { body: { role: 'owner' } })).status, 404);
  assert.equal((await browser.request('/api/customer', { body: { action: 'bootstrap' } })).status, 404);
  assert.equal((await browser.request('/api/login', { body: { username: 'owner-test', password: 'local-test-password-123' } })).status, 200);
});

test('real cloud mode requires an HTTPS origin and Secure cookies before starting', async () => {
  await assert.rejects(createManagementServer({ mode: 'cloud', env: {}, users: await accounts(), adapter: memoryAdapter() }), { code: 'HTTPS_CONFIG_REQUIRED' });
  await assert.rejects(createManagementServer({ mode: 'cloud', env: {}, users: await accounts(), origin: 'http://localhost:4318', adapter: memoryAdapter() }), { code: 'HTTPS_CONFIG_REQUIRED' });
});

test('CloudBase adapter unwraps document arrays and writes raw data rather than wx SDK wrapper', async () => {
  const calls = [];
  const db = { collection: name => ({ doc: id => ({ get: async () => ({ data: [{ _id: id, title: 'cloud' }] }),
    set: async data => { calls.push({ name, id, data }); }, remove: async () => {} }) }), runTransaction: (fn, retries) => { assert.equal(retries, 5); return fn(db); } };
  const adapter = cloudbaseAdapter(db);
  assert.equal((await adapter.get('shop_orders', 'real-id')).title, 'cloud');
  await adapter.transaction(async tx => tx.set('shop_orders', 'real-id', { _id: 'real-id', title: 'raw-title' }));
  assert.deepEqual(calls[0], { name: 'shop_orders', id: 'real-id', data: { title: 'raw-title' } });
});

test('deleting cloud config after startup fails every runtime and transaction read without demo fallback', async () => {
  let configured = true, writes = 0;
  const main = seedDemo().shop_config.main;
  const db = { collection: name => ({ doc: () => ({
    get: async () => ({ data: name === 'shop_config' && configured ? [main] : [] }),
    set: async () => { writes++; }, remove: async () => {}
  }) }), runTransaction: fn => fn(db) };
  const adapter = cloudbaseAdapter(db);
  assert.equal((await adapter.get('shop_config', 'main')).store.name, '原点创客空间');
  configured = false; // Simulate external deletion while the same server/adapter remains running.
  await assert.rejects(adapter.get('shop_config', 'main'), { code: 'CLOUD_STORE_UNCONFIGURED' });
  await assert.rejects(adapter.transaction(tx => tx.get('shop_config', 'main')), { code: 'CLOUD_STORE_UNCONFIGURED' });
  const service = createShopService({ adapter });
  const response = await service.dispatch({ action: 'bootstrap' });
  assert.equal(response.ok, false); assert.equal(response.data, undefined);
  assert.equal(writes, 0);
});

test('a second desk cannot advance an order using a stale stage', async t => {
  const f = await setup(t), owner = f.browser(), staff = f.browser();
  await owner.login('owner');
  await staff.login('staff');
  const id = 'DEMO-BOOKING-001';
  const first = ok(await owner.action('adminUpdate', { id, expectedStatus: 'confirmed', status: 'processing' })).order;
  assert.equal(first.status, 'processing');
  const stale = await staff.action('adminUpdate', { id, expectedStatus: 'confirmed', status: 'completed' });
  assert.equal(stale.body.error.code, 'ORDER_CHANGED');
  const latest = ok(await staff.action('adminFindOrder', { id })).order;
  assert.equal(latest.status, 'processing');
  assert.equal(latest.paidCents, first.paidCents);
});

test('accounts can come from users.json next to the data file, including Chinese names', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yuandian-users-test-'));
  const dataFile = path.join(folder, 'store.json');
  await fs.writeFile(path.join(folder, 'users.json'), JSON.stringify([{ username: '森钰科技', name: '森钰科技', role: 'owner', passwordHash: await hashPassword('123456') }]));
  const app = await createManagementServer({ mode: 'demo', dataFile, env: {} });
  const address = await app.listen(0);
  t.after(async () => { await app.close(); await fs.rm(folder, { recursive: true, force: true }); });
  const post = path => fetch(address.origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: address.origin }, body: JSON.stringify({ username: '森钰科技', password: '123456' }) });
  const login = await post('/api/login');
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.name, '森钰科技');
  const wrong = await fetch(address.origin + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: address.origin }, body: JSON.stringify({ username: '森钰科技', password: '654321' }) });
  assert.equal(wrong.status, 401);
});
