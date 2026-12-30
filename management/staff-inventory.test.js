'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createManagementServer, hashPassword } = require('./server');

async function setup(t, options = {}) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yuandian-ops-test-'));
  const dataFile = path.join(folder, 'store.json');
  const app = await createManagementServer({ mode: 'demo', dataFile, env: {}, ...options });
  const address = await app.listen(0);
  t.after(async () => { await app.close(); await fs.rm(folder, { recursive: true, force: true }); });
  const jar = new Map();
  async function request(url, body) {
    const headers = body === undefined ? {} : { 'Content-Type': 'application/json', Origin: address.origin };
    if (jar.size) headers.Cookie = [...jar].map(([key, value]) => key + '=' + value).join('; ');
    const response = await fetch(address.origin + url, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(';')[0], index = first.indexOf('='); jar.set(first.slice(0, index), first.slice(index + 1)); }
    const text = await response.text();
    return { status: response.status, body: JSON.parse(text) };
  }
  await request('/api/demo-login', { role: 'owner' });
  return { request, dataFile, action: (action, payload = {}) => request('/api/action', { action, payload }) };
}
function ok(result) { assert.equal(result.body.ok, true, JSON.stringify(result.body)); return result.body.data; }

test('staff week reports seven days and demo accounts', async t => {
  const f = await setup(t);
  const week = ok(await f.action('staffWeek', { start: '2026-12-30' }));
  assert.equal(week.days.length, 7);
  assert.equal(week.start, '2026-12-28');
  assert.equal(week.end, '2027-01-03');
  assert.deepEqual(week.people.map(person => person.key).sort(), ['user:demo-owner', 'user:demo-staff']);
  assert.deepEqual(week.shifts.map(shift => shift.id), ['morning', 'evening', 'full', 'rest']);
});

test('staff save week persists shifts and validates input', async t => {
  const f = await setup(t);
  const saved = ok(await f.action('staffSaveWeek', { start: '2026-12-28', days: [
    { date: '2026-12-28', entries: [{ key: 'user:demo-owner', name: '演示店主', shift: 'morning' }, { key: 'user:demo-staff', name: '演示店员', shift: 'rest' }] },
    { date: '2026-12-29', entries: [{ key: 'user:demo-owner', name: '演示店主', shift: 'full' }] }
  ] }));
  assert.equal(saved.plan['2026-12-28']['user:demo-owner'], 'morning');
  assert.equal(saved.plan['2026-12-28']['user:demo-staff'], 'rest');
  assert.equal(saved.plan['2026-12-29']['user:demo-owner'], 'full');
  assert.equal(saved.plan['2026-12-30'] && saved.plan['2026-12-30']['user:demo-owner'], undefined);
  const reread = ok(await f.action('staffWeek', { start: '2026-12-31' }));
  assert.equal(reread.plan['2026-12-28']['user:demo-owner'], 'morning');
  const wrongWeek = await f.action('staffSaveWeek', { start: '2026-12-28', days: [{ date: '2027-01-11', entries: [] }] });
  assert.equal(wrongWeek.body.ok, false);
  assert.equal(wrongWeek.body.error.code, 'INVALID_INPUT');
  const badShift = await f.action('staffSaveWeek', { start: '2026-12-28', days: [{ date: '2026-12-28', entries: [{ key: 'user:demo-owner', shift: 'midnight' }] }] });
  assert.equal(badShift.body.ok, false);
  assert.equal(badShift.body.error.code, 'INVALID_INPUT');
});

test('custom staff can be added and removed from the roster', async t => {
  const f = await setup(t);
  const added = ok(await f.action('staffAdd', { name: '小林', note: '周末兼职' }));
  assert.match(added.staff.key, /^staff:/);
  const week = ok(await f.action('staffWeek', { start: '2026-12-28' }));
  assert.equal(week.people.filter(person => person.custom).length, 1);
  assert.equal(week.people.find(person => person.custom).note, '周末兼职');
  const duplicate = await f.action('staffAdd', { name: '小林' });
  assert.equal(duplicate.body.error.code, 'DUPLICATE_STAFF');
  ok(await f.action('staffRemove', { id: added.staff.key.slice('staff:'.length) }));
  const after = ok(await f.action('staffWeek', { start: '2026-12-28' }));
  assert.equal(after.people.filter(person => person.custom).length, 0);
});

