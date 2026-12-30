'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const syncFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { spawn, execFileSync } = require('node:child_process');
const { createShopService } = require('../cloudfunctions/shop/service');
const D = require('../cloudfunctions/shop/domain');
const { COLLECTIONS: C } = require('../cloudfunctions/shop/adapters');
const { createStore } = require('./store');
const { EQUIPMENT_ACTIONS, createEquipmentService } = require('./equipment-store');
const { STAFF_ACTIONS, createStaffService } = require('./staff-store');
const { INVENTORY_ACTIONS, createInventoryService } = require('./inventory-store');
const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = 'yuandian_management';
const GUEST_COOKIE = 'yuandian_demo_guest';
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const ACTIONS = new Set(['adminList', 'adminFindOrder', 'adminCustomers', 'customerAnnotate', 'bootstrap', 'availability', 'adminSeatDay', 'adminUpdate', 'adminBlock', 'adminUnblock', 'adminRecordRefund', ...EQUIPMENT_ACTIONS, ...STAFF_ACTIONS, ...INVENTORY_ACTIONS]);
const CUSTOMER_ACTIONS = new Set(['bootstrap', 'createInquiry', 'createBooking', 'listOrders', 'getOrder', 'cancelOrder', 'availability']);
const READ_ACTIONS = new Set(['adminList', 'adminFindOrder', 'adminCustomers', 'bootstrap', 'availability', 'adminSeatDay', 'equipmentDay', 'staffWeek', 'materialList']);
// 顾客侧提交或取消预约时，服务端主动推送，工作台实时刷新。
const CUSTOMER_ORDER_ACTIONS = new Set(['createBooking', 'createInquiry', 'cancelOrder']);
// 后台改动订单后同样推送，多个同事窗口保持一致。
const MANAGEMENT_ORDER_ACTIONS = new Set(['adminUpdate', 'adminRecordRefund', 'adminBlock', 'adminUnblock']);
const AUDIT_COLLECTION = 'shop_management_audit';
function error(code, message, status = 400) { const value = new Error(message); value.code = code; value.status = status; return value; }
// 后台客户标签：最多 5 个、每个不超过 8 个字，重复的自动忽略。
function customerTags(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[,，\s]+/);
  const seen = new Set(), result = [];
  for (const raw of list) {
    const tag = typeof raw === 'string' ? raw.trim() : '';
    if (!tag) continue;
    if (tag.length > 8) D.fail('INVALID_TAG', '标签请控制在 8 个字以内');
    if (seen.has(tag)) continue;
    seen.add(tag); result.push(tag);
    if (result.length > 5) D.fail('INVALID_TAG', '每位客户最多 5 个标签');
  }
  return result;
}
// 打包成独立可执行文件后，程序目录只读，数据需要放到可写位置；开发时仍读写 management/data。
function isPackaged() {
  if (process.pkg) return true;
  try { return require('node:sea').isSea() === true; } catch (_) { return false; }
}
function defaultDataFile() {
  if (!isPackaged()) return path.join(__dirname, 'data/store.json');
  const candidates = [
    path.join(path.dirname(process.execPath), 'data'),
    path.join(process.env.LOCALAPPDATA || process.env.APPDATA || os.tmpdir(), '原点创客空间门店后台', 'data')
  ];
  for (const directory of candidates) {
    try {
      syncFs.mkdirSync(directory, { recursive: true });
      const probe = path.join(directory, '.write-test');
      syncFs.writeFileSync(probe, ''); syncFs.unlinkSync(probe);
      return path.join(directory, 'store.json');
    } catch (_) { /* 无写权限时换下一个位置 */ }
  }
  throw error('DATA_DIR_UNAVAILABLE', '找不到可写的数据目录，请把程序放到有写权限的位置再试', 500);
}
function publicUser(user) { return user ? { name: user.name, role: user.role } : null; }
function userId(user) { return 'management_' + crypto.createHash('sha256').update(user.username).digest('hex').slice(0, 40); }
function parseHash(value) {
  if (typeof value !== 'string' || !/^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/.test(value)) throw error('AUTH_CONFIG_INVALID', '账号密码哈希格式不正确，请使用 --hash-password 生成', 500);
  const [, salt, key] = value.split(':'); return { salt: Buffer.from(salt, 'hex'), key: Buffer.from(key, 'hex') };
}
async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 6 || Buffer.byteLength(password) > 256) throw error('PASSWORD_INVALID', '密码请使用至少 6 位且不超过 256 字节');
  const salt = crypto.randomBytes(16), key = await scrypt(password, salt, 64, SCRYPT_OPTIONS);
  return `scrypt-v1:${salt.toString('hex')}:${key.toString('hex')}`;
}
function usersFromConfig(value, mode) {
  let users = value;
  if (typeof users === 'string') {
    try { users = JSON.parse(users); } catch (_) { throw error('AUTH_CONFIG_INVALID', 'MANAGEMENT_USERS_JSON 必须为合法 JSON 数组', 500); }
  }
  if (users === undefined || users === '') users = [];
  if (!Array.isArray(users) || users.length > 30 || (mode === 'cloud' && !users.length)) throw error('AUTH_CONFIG_INVALID', '正式云模式必须配置服务端账号，最多 30 个；未启动', 500);
  const names = new Set();
  return users.map(item => {
    // 账号可以写中文店名，登录页直接输入即可；显示名与账号分开保存。
    if (!item || typeof item.username !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,31}$/u.test(item.username) || names.has(item.username) ||
      !['owner', 'staff'].includes(item.role) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 40 || /[\u0000-\u001f]/.test(item.name)) throw error('AUTH_CONFIG_INVALID', '服务端账号名称、角色或重复账号配置不正确', 500);
    names.add(item.username);
    return { username: item.username, name: item.name.trim(), role: item.role, passwordHash: item.passwordHash, hash: parseHash(item.passwordHash), schedule: item.schedule !== false };
  });
}
// 账号可以写在数据目录的 users.json 里，双击 exe 启动时无需再设环境变量。
function usersFromFile(env, dataFile) {
  if (env.MANAGEMENT_USERS_JSON) return env.MANAGEMENT_USERS_JSON;
  const file = env.MANAGEMENT_USERS_FILE || path.join(path.dirname(path.resolve(dataFile)), 'users.json');
  let encoded;
  try { encoded = syncFs.readFileSync(file, 'utf8'); } catch (_) { return []; }
  try { return JSON.parse(encoded); }
  catch (_) { throw error('AUTH_CONFIG_INVALID', '账号文件 ' + file + ' 不是合法 JSON，后台未启动', 500); }
}
function cookies(request) {
  const result = Object.create(null);
  for (const part of String(request.headers.cookie || '').split(';')) {
    const index = part.indexOf('='); if (index > 0) result[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return result;
}
function limiter(max, windowMs, clock) {
  const entries = new Map();
  return key => {
    const time = clock();
    for (const [id, entry] of entries) if (entry.until <= time) entries.delete(id);
    if (!entries.has(key) && entries.size >= 1000) throw error('RATE_LIMITED', '请求过多，请稍后再试', 429);
    const entry = entries.get(key) || { count: 0, until: time + windowMs };
    entry.count++; entries.set(key, entry);
    if (entry.count > max) throw error('RATE_LIMITED', '尝试过于频繁，请稍后再试', 429);
  };
}
async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) throw error('JSON_REQUIRED', '请使用 application/json 提交', 415);
  if (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity') throw error('ENCODING_UNSUPPORTED', '不支持压缩请求体', 415);
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16384) throw error('BODY_TOO_LARGE', '请求内容超过 16 KiB', 413);
    chunks.push(chunk);
  }
  let result;
  try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (_) { throw error('INVALID_JSON', '请求不是有效 JSON'); }
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw error('INVALID_JSON', '请求内容必须为对象');
  return result;
}
async function seatDay(adapter, payload, now) {
  const config = D.configFromDocument(await adapter.get(C.config, 'main'));
  const date = D.dateString(payload.date), time = new Date(now());
  const slots = await Promise.all(config.slots.map(async slot => {
    const inv = D.cleanInventory(await adapter.get(C.inventory, D.inventoryId(date, slot.id)), date, slot.id, config.capacity, time);
    const remaining = Math.max(0, config.capacity - D.usedCapacity(inv));
    const reason = D.slotReason(config, date, slot, time) || (remaining < 1 ? '该场次名额已满' : '');
    return { id: slot.id, start: slot.start, end: slot.end, remaining, capacity: config.capacity, enabled: !reason, reason };
  }));
  return { date, capacity: config.capacity, slots };
}

