'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { createShopService } = require('../cloudfunctions/shop/service');
const { memoryAdapter } = require('../cloudfunctions/shop/adapters');
const cloudMaker = require('../cloudfunctions/shop/maker');
const maker = require('../miniprogram/utils/maker');
const { COLLECTIONS: C } = cloudMaker;
const copy = value => JSON.parse(JSON.stringify(value));
const work = (extra = {}) => ({ id: 'work-test-0001', title: '我的小花', category: 'bead', notes: '先选颜色\n再慢慢完成', stage: 'idea', pixels: '0'.repeat(64), ...extra });
function jpeg(length = 8) {
  const buffer = Buffer.alloc(length, 0);
  buffer[0] = 255; buffer[1] = 216; buffer[length - 2] = 255; buffer[length - 1] = 217;
  return buffer.toString('base64');
}
function fixture(adapter = memoryAdapter()) {
  let time = new Date('2026-12-27T08:00:00Z');
  const service = createShopService({ adapter, adminOpenids: ['admin'], now: () => time });
  return { adapter, service, call: (action, payload = {}, openid = 'alice') => service.dispatch({ action, payload }, { openid }),
    advance() { time = new Date(+time + 60000); } };
}
function success(result) { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; }
function rejected(result, code) { assert.equal(result.ok, false, JSON.stringify(result)); assert.equal(result.error.code, code); }
function demo(initial = {}, config = { mode: 'demo', cloudEnv: '' }, cloudResult) {
  const storage = copy(initial);
  const wx = {
    getStorageSync(key) { return Object.prototype.hasOwnProperty.call(storage, key) ? copy(storage[key]) : ''; },
    setStorageSync(key, value) { storage[key] = copy(value); },
    removeStorageSync(key) { delete storage[key]; },
    cloud: { callFunction: async () => cloudResult }
  };
  const file = path.resolve(__dirname, '../miniprogram/utils/api.js');
  const ownRequire = createRequire(file), module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { module, exports: module.exports, wx,
    require: name => name === '../app.config' ? config : ownRequire(name), Date, console });
  return { api: module.exports, snapshot: () => copy(storage) };
}

test('maker center requires trusted identity, returns empty private data and never creates a document on read', async () => {
  const f = fixture();
  rejected(await f.call('makerCenter', { openid: 'alice' }, null), 'UNAUTHENTICATED');
  for (const action of cloudMaker.ACTIONS) {
    rejected(await f.service.dispatch({ action, payload: work() }, {}), 'UNAUTHENTICATED');
  }
  assert.deepEqual(success(await f.call('makerCenter')), maker.emptyCenter());
  assert.equal(f.adapter.snapshot()[C.makers], undefined);
});

test('profile nickname is bounded and membership is voluntary, free and idempotent', async () => {
  const f = fixture();
  const profile = success(await f.call('updateMakerProfile', { nickname: '  小创客  ', joinedAt: 'forged', paid: true }));
  assert.equal(profile.nickname, '小创客'); assert.equal(profile.joinedAt, '');
  rejected(await f.call('updateMakerProfile', { nickname: '字'.repeat(21) }), 'INVALID_INPUT');
  rejected(await f.call('updateMakerProfile', { nickname: '有\n换行' }), 'INVALID_INPUT');
  assert.equal(success(await f.call('updateMakerProfile', { nickname: '' })).nickname, '');
  const first = success(await f.call('joinMaker'));
  f.advance();
  const second = success(await f.call('joinMaker'));
  assert.equal(first.joinedAt, '2026-12-27T08:00:00.000Z'); assert.equal(second.joinedAt, first.joinedAt);
  assert.deepEqual(Object.keys(second).sort(), ['favorites', 'joinedAt', 'nickname', 'works']);
});

test('everyone may keep private works; updates preserve ID, creation date and photo flags', async () => {
  const f = fixture();
  const first = success(await f.call('saveWork', work({ createdAt: 'fake', ownerOpenid: 'bob', hasPhoto: true, jpeg: jpeg() })));
  assert.equal(first.joinedAt, ''); assert.equal(first.works.length, 1);
  assert.equal(first.works[0].hasPhoto, false); assert.equal(first.works[0].createdAt, '2026-12-27T08:00:00.000Z');
  assert.equal(first.works[0].ownerOpenid, undefined); assert.equal(first.works[0].jpeg, undefined);
  f.advance();
  const updated = success(await f.call('saveWork', work({ stage: 'making', title: '换个名字' })));
  assert.equal(updated.works.length, 1); assert.equal(updated.works[0].stage, 'making');
  assert.equal(updated.works[0].createdAt, first.works[0].createdAt); assert.notEqual(updated.works[0].updatedAt, first.works[0].updatedAt);
});