test('material archive, moves and low stock summary', async t => {
  const f = await setup(t);
  const created = ok(await f.action('materialSave', { name: '拼豆 5mm 白色', category: '拼豆', unit: '克', safeStock: 200, stock: 500 }));
  assert.equal(created.material.stock, 500);
  let list = ok(await f.action('materialList'));
  assert.equal(list.summary.count, 1);
  assert.equal(list.summary.lowCount, 0);
  assert.equal(list.logs.length, 1);
  assert.equal(list.logs[0].kind, 'in');

  const out = ok(await f.action('materialMove', { id: created.material.id, kind: 'out', quantity: 350, note: '课堂领用' }));
  assert.equal(out.material.stock, 150);
  list = ok(await f.action('materialList'));
  assert.equal(list.summary.lowCount, 1);
  assert.deepEqual(list.summary.lowNames, ['拼豆 5mm 白色']);
  assert.equal(list.logs[0].kind, 'out');
  assert.equal(list.logs[0].before, 500);
  assert.equal(list.logs[0].after, 150);

  const tooMuch = await f.action('materialMove', { id: created.material.id, kind: 'out', quantity: 999 });
  assert.equal(tooMuch.body.ok, false);
  assert.equal(tooMuch.body.error.code, 'INSUFFICIENT_STOCK');
  const adjusted = ok(await f.action('materialMove', { id: created.material.id, kind: 'adjust', quantity: 400, note: '月末盘点' }));
  assert.equal(adjusted.material.stock, 400);
  const duplicate = await f.action('materialSave', { name: '拼豆 5mm 白色', category: '拼豆', unit: '克' });
  assert.equal(duplicate.body.error.code, 'DUPLICATE_MATERIAL');
  const missing = await f.action('materialMove', { id: 'mat-not-exist', kind: 'in', quantity: 1 });
  assert.equal(missing.body.error.code, 'MATERIAL_NOT_FOUND');
});

test('staff and inventory actions require a signed-in account', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yuandian-ops-test-'));
  const app = await createManagementServer({ mode: 'demo', dataFile: path.join(folder, 'store.json'), env: {} });
  const address = await app.listen(0);
  t.after(async () => { await app.close(); await fs.rm(folder, { recursive: true, force: true }); });
  for (const action of ['staffWeek', 'materialList', 'staffSaveWeek', 'materialMove']) {
    const response = await fetch(address.origin + '/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: address.origin }, body: JSON.stringify({ action, payload: {} }) });
    assert.equal(response.status, 401, action);
  }
});

test('accounts flagged schedule:false can log in but stay out of the roster', async t => {
  const passwordHash = await hashPassword('123456');
  const f = await setup(t, { users: [
    { username: '顾晟羽', name: '顾晟羽', role: 'owner', passwordHash },
    { username: '王宇欣', name: '王宇欣', role: 'staff', passwordHash },
    { username: '森钰科技', name: '森钰科技', role: 'owner', schedule: false, passwordHash }
  ] });
  const login = await f.request('/api/login', { username: '森钰科技', password: '123456' });
  assert.equal(login.status, 200);
  const week = ok(await f.action('staffWeek', {}));
  assert.deepEqual(week.people.map(person => person.name).sort(), ['王宇欣', '顾晟羽'].sort());
  assert.equal(week.people.find(person => person.name === '顾晟羽').role, '店主');
  assert.equal(week.people.find(person => person.name === '王宇欣').role, '店员');
});

test('saving a roster week works with Chinese account keys', async t => {
  const passwordHash = await hashPassword('123456');
  const f = await setup(t, { users: [
    { username: '顾晟羽', name: '顾晟羽', role: 'owner', passwordHash },
    { username: '王宇欣', name: '王宇欣', role: 'staff', passwordHash }
  ] });
  await f.request('/api/login', { username: '顾晟羽', password: '123456' });
  const saved = ok(await f.action('staffSaveWeek', { start: '2026-12-28', days: [
    { date: '2026-12-28', entries: [{ key: 'user:顾晟羽', name: '顾晟羽', shift: 'morning' }, { key: 'user:王宇欣', name: '王宇欣', shift: 'rest' }] }
  ] }));
  assert.equal(saved.plan['2026-12-28']['user:顾晟羽'], 'morning');
  assert.equal(saved.plan['2026-12-28']['user:王宇欣'], 'rest');
  const reread = ok(await f.action('staffWeek', { start: '2026-12-30' }));
  assert.equal(reread.plan['2026-12-28']['user:顾晟羽'], 'morning');
});