async function createManagementServer(options = {}) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw error('NODE_VERSION', '请使用 Node.js 22 或更新版本', 500);
  const env = options.env || process.env, mode = options.mode || env.MANAGEMENT_MODE || 'demo';
  if (!['demo', 'cloud'].includes(mode)) throw error('CONFIG_ERROR', 'MANAGEMENT_MODE 只能为 demo 或 cloud', 500);
  const dataFile = options.dataFile || env.MANAGEMENT_DATA_FILE || defaultDataFile();
  const users = usersFromConfig(options.users === undefined ? usersFromFile(env, dataFile) : options.users, mode);
  // 门店目前只有店主与店员两个人；演示身份同名，便于一键进入后与账号共用同一套排班。
  const demoUsers = ['owner', 'staff'].map(role => ({ username: 'demo-' + role, name: role === 'owner' ? '顾晟羽' : '王宇欣', role }));
  const now = options.now || Date.now;
  const configuredOrigin = options.origin || env.MANAGEMENT_ORIGIN || '';
  if (configuredOrigin && (!/^https?:\/\//.test(configuredOrigin) || new URL(configuredOrigin).origin !== configuredOrigin)) throw error('CONFIG_ERROR', 'MANAGEMENT_ORIGIN 须为不带路径的 http(s) 源地址', 500);
  if (mode === 'cloud' && !options.allowInsecureCloudForTests && (!configuredOrigin.startsWith('https://') || env.MANAGEMENT_COOKIE_SECURE === 'false' || options.secureCookie === false)) {
    throw error('HTTPS_CONFIG_REQUIRED', '真实云模式必须配置 HTTPS 的 MANAGEMENT_ORIGIN，并启用 Secure 会话 Cookie', 500);
  }
  const secureCookie = options.secureCookie === undefined ? mode === 'cloud' || env.MANAGEMENT_COOKIE_SECURE === 'true' : options.secureCookie;
  const adapter = options.adapter || await createStore({ mode, env, dataFile, cloudSdk: options.cloudSdk, now: new Date(now()) });
  const service = createShopService({ adapter, adminOpenids: [...users, ...demoUsers].map(userId), now: () => new Date(now()) });
  const equipment = options.equipmentHandler || createEquipmentService(adapter, now);
  const staff = options.staffHandler || createStaffService(adapter, now, users.length ? users : demoUsers);
  const inventory = options.inventoryHandler || createInventoryService(adapter, now);
  const sessions = new Map();
  const loginLimit = limiter(options.loginLimit || 5, 15 * 60000, now);
  const ipLoginLimit = limiter(40, 15 * 60000, now);
  const actionLimit = limiter(300, 60000, now);
  const dummy = parseHash('scrypt-v1:' + '00'.repeat(16) + ':' + '00'.repeat(64));
  const assets = Object.freeze({ '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
    '/style.css': ['style.css', 'text/css; charset=utf-8'], '/equipment.js': ['equipment.js', 'application/javascript; charset=utf-8'], '/equipment.css': ['equipment.css', 'text/css; charset=utf-8'],
    '/board.js': ['board.js', 'application/javascript; charset=utf-8'], '/board.css': ['board.css', 'text/css; charset=utf-8'],
    '/motion.js': ['motion.js', 'application/javascript; charset=utf-8'], '/motion.css': ['motion.css', 'text/css; charset=utf-8'],
    '/staff.js': ['staff.js', 'application/javascript; charset=utf-8'], '/staff.css': ['staff.css', 'text/css; charset=utf-8'],
    '/inventory.js': ['inventory.js', 'application/javascript; charset=utf-8'], '/inventory.css': ['inventory.css', 'text/css; charset=utf-8'],
    '/appointments.js': ['appointments.js', 'application/javascript; charset=utf-8'], '/appointments.css': ['appointments.css', 'text/css; charset=utf-8'],
    '/customers.css': ['customers.css', 'text/css; charset=utf-8'],
    ...(mode === 'demo' ? { '/customer': ['customer.html', 'text/html; charset=utf-8'], '/customer.js': ['customer.js', 'application/javascript; charset=utf-8'] } : {}) });
  const staticDir = options.staticDir || __dirname;
  let origin = configuredOrigin, closed = false;
  function headers(response) {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY'); response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  }
  function send(response, status, data) { response.statusCode = status; response.setHeader('Content-Type', 'application/json; charset=utf-8'); response.end(JSON.stringify(data)); }
  function cookie(name, value, maxAge) { return `${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookie ? '; Secure' : ''}`; }
  function session(request) {
    const token = cookies(request)[SESSION_COOKIE], found = sessions.get(token);
    if (!found || found.expiresAt <= now()) { if (found) sessions.delete(token); return null; }
    return found;
  }
  function setSession(request, response, user) {
    const old = cookies(request)[SESSION_COOKIE]; if (old) sessions.delete(old);
    for (const [key, value] of sessions) if (value.expiresAt <= now()) sessions.delete(key);
    if (sessions.size >= 1000) throw error('RATE_LIMITED', '当前登录会话过多，请稍后再试', 429);
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, { user, expiresAt: now() + 12 * 3600000 });
    response.setHeader('Set-Cookie', cookie(SESSION_COOKIE, token, 12 * 3600));
  }
  function checkHost(request) {
    const expected = new URL(origin);
    const localHosts = new Set([expected.host]);
    if (!configuredOrigin) { localHosts.add('localhost:' + server.address().port); localHosts.add('127.0.0.1:' + server.address().port); }
    if (!localHosts.has(request.headers.host)) throw error('BAD_HOST', '主机地址未获允许', 403);
  }
  function checkWriteOrigin(request) {
    const allowed = new Set([origin]);
    if (!configuredOrigin) { allowed.add('http://localhost:' + server.address().port); allowed.add('http://127.0.0.1:' + server.address().port); }
    if (!allowed.has(request.headers.origin) || request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin') throw error('CROSS_SITE_FORBIDDEN', '拒绝跨站写入，请从后台页面操作', 403);
  }
  // 预览端（本机 5173）联调入口：仅 demo 模式开放，只接受白名单来源。
  const PREVIEW_ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
  const PREVIEW_OWNER = 'preview_demo_customer';
  const liveClients = new Set();
  function previewOrigin(request) { return PREVIEW_ORIGINS.has(request.headers.origin) ? request.headers.origin : ''; }
  function allowPreview(response, request) {
    const source = previewOrigin(request);
    if (!source) return;
    response.setHeader('Access-Control-Allow-Origin', source);
    response.setHeader('Vary', 'Origin');
  }
  function requirePreview(request) {
    if (mode !== 'demo') throw error('NOT_FOUND', '页面或接口不存在', 404);
    if (!previewOrigin(request)) throw error('CROSS_SITE_FORBIDDEN', '预览来源未获允许', 403);
  }
  function broadcast(event, data) {
    const payload = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
    for (const client of liveClients) { try { client.write(payload); } catch (_) { liveClients.delete(client); } }
  }
  function previewOrder(order) { return D.publicOrder(order, new Date(now())); }
  async function createPreviewOrder(input) {
    const contact = input.contact && typeof input.contact === 'object' ? input.contact : {};
    const name = typeof contact.name === 'string' ? contact.name.trim() : '';
    const phone = typeof contact.phone === 'string' ? contact.phone : '';
    if (!name || name.length > 30) throw error('INVALID_CONTACT', '请填写联系人称呼', 400);
    if (!/^1\d{10}$/.test(phone)) throw error('INVALID_CONTACT', '请填写正确的 11 位手机号', 400);
    if (input.acceptedTerms !== true) throw error('TERMS_REQUIRED', '请先阅读并同意预约须知', 400);
    const date = D.dateString(input.date), slotId = D.text(input.slotId, '预约场次', 1, 40);
    const people = D.integer(input.people === undefined ? 1 : input.people, '人数', 1, 8);
    const productId = typeof input.productId === 'string' ? input.productId.slice(0, 40) : '';
    const productName = typeof input.productName === 'string' ? input.productName.slice(0, 60) : '';
    const unit = Number.isSafeInteger(input.unitPriceCents) && input.unitPriceCents > 0 ? input.unitPriceCents : null;
    const portions = Number.isInteger(input.portions) && input.portions > 0 && input.portions <= 8 ? input.portions : null;
    const created = await service.dispatch({ action: 'createBooking', payload: { serviceId: 'bead', date, slotId, people, contact: { name, phone }, acceptedTerms: true, requestId: 'preview-' + crypto.randomUUID() } }, { openid: PREVIEW_OWNER });
    if (!created.ok) throw error(created.error && created.error.code || 'BOOKING_FAILED', created.error && created.error.message || '预约未完成', 400);
    const stored = await adapter.get(C.orders, created.data.order.id);
    const amountCents = unit === null ? stored.amountCents : unit * (portions || people);
    const timestamp = new Date(now()).toISOString();
    const order = Object.assign({}, stored, {
      ownerOpenid: PREVIEW_OWNER, source: 'preview', productId, productName,
      serviceName: productName || stored.serviceName, amountCents,
      status: amountCents ? 'pending_payment' : 'submitted', paidCents: 0,
      expiresAt: new Date(now() + 15 * 60000).toISOString(), updatedAt: timestamp
    });
    await adapter.set(C.orders, order.id, order);
    broadcast('orders', { action: 'created', id: order.id, status: order.status });
    return previewOrder(order);
  }
  async function loginPreviewCustomer(input) {
    const type = input.loginType === 'wechat' ? 'wechat' : 'phone';
    let id, name = typeof input.name === 'string' ? input.name.trim().slice(0, 20) : '', phone = '';
    if (type === 'phone') {
      phone = typeof input.phone === 'string' ? input.phone : '';
      if (!/^1\d{10}$/.test(phone)) throw error('INVALID_PHONE', '请填写 11 位手机号', 400);
      if (String(input.code || '') !== '123456') throw error('INVALID_CODE', '验证码不正确，演示验证码为 123456', 400);
      id = 'phone_' + phone;
      if (!name) name = '顾客' + phone.slice(-4);
    } else {
      const openid = typeof input.openid === 'string' ? input.openid : '';
      if (!/^wx_demo_[a-z0-9]{4,12}$/.test(openid)) throw error('INVALID_OPENID', '微信身份无效', 400);
      id = openid;
      if (!name) name = '微信用户';
    }
    const existing = await adapter.get('shop_customers', id) || {};
    const timestamp = new Date(now()).toISOString();
    const customer = { id, loginType: type, name: existing.name || name, phone: existing.phone || phone, openid: type === 'wechat' ? id : '',
      createdAt: existing.createdAt || timestamp, lastLoginAt: timestamp, loginCount: (Number(existing.loginCount) || 0) + 1,
      ...(existing.note ? { note: existing.note } : {}), ...(existing.tags && existing.tags.length ? { tags: existing.tags } : {}) };
    await adapter.set('shop_customers', id, customer);
    broadcast('customers', { action: 'login', id, loginType: type });
    return customer;
  }

  async function payPreviewOrder(id) {
    const order = await adapter.get(C.orders, D.text(id, '订单号', 1, 80));
    if (!order || order.ownerOpenid !== PREVIEW_OWNER) throw error('ORDER_NOT_FOUND', '未找到这笔订单', 404);
    if (order.status === 'paid') return previewOrder(order);
    if (order.status !== 'pending_payment') throw error('CANNOT_PAY', '这笔订单当前不可支付', 400);
    if (order.expiresAt && new Date(order.expiresAt).getTime() <= now()) throw error('ORDER_EXPIRED', '付款时间已过，请重新预约', 400);
    const timestamp = new Date(now()).toISOString();
    const next = Object.assign({}, order, { status: 'paid', paidCents: order.amountCents || 0, paidAt: timestamp, paymentSimulation: true, updatedAt: timestamp });
    await adapter.set(C.orders, next.id, next);
    broadcast('orders', { action: 'paid', id: next.id, status: 'paid' });
    return previewOrder(next);
  }
  async function cancelPreviewOrder(id) {
    const order = await adapter.get(C.orders, D.text(id, '订单号', 1, 80));
    if (!order || order.ownerOpenid !== PREVIEW_OWNER) throw error('ORDER_NOT_FOUND', '未找到这笔订单', 404);
    if (order.status === 'cancelled') return previewOrder(order);
    if (!['pending_payment', 'submitted'].includes(order.status)) throw error('CANNOT_CANCEL', '这笔订单请联系店员处理', 400);
    const timestamp = new Date(now()).toISOString();
    const next = Object.assign({}, order, { status: 'cancelled', updatedAt: timestamp });
    await adapter.set(C.orders, next.id, next);
    broadcast('orders', { action: 'cancelled', id: next.id, status: 'cancelled' });
    return previewOrder(next);
  }
  async function guest(request, response, create) {
    const token = cookies(request)[GUEST_COOKIE];
    if (typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      const key = crypto.createHash('sha256').update(token).digest('hex');
      const record = await adapter.get('shop_management_guests', key);
      if (record?.openid && record.expiresAt > now()) return record.openid;
    }
    if (!create) throw error('CUSTOMER_SESSION_REQUIRED', '请先打开本机顾客联调页面', 401);
    const next = crypto.randomBytes(32).toString('base64url'), key = crypto.createHash('sha256').update(next).digest('hex');
    const openid = 'management_guest_' + crypto.randomBytes(20).toString('hex');
    await adapter.set('shop_management_guests', key, { openid, expiresAt: now() + 7 * 86400000 });
    response.setHeader('Set-Cookie', cookie(GUEST_COOKIE, next, 7 * 86400));
    return openid;
  }
  async function execute(action, payload, user) {
    if (action === 'adminFindOrder') {
      const id = D.text(payload.id, '完整订单号', 1, 80);
      const order = await adapter.get(C.orders, id);
      if (!order) D.fail('ORDER_NOT_FOUND', '未找到该订单，请核对完整订单号');
      return { ok: true, data: { order: D.publicOrder(order, new Date(now())) } };
    }
    if (action === 'adminCustomers') return { ok: true, data: { customers: await adapter.listCustomers(200) } };
    if (action === 'customerAnnotate') {
      // 只写后台自己的标签与备注，前端登录带来的昵称、手机号、登录时间保持不动。
      const customerId = D.text(payload.id, '客户编号', 1, 80);
      const existing = await adapter.get('shop_customers', customerId);
      if (!existing) D.fail('CUSTOMER_NOT_FOUND', '这位客户不在注册名单中');
      const note = D.text(payload.note === undefined ? '' : payload.note, '备注', 0, 80);
      const tags = customerTags(payload.tags === undefined ? [] : payload.tags);
      const customer = { ...existing, note, tags, annotatedAt: new Date(now()).toISOString(), annotatedBy: user.name };
      await adapter.set('shop_customers', customerId, customer);
      broadcast('customers', { action: 'annotate', id: customerId });
      return { ok: true, data: { customer } };
    }
    if (action === 'adminSeatDay') return { ok: true, data: await seatDay(adapter, payload, now) };
    if (EQUIPMENT_ACTIONS.includes(action)) return { ok: true, data: await equipment(action, payload, publicUser(user)) };
    if (STAFF_ACTIONS.has(action)) return { ok: true, data: await staff(action, payload, publicUser(user)) };
    if (INVENTORY_ACTIONS.has(action)) return { ok: true, data: await inventory(action, payload, publicUser(user)) };
    return service.dispatch({ action, payload }, { openid: userId(user) });
  }
  const server = http.createServer(async (request, response) => {
    headers(response);
    try {
      checkHost(request);
      const url = new URL(request.url, origin), pathname = url.pathname;
      if (pathname.startsWith('/api/preview')) allowPreview(response, request);
      if (request.method === 'OPTIONS' && pathname.startsWith('/api/preview')) {
        requirePreview(request);
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', 'content-type');
        response.setHeader('Access-Control-Max-Age', '600');
        response.statusCode = 204;
        return response.end();
      }
      if (request.method === 'GET' && pathname === '/api/stream') {
        if (!session(request)) throw error('LOGIN_REQUIRED', '请先登录门店后台', 401);
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        response.write('event: hello\ndata: {"ok":true}\n\n');
        liveClients.add(response);
        const heartbeat = setInterval(() => { try { response.write(': ping\n\n'); } catch (_) {} }, 25000);
        request.on('close', () => { clearInterval(heartbeat); liveClients.delete(response); });
        return;
      }
      if (request.method === 'GET' && pathname === '/api/preview/ping') {
        requirePreview(request);
        return send(response, 200, { ok: true, mode });
      }
      if (request.method === 'GET' && pathname === '/api/preview/orders') {
        requirePreview(request);
        const orders = await adapter.listOrders(PREVIEW_OWNER, 100);
        return send(response, 200, { ok: true, orders: orders.map(previewOrder) });
      }
      if (request.method === 'GET' && pathname === '/api/preview/order') {
        requirePreview(request);
        const order = await adapter.get(C.orders, D.text(url.searchParams.get('id') || '', '订单号', 1, 80));
        if (!order || order.ownerOpenid !== PREVIEW_OWNER) throw error('ORDER_NOT_FOUND', '未找到这笔订单', 404);
        return send(response, 200, { ok: true, order: previewOrder(order) });
      }
      if (request.method === 'GET' && pathname === '/api/session') return send(response, 200, { user: publicUser(session(request)?.user), mode });
      if (request.method === 'GET' && Object.prototype.hasOwnProperty.call(assets, pathname)) {
        const [file, type] = assets[pathname];
        const body = await fs.readFile(path.join(staticDir, file));
        if (pathname === '/customer') await guest(request, response, true);
        response.statusCode = 200; response.setHeader('Content-Type', type); return response.end(body);
      }
      if (request.method !== 'POST' || !['/api/login', '/api/demo-login', '/api/logout', '/api/action', '/api/customer', '/api/preview/order', '/api/preview/pay', '/api/preview/cancel', '/api/preview/login'].includes(pathname)) throw error('NOT_FOUND', '页面或接口不存在', 404);
      if (pathname === '/api/customer' && mode !== 'demo') throw error('NOT_FOUND', '页面或接口不存在', 404);
      if (pathname === '/api/demo-login' && mode !== 'demo') throw error('NOT_FOUND', '页面或接口不存在', 404);
      if (pathname.startsWith('/api/preview/')) {
        requirePreview(request);
        actionLimit('preview:' + (request.socket.remoteAddress || 'unknown'));
        const previewInput = await readJson(request);
        if (pathname === '/api/preview/login') return send(response, 200, { ok: true, customer: await loginPreviewCustomer(previewInput) });
        if (pathname === '/api/preview/order') return send(response, 200, { ok: true, order: await createPreviewOrder(previewInput) });
        if (pathname === '/api/preview/pay') return send(response, 200, { ok: true, order: await payPreviewOrder(previewInput.id) });
        return send(response, 200, { ok: true, order: await cancelPreviewOrder(previewInput.id) });
      }
      checkWriteOrigin(request);
      const input = await readJson(request);
      const ip = request.socket.remoteAddress || 'unknown';
      if (pathname === '/api/login') {
        ipLoginLimit(ip);
        const username = typeof input.username === 'string' ? input.username : '';
        loginLimit(ip + ':' + username.slice(0, 64));
        const user = users.find(item => item.username === username);
        const password = typeof input.password === 'string' && Buffer.byteLength(input.password) <= 256 ? input.password : '';
        const target = user?.hash || dummy, calculated = await scrypt(password, target.salt, 64, SCRYPT_OPTIONS);
        if (!crypto.timingSafeEqual(calculated, target.key) || !user) throw error('LOGIN_FAILED', '账号或密码不正确', 401);
        setSession(request, response, user); return send(response, 200, { user: publicUser(user), mode });
      }
      if (pathname === '/api/demo-login') {
        ipLoginLimit(ip);
        const user = demoUsers.find(item => item.role === input.role);
        if (!user) throw error('INVALID_ROLE', '请选择店主或店员演示身份');
        setSession(request, response, user); return send(response, 200, { user: publicUser(user), mode });
      }
      if (pathname === '/api/logout') {
        sessions.delete(cookies(request)[SESSION_COOKIE]); response.setHeader('Set-Cookie', cookie(SESSION_COOKIE, '', 0));
        return send(response, 200, { user: null, mode });
      }
      if (pathname === '/api/customer') {
        actionLimit('customer:' + ip);
        const openid = await guest(request, response, false);
        if (!CUSTOMER_ACTIONS.has(input.action)) throw error('ACTION_FORBIDDEN', '顾客联调入口不允许此操作', 403);
        const payload = input.payload === undefined ? {} : D.object(input.payload);
        const result = await service.dispatch({ action: input.action, payload }, { openid });
        // 顾客提交预约后立刻推给已登录的工作台，页面无需刷新。
        if (result?.ok && CUSTOMER_ORDER_ACTIONS.has(input.action)) broadcast('orders', { action: input.action, id: result.data?.order?.id || null, status: result.data?.order?.status || null });
        return send(response, 200, result);
      }
      const current = session(request);
      if (!current) throw error('LOGIN_REQUIRED', '请先登录门店后台', 401);
      actionLimit('management:' + ip);
      if (!ACTIONS.has(input.action)) throw error('ACTION_FORBIDDEN', '此接口不允许该操作', 403);
      const payload = input.payload === undefined ? {} : D.object(input.payload);
      // Per the owner's instruction, both account roles have identical management permissions.
      // All write attempts have a server-side actor record; the browser cannot choose the actor.
      let audit;
      if (!READ_ACTIONS.has(input.action)) {
        audit = { id: crypto.randomUUID(), action: input.action, actor: { username: current.user.username, ...publicUser(current.user) },
          subjectId: typeof payload.id === 'string' ? payload.id.slice(0, 80) : null, at: new Date(now()).toISOString(), status: 'started' };
        await adapter.set(AUDIT_COLLECTION, audit.id, audit);
      }
      let result;
      try { result = await execute(input.action, payload, current.user); }
      catch (failure) {
        result = { ok: false, error: { code: failure instanceof D.DomainError ? failure.code : 'INTERNAL_ERROR', message: failure instanceof D.DomainError ? failure.message : '操作失败，请稍后重试' } };
      }
      if (audit) {
        try { await adapter.set(AUDIT_COLLECTION, audit.id, { ...audit, status: result.ok ? 'completed' : 'rejected', errorCode: result.error?.code || null }); }
        catch (_) { console.error('management audit completion failed', { id: audit.id }); }
      }
      // 后台改了订单后也推一次，其他同事的窗口会同步刷新。
      if (result?.ok && MANAGEMENT_ORDER_ACTIONS.has(input.action)) broadcast('orders', { action: input.action, id: result.data?.order?.id || null, status: result.data?.order?.status || null });
      return send(response, 200, result);
    } catch (failure) {
      if (response.writableEnded) return;
      const known = failure.status || failure instanceof D.DomainError;
      if (!known) console.error('[management]', failure);
      return send(response, failure.status || (failure instanceof D.DomainError ? 400 : 500), { ok: false, error: {
        code: known ? failure.code : 'INTERNAL_ERROR', message: known ? failure.message : '后台服务暂时不可用，请查看服务端日志' } });
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 50;
  return {
    server, adapter, mode,
    async listen(port = 4318) {
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw error('CONFIG_ERROR', '端口必须为 0–65535 的整数');
      try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); }); });
        if (!configuredOrigin) origin = 'http://127.0.0.1:' + server.address().port;
        return { host: '127.0.0.1', port: server.address().port, origin, mode };
      } catch (failure) { await adapter.close?.(); throw failure; }
    },
    async close() {
      if (closed) return; closed = true;
      if (server.listening) await new Promise((resolve, reject) => server.close(failure => failure ? reject(failure) : resolve()));
      sessions.clear(); await adapter.close?.();
    }
  };
}
function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(command, args, { stdio: 'ignore', detached: true }).unref(); }
  catch (_) { /* 打不开浏览器时，用户可手动访问终端里的地址 */ }
}
async function main() {
  if (process.argv.includes('--hash-password')) {
    // Read locally from stdin, never command-line arguments or the chat. Only the salted hash is printed.
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
    process.stdout.write(await hashPassword(password) + '\n'); return;
  }
  const packaged = isPackaged(), autoOpen = packaged && !process.argv.includes('--no-open');
  if (packaged) {
    if (process.platform === 'win32') { try { execFileSync('cmd', ['/c', 'chcp 65001'], { stdio: 'ignore' }); } catch (_) { /* 仅影响终端中文显示 */ } }
    process.stdout.write('原点创客空间 · 门店后台（独立版）\n关闭这个窗口就停止服务。\n\n');
  }
  const port = process.env.MANAGEMENT_PORT ? Number(process.env.MANAGEMENT_PORT) : 4318;
  let app;
  try { app = await createManagementServer(); }
  catch (failure) {
    // 数据文件被另一个后台占用时，说明后台已在运行，直接把已有页面打开。
    if (!packaged || failure.code !== 'STORE_LOCKED') throw failure;
    const running = 'http://127.0.0.1:' + port + '/';
    process.stdout.write('后台已经在运行，正在打开已有页面：' + running + '\n');
    if (autoOpen) openBrowser(running);
    return;
  }
  let address;
  try { address = await app.listen(port); }
  catch (failure) {
    if (failure.code !== 'EADDRINUSE') throw failure;
    const running = 'http://127.0.0.1:' + port + '/';
    process.stdout.write('端口已被占用，正在打开已有页面：' + running + '\n');
    if (autoOpen) openBrowser(running);
    return;
  }
  process.stdout.write(`原点创客空间门店后台：${address.origin}（${address.mode === 'demo' ? '本机演示，不连接微信，不会收款' : '真实云数据'}）\n`);
  if (address.mode === 'demo') process.stdout.write('顾客联调页面：' + address.origin + '/customer\n');
  if (packaged) process.stdout.write('数据文件：' + (process.env.MANAGEMENT_DATA_FILE || defaultDataFile()) + '\n');
  if (autoOpen) { openBrowser(address.origin + '/'); process.stdout.write('已自动打开浏览器；若未出现页面，请手动访问上面的地址。\n'); }
  let ending = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, async () => { if (ending) return; ending = true; await app.close(); process.exit(0); });
}
if (require.main === module) main().catch(failure => { console.error(failure.code || 'START_FAILED', failure.message); process.exitCode = 1; });
module.exports = { createManagementServer, hashPassword, usersFromConfig, seatDay, ACTIONS, CUSTOMER_ACTIONS, SESSION_COOKIE, GUEST_COOKIE, AUDIT_COLLECTION };