test('work validation enforces exact ID, title, notes, category, stage and 64-color grid limits', async () => {
  const f = fixture();
  const invalid = [
    [{ id: '__proto__' }, 'INVALID_WORK_ID'], [{ id: 'x'.repeat(81) }, 'INVALID_WORK_ID'],
    [{ title: '' }, 'INVALID_INPUT'], [{ title: '字'.repeat(41) }, 'INVALID_INPUT'],
    [{ notes: '字'.repeat(1001) }, 'INVALID_INPUT'], [{ notes: 'abc\u0000def' }, 'INVALID_INPUT'],
    [{ category: 'unsupported' }, 'INVALID_CATEGORY'], [{ stage: 'paid' }, 'INVALID_STAGE'],
    [{ pixels: '0'.repeat(65) }, 'INVALID_PIXELS'], [{ pixels: '6'.repeat(64) }, 'INVALID_PIXELS'], [{ pixels: Array(64).fill(0) }, 'INVALID_PIXELS']
  ];
  for (const [extra, code] of invalid) rejected(await f.call('saveWork', work(extra)), code);
  const good = success(await f.call('saveWork', work({ title: '字'.repeat(40), notes: '字'.repeat(1000), pixels: '01234500'.repeat(8) })));
  assert.equal(good.works.length, 1);
});

test('all template IDs and categories match between cloud and client and require membership', async () => {
  const f = fixture();
  assert.deepEqual(maker.TEMPLATES.map(item => item.id).sort(), Object.keys(cloudMaker.TEMPLATE_CATEGORIES).sort());
  for (const template of maker.TEMPLATES) {
    assert.equal(template.pixels.length, 64); assert.match(template.pixels, /^[0-5]{64}$/);
    const input = work({ id: 'template-' + template.id, category: template.category, pixels: template.pixels, templateId: template.id });
    rejected(await f.call('saveWork', input), 'MEMBERSHIP_REQUIRED');
  }
  success(await f.call('joinMaker'));
  for (const template of maker.TEMPLATES) {
    const center = success(await f.call('saveWork', work({ id: 'template-' + template.id, category: template.category, pixels: template.pixels, templateId: template.id })));
    assert.equal(center.works[0].templateId, template.id);
  }
  rejected(await f.call('saveWork', work({ templateId: 'bead-flower', category: 'print' })), 'INVALID_TEMPLATE');
  rejected(await f.call('saveWork', work({ templateId: 'somebody-elses-template' })), 'INVALID_TEMPLATE');
});

test('favorites require membership, exact template IDs and a boolean; repeated changes do not duplicate', async () => {
  const f = fixture();
  rejected(await f.call('toggleMakerFavorite', { templateId: 'bead-flower', favorite: true }), 'MEMBERSHIP_REQUIRED');
  success(await f.call('joinMaker'));
  rejected(await f.call('toggleMakerFavorite', { templateId: '__proto__', favorite: true }), 'INVALID_TEMPLATE');
  rejected(await f.call('toggleMakerFavorite', { templateId: 'bead-flower', favorite: 'true' }), 'INVALID_INPUT');
  await Promise.all(maker.TEMPLATES.map(template => f.call('toggleMakerFavorite', { templateId: template.id, favorite: true })));
  success(await f.call('toggleMakerFavorite', { templateId: 'bead-flower', favorite: true }));
  const center = success(await f.call('makerCenter'));
  assert.equal(center.favorites.length, 3);
  assert.equal(success(await f.call('toggleMakerFavorite', { templateId: 'bead-flower', favorite: false })).favorites.length, 2);
});

test('concurrent work creation cannot exceed 50; editing at the limit and slot reuse after deletion work', async () => {
  const f = fixture();
  const results = await Promise.all(Array.from({ length: 60 }, (_, i) => f.call('saveWork', work({ id: 'work-parallel-' + String(i).padStart(3, '0') }))));
  assert.equal(results.filter(result => result.ok).length, 50);
  assert.equal(results.filter(result => result.error?.code === 'WORK_LIMIT').length, 10);
  assert.equal(success(await f.call('saveWork', work({ id: 'work-parallel-000', title: '已有作品的新标题' }))).works.length, 50);
  assert.equal(success(await f.call('deleteWork', { id: 'work-parallel-000' })).works.length, 49);
  assert.equal(success(await f.call('saveWork', work({ id: 'work-reuse-slot' }))).works.length, 50);
});

