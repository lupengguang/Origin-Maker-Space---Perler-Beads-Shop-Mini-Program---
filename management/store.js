'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const D = require('../cloudfunctions/shop/domain');
const { COLLECTIONS: C } = require('../cloudfunctions/shop/adapters');
const sample = require('../cloudfunctions/shop/config.example.json');
const CLOUD_SDK_VERSION = '4.3.0';
function storeError(code, message) { const error = new Error(message); error.code = code; return error; }
function seedDemo(now = new Date()) {
  const config = D.clone(sample);
  config.bookingEnabled = true; config.minLeadMinutes = 0; config.paymentsEnabled = false;
  config.store.isDemo = true; config.store.notice = '独立后台本机演示：订单、联系人和退款示例均为测试数据，不会收款或转账。';
  const date = D.beijingDate(new Date(+now + 86400000));
  const stamp = now.toISOString();
  const base = { ownerOpenid: 'management-demo-customer', contact: { name: '演示顾客', phone: '13800000000' }, files: [], paidCents: 0,
    createdAt: stamp, updatedAt: stamp, isDemo: true };
  const bookingId = 'DEMO-BOOKING-001';
  const invId = D.inventoryId(date, '1000');
  const orders = [
    { ...base, id: bookingId, type: 'booking', serviceId: 'bead', serviceName: '拼豆体验（演示）', date, slotId: '1000', start: '10:00', end: '12:00', people: 2,
      status: 'confirmed', amountCents: null, reservation: { inventoryId: invId, kind: 'confirmed' } },
    { ...base, id: 'DEMO-PRINT-001', type: 'print', status: 'submitted', requirements: '演示：打印一个建筑模型，请店员审核尺寸、材料和报价。', quoteCents: null },
    { ...base, id: 'DEMO-LASER-001', type: 'laser', status: 'quoted', requirements: '演示：木质桌牌，材料和图稿仍需人工审核。', quoteCents: 6800 },
    { ...base, id: 'DEMO-GROUP-001', type: 'group', status: 'submitted', requirements: '演示：下周团建，6 位参与者，请确认活动方案及座位。', quoteCents: null },
    { ...base, id: 'DEMO-REFUND-001', type: 'print', status: 'refund_requested', requirements: '纯测试退款记录：没有发生真实付款；此处只演示人工登记，不会转账。',
      quoteCents: 3000, paidCents: 3000, paymentSimulation: true, paymentTransactionId: 'DEMO-NO-REAL-PAYMENT' }
  ];
  return { [C.config]: { main: config }, [C.orders]: Object.fromEntries(orders.map(order => [order.id, order])),
    [C.inventory]: { [invId]: { date, slotId: '1000', capacity: config.capacity, updatedAt: stamp, reservations: { [bookingId]: { kind: 'confirmed', people: 2 } } } },
    [C.blocks]: {} };
}
async function atomicWrite(file, collections) {
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fs.open(temp, 'wx', 0o600);
    await handle.writeFile(JSON.stringify({ version: 1, collections }), 'utf8');
    await handle.sync(); await handle.close(); handle = null;
    await fs.rename(temp, file);
    // Persist the rename on filesystems that support directory fsync.
    let directory;
    try { directory = await fs.open(path.dirname(file), 'r'); await directory.sync(); } catch (_) { /* Windows may reject directory handles. */ }
    finally { if (directory) await directory.close(); }
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}
async function fileAdapter(file, { now = new Date() } = {}) {
  const absolute = path.resolve(file), lock = absolute + '.lock', token = crypto.randomUUID();
  await fs.mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
  let lockHandle;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { lockHandle = await fs.open(lock, 'wx', 0o600); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing;
      try { existing = JSON.parse(await fs.readFile(lock, 'utf8')); } catch (_) { throw storeError('STORE_LOCKED', '数据文件锁无法验证，请确认旧后台已停止后检查 .lock 文件'); }
      let alive = true;
      try { process.kill(existing.pid, 0); } catch (check) { if (check.code === 'ESRCH') alive = false; }
      if (alive || !Number.isInteger(existing.pid) || existing.pid <= 0) throw storeError('STORE_LOCKED', '同一数据文件已有后台运行，请使用现有窗口或先停止旧进程');
      // Serialize stale-lock recovery as well: two fresh processes must not both unlink
      // a new lock created by the other process after observing the same stale PID.
      let recovery;
      try {
        recovery = await fs.open(lock + '.recovery', 'wx', 0o600);
        const current = JSON.parse(await fs.readFile(lock, 'utf8'));
        let currentAlive = true;
        try { process.kill(current.pid, 0); } catch (check) { if (check.code === 'ESRCH') currentAlive = false; }
        if (currentAlive || !Number.isInteger(current.pid) || current.pid <= 0) throw storeError('STORE_LOCKED', '后台锁已被其他进程接管，请打开现有后台');
        await fs.unlink(lock);
        lockHandle = await fs.open(lock, 'wx', 0o600);
      } catch (recoveryError) {
        if (recoveryError.code === 'EEXIST') throw storeError('STORE_LOCKED', '其他后台正在恢复数据锁，请稍后重试');
        throw recoveryError;
      } finally {
        if (recovery) { await recovery.close(); await fs.unlink(lock + '.recovery').catch(() => {}); }
      }
      if (lockHandle) break;
    }
  }
  if (!lockHandle) throw storeError('STORE_LOCKED', '无法获得数据文件锁');
  await lockHandle.writeFile(JSON.stringify({ pid: process.pid, token }), 'utf8'); await lockHandle.close();
  let data, closed = false, pending = Promise.resolve();
  async function releaseLock() {
    try { const current = JSON.parse(await fs.readFile(lock, 'utf8')); if (current.token === token) await fs.unlink(lock); } catch (_) { /* Never remove someone else's lock. */ }
  }
  try {
    let encoded;
    try { encoded = await fs.readFile(absolute, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (encoded !== undefined) {
      const parsed = JSON.parse(encoded);
      if (parsed.version !== 1 || !parsed.collections || typeof parsed.collections !== 'object' || Array.isArray(parsed.collections)) throw storeError('STORE_INVALID', '演示数据格式不正确，已停止启动以保护原文件');
      data = parsed.collections;
    } else { data = seedDemo(now); await atomicWrite(absolute, data); }
  } catch (error) { await releaseLock(); throw error; }
  function reader(snapshot) {
    return {
      async get(collection, id) { return Object.prototype.hasOwnProperty.call(snapshot[collection] || {}, id) ? D.clone(snapshot[collection][id]) : null; },
      async set(collection, id, value) { (snapshot[collection] ||= {})[id] = D.clone(value); },
      async remove(collection, id) { if (snapshot[collection]) delete snapshot[collection][id]; }
    };
  }
  const adapter = {
    async get(collection, id) { if (closed) throw storeError('STORE_CLOSED', '数据存储已关闭'); return reader(data).get(collection, id); },
    transaction(fn) {
      if (closed) return Promise.reject(storeError('STORE_CLOSED', '数据存储已关闭'));
      const operation = pending.then(async () => {
        const snapshot = D.clone(data);
        const result = await fn(reader(snapshot));
        await atomicWrite(absolute, snapshot); data = snapshot;
        return result;
      });
      pending = operation.catch(() => {});
      return operation;
    },
    async set(collection, id, value) { return adapter.transaction(tx => tx.set(collection, id, value)); },
    async remove(collection, id) { return adapter.transaction(tx => tx.remove(collection, id)); },
    async listOrders(ownerOpenid, limit = 100) {
      return Object.values(data[C.orders] || {}).filter(order => !ownerOpenid || order.ownerOpenid === ownerOpenid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(D.clone);
    },
    async listBlocks(limit = 100) { return Object.values(data[C.blocks] || {}).filter(block => block.status === 'active').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(D.clone); },
    async listCustomers(limit = 200) {
      return Object.values(data.shop_customers || {}).sort((a, b) => String(b.lastLoginAt || '').localeCompare(String(a.lastLoginAt || ''))).slice(0, limit).map(D.clone);
    },
    async listPendingPayments(limit = 100) {
      return Object.values(data[C.orders] || {}).filter(order => order.paymentIntent === true && order.paidCents === 0 && order.paymentClosed === false)
        .sort((a, b) => a.paymentAttemptedAt.localeCompare(b.paymentAttemptedAt)).slice(0, limit).map(D.clone);
    },
    async close() { if (closed) return; closed = true; await pending; await releaseLock(); }
  };
  return adapter;
}

// @cloudbase/node-sdk uses raw document data for .set(), unlike wx-server-sdk's {data} wrapper.
// Official 4.3.0 package types: doc.get().data is an array; runTransaction retries conflicts.
function cloudbaseAdapter(db) {
  function reader(context) {
    return {
      async get(collection, id) {
        const result = await context.collection(collection).doc(id).get();
        const document = Array.isArray(result.data) ? result.data[0] || null : result.data || null;
        // Also enforce this on every runtime/transaction read: the shared domain's
        // no-config fallback is useful for local examples, but never for live cloud data.
        if (collection === C.config && id === 'main' && !document) throw storeError('CLOUD_STORE_UNCONFIGURED', '云数据库缺少 shop_config/main，操作已停止，不会回退演示配置');
        return document;
      },
      async set(collection, id, value) { const raw = D.clone(value); delete raw._id; await context.collection(collection).doc(id).set(raw); },
      async remove(collection, id) { await context.collection(collection).doc(id).remove(); }
    };
  }
  async function list(collection, filter, field, direction, limit) {
    let query = db.collection(collection); if (filter) query = query.where(filter);
    const result = await query.orderBy(field, direction).limit(limit).get();
    return result.data || [];
  }
  return { ...reader(db), transaction: fn => db.runTransaction(tx => fn(reader(tx)), 5),
    listOrders: (ownerOpenid, limit = 100) => list(C.orders, ownerOpenid ? { ownerOpenid } : null, 'createdAt', 'desc', limit),
    listBlocks: (limit = 100) => list(C.blocks, { status: 'active' }, 'createdAt', 'desc', limit),
    listCustomers: (limit = 200) => list('shop_customers', null, 'lastLoginAt', 'desc', limit),
    listPendingPayments: (limit = 100) => list(C.orders, { paymentIntent: true, paidCents: 0, paymentClosed: false }, 'paymentAttemptedAt', 'asc', limit),
    async close() {} };
}
async function createStore({ mode = 'demo', dataFile = path.join(__dirname, 'data/store.json'), env = process.env, cloudSdk, now } = {}) {
  if (mode === 'demo') return fileAdapter(dataFile, { now });
  if (mode !== 'cloud') throw storeError('CONFIG_ERROR', 'MANAGEMENT_MODE 只能为 demo 或 cloud');
  for (const key of ['CLOUDBASE_ENV_ID', 'CLOUDBASE_SECRET_ID', 'CLOUDBASE_SECRET_KEY']) {
    if (!env[key] || typeof env[key] !== 'string') throw storeError('CLOUD_CONFIG_MISSING', `云模式缺少 ${key}，未启动，也不会回退演示`);
  }
  let sdk = cloudSdk;
  if (!sdk) {
    try { sdk = require('@cloudbase/node-sdk'); }
    catch (_) { throw storeError('CLOUD_SDK_MISSING', `云模式请另行安装 @cloudbase/node-sdk@${CLOUD_SDK_VERSION}，本机演示无需安装`); }
  }
  const app = sdk.init({ env: env.CLOUDBASE_ENV_ID, secretId: env.CLOUDBASE_SECRET_ID, secretKey: env.CLOUDBASE_SECRET_KEY,
    ...(env.CLOUDBASE_SESSION_TOKEN ? { sessionToken: env.CLOUDBASE_SESSION_TOKEN } : {}), ...(env.CLOUDBASE_REGION ? { region: env.CLOUDBASE_REGION } : {}) });
  const adapter = cloudbaseAdapter(app.database());
  // Fail before listening if credentials/environment are invalid. Never initialize cloud store with demo data.
  const config = await adapter.get(C.config, 'main');
  if (!config) throw storeError('CLOUD_STORE_UNCONFIGURED', '云数据库缺少 shop_config/main，未启动，也不会使用演示配置');
  D.configFromDocument(config);
  return adapter;
}

module.exports = { createStore, fileAdapter, cloudbaseAdapter, seedDemo, CLOUD_SDK_VERSION };