test('private center, works and membership are isolated from other users including staff', async () => {
  const f = fixture();
  success(await f.call('joinMaker')); success(await f.call('saveWork', work()));
  success(await f.call('updateMakerProfile', { nickname: 'Alice' }));
  assert.deepEqual(success(await f.call('makerCenter', { openid: 'alice' }, 'bob')), maker.emptyCenter());
  assert.deepEqual(success(await f.call('makerCenter', { ownerOpenid: 'alice' }, 'admin')), maker.emptyCenter());
  success(await f.call('deleteWork', { id: 'work-test-0001', ownerOpenid: 'alice' }, 'bob'));
  assert.equal(success(await f.call('makerCenter')).works.length, 1);
  success(await f.call('saveWork', work({ title: 'Bob自己的同编号作品' }), 'bob'));
  assert.equal(success(await f.call('makerCenter')).works[0].title, '我的小花');
  assert.equal(success(await f.call('makerCenter', {}, 'bob')).works[0].title, 'Bob自己的同编号作品');
});

test('photos require an already saved owned work and remain outside maker-center responses', async () => {
  const f = fixture();
  rejected(await f.call('getWorkPhoto', { id: 'work-test-0001' }), 'WORK_NOT_FOUND');
  rejected(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg() }), 'WORK_NOT_FOUND');
  success(await f.call('saveWork', work()));
  assert.equal(success(await f.call('getWorkPhoto', { id: 'work-test-0001' })).jpeg, '');
  const image = jpeg(40000);
  assert.equal(success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: image })).jpeg, image);
  const center = success(await f.call('makerCenter'));
  assert.equal(center.works[0].hasPhoto, true); assert.ok(JSON.stringify(center).length < 2000);
  assert.equal(success(await f.call('getWorkPhoto', { id: 'work-test-0001' })).jpeg, image);
  assert.equal(f.adapter.snapshot()[C.photos][cloudMaker.photoId('alice', 'work-test-0001')].jpeg, image);
});

test('photo base64 and JPEG markers are strict and decoded size is at most 80 KiB on both implementations', async () => {
  const f = fixture(); success(await f.call('saveWork', work()));
  for (const input of ['data:image/jpeg;base64,' + jpeg(), Buffer.from('<svg/>').toString('base64'), 'not-base64!', '====', '/9j/2R==', jpeg().slice(0, -4)]) {
    assert.throws(() => maker.validateJpeg(input), { code: 'INVALID_PHOTO' });
    rejected(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: input }), 'INVALID_PHOTO');
  }
  assert.throws(() => maker.validateJpeg(jpeg(81921)), { code: 'PHOTO_TOO_LARGE' });
  rejected(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg(81921) }), 'PHOTO_TOO_LARGE');
  assert.equal(maker.validateJpeg(jpeg(81920)), jpeg(81920));
  assert.equal(success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg(81920) })).jpeg, jpeg(81920));
});

test('matching work IDs never allow another owner or admin to read, overwrite or delete a photo', async () => {
  const f = fixture(); success(await f.call('saveWork', work()));
  success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg(10) }));
  rejected(await f.call('getWorkPhoto', { id: 'work-test-0001', openid: 'alice' }, 'bob'), 'WORK_NOT_FOUND');
  rejected(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg(11), ownerOpenid: 'alice' }, 'admin'), 'WORK_NOT_FOUND');
  success(await f.call('saveWork', work(), 'bob'));
  assert.equal(success(await f.call('getWorkPhoto', { id: 'work-test-0001' }, 'bob')).jpeg, '');
  success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg(11) }, 'bob'));
  success(await f.call('deleteWork', { id: 'work-test-0001' }, 'bob'));
  assert.equal(success(await f.call('getWorkPhoto', { id: 'work-test-0001' })).jpeg, jpeg(10));
});

test('clearing and deleting works remove photos, and a failed delete transaction rolls both back', async () => {
  const adapter = memoryAdapter();
  let failDelete = false;
  const wrapper = { ...adapter, transaction: fn => adapter.transaction(tx => fn({ ...tx,
    async set(collection, id, value) { if (failDelete && collection === C.makers) throw new Error('injected storage failure'); await tx.set(collection, id, value); }
  })) };
  const f = fixture(wrapper); success(await f.call('saveWork', work()));
  const key = cloudMaker.photoId('alice', 'work-test-0001');
  success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg() }));
  success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: '' }));
  assert.equal(await adapter.get(C.photos, key), null);
  assert.equal(success(await f.call('makerCenter')).works[0].hasPhoto, false);
  success(await f.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg() }));
  failDelete = true;
  rejected(await f.call('deleteWork', { id: 'work-test-0001' }), 'INTERNAL_ERROR');
  assert.ok(await adapter.get(C.photos, key)); assert.equal(success(await f.call('makerCenter')).works.length, 1);
  failDelete = false;
  assert.equal(success(await f.call('deleteWork', { id: 'work-test-0001' })).works.length, 0);
  assert.equal(await adapter.get(C.photos, key), null);
  assert.equal(success(await f.call('deleteWork', { id: 'work-test-0001' })).works.length, 0);
});

test('demo migrates old booking data without losing orders or silently joining membership', async () => {
  const d = demo({ wudaokou_booking_demo_v1: { orders: [{ id: 'old-order', status: 'submitted' }], requests: { old: 'old-order' } } });
  assert.deepEqual(copy(await d.api.call('makerCenter')), maker.emptyCenter());
  await d.api.call('updateMakerProfile', { nickname: '本机创客' });
  await d.api.call('saveWork', work());
  assert.equal((await d.api.call('makerCenter')).joinedAt, '');
  assert.equal((await d.api.call('listOrders')).orders[0].id, 'old-order');
  assert.equal(d.snapshot().wudaokou_booking_demo_v1.requests.old, 'old-order');
});

test('demo applies membership, template, 50-work and field limits with stable work IDs', async () => {
  const d = demo();
  await assert.rejects(d.api.call('saveWork', work({ templateId: 'bead-flower' })), { code: 'MEMBERSHIP_REQUIRED' });
  await d.api.call('joinMaker');
  const joinedAt = (await d.api.call('joinMaker')).joinedAt; assert.ok(joinedAt);
  await d.api.call('toggleMakerFavorite', { templateId: 'bead-flower', favorite: true });
  await d.api.call('toggleMakerFavorite', { templateId: 'bead-flower', favorite: true });
  assert.equal((await d.api.call('makerCenter')).favorites.length, 1);
  await assert.rejects(d.api.call('saveWork', work({ templateId: 'invalid' })), { code: 'INVALID_TEMPLATE' });
  for (let index = 0; index < 50; index++) await d.api.call('saveWork', work({ id: 'demo-work-' + String(index).padStart(3, '0') }));
  await assert.rejects(d.api.call('saveWork', work({ id: 'demo-work-extra' })), { code: 'WORK_LIMIT' });
  assert.equal((await d.api.call('saveWork', work({ id: 'demo-work-000', stage: 'done' }))).works.length, 50);
  await assert.rejects(d.api.call('updateMakerProfile', { nickname: '字'.repeat(21) }), { code: 'INVALID_INPUT' });
});

test('demo photos use separate per-work local keys and clear/delete physically removes keys', async () => {
  const d = demo();
  await assert.rejects(d.api.call('setWorkPhoto', { id: 'work-test-0001', jpeg: jpeg() }), { code: 'WORK_NOT_FOUND' });
  await d.api.call('saveWork', work());
  const image = jpeg(81920), key = maker.photoKey('work-test-0001');
  await d.api.call('setWorkPhoto', { id: 'work-test-0001', jpeg: image });
  assert.equal(d.snapshot()[key], image);
  assert.ok(JSON.stringify(d.snapshot().wudaokou_booking_demo_v1).length < 2000);
  assert.equal((await d.api.call('makerCenter')).works[0].hasPhoto, true);
  await d.api.call('setWorkPhoto', { id: 'work-test-0001', jpeg: '' });
  assert.equal(d.snapshot()[key], undefined);
  await d.api.call('setWorkPhoto', { id: 'work-test-0001', jpeg: image });
  await d.api.call('deleteWork', { id: 'work-test-0001' });
  assert.equal(d.snapshot()[key], undefined);
  await assert.rejects(d.api.call('getWorkPhoto', { id: 'work-test-0001' }), { code: 'WORK_NOT_FOUND' });
});

test('cloud maker errors remain errors and never fall back to local membership or work storage', async () => {
  const d = demo({}, { mode: 'cloud', cloudEnv: 'real-env' }, { result: { ok: false, error: { code: 'FORBIDDEN', message: '未授权' } } });
  await assert.rejects(d.api.call('joinMaker'), { code: 'FORBIDDEN' });
  assert.deepEqual(d.snapshot(), {});
});
