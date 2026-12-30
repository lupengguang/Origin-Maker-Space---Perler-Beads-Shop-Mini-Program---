const config = require('../app.config');
const { STORE, SERVICES, PRODUCTS, SLOT_DEFINITIONS } = require('./catalog');
const { dateString } = require('./format');
const maker = require('./maker');
const sync = require('./sync');
const KEY = 'wudaokou_booking_demo_v1';
function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
function state() {
  const stored = wx.getStorageSync(KEY);
  const data = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  data.orders = Array.isArray(data.orders) ? data.orders : [];
  data.blocks = Array.isArray(data.blocks) ? data.blocks : [];
  data.requests = data.requests && typeof data.requests === 'object' && !Array.isArray(data.requests) ? data.requests : {};
  return data;
}
function save(data) { wx.setStorageSync(KEY, data); }
function clone(data) { return JSON.parse(JSON.stringify(data)); }
function slotTime(date, start) { return new Date(date + 'T' + start + ':00+08:00').getTime(); }
function active(order) { return ['confirmed', 'paid', 'processing', 'ready'].includes(order.status) || ['refund_requested', 'payment_exception'].includes(order.status) && order.paidCents > 0 || order.status === 'pending_payment' && new Date(order.expiresAt).getTime() > Date.now(); }
function slotsFor(data, payload) {
  const service = SERVICES.find(item => item.id === payload.serviceId);
  if (!service) fail('INVALID_SERVICE', '请选择体验项目');
  return SLOT_DEFINITIONS.map(slot => {
    const occupied = data.orders.filter(o => o.type === 'booking' && o.date === payload.date && o.slotId === slot.id && active(o)).reduce((sum, order) => sum + order.people, 0);
    const blocked = (data.blocks || []).filter(b => b.status !== 'released' && b.date === payload.date && b.slotId === slot.id).reduce((sum, b) => sum + b.people, 0);
    const serviceOccupied = data.orders.filter(o => o.type === 'booking' && o.serviceId === payload.serviceId && o.date === payload.date && o.slotId === slot.id && active(o)).reduce((sum, order) => sum + order.people, 0);
    const remaining = Math.max(0, Math.min(STORE.capacity - occupied - blocked, service.capacity - serviceOccupied));
    const past = slotTime(payload.date, slot.start) <= Date.now();
    return Object.assign({ date: payload.date, capacity: STORE.capacity, remaining, enabled: !past && remaining >= (payload.people || 1), reason: past ? '已过开始时间' : remaining < (payload.people || 1) ? '名额不足' : '' }, slot);
  });
}
function contactValid(contact) { if (!contact || !String(contact.name || '').trim() || !/^1\d{10}$/.test(contact.phone || '')) fail('INVALID_CONTACT', '请填写称呼和正确的 11 位手机号'); }
function findOrder(data, id) { const order = data.orders.find(item => item.id === id); if (!order) fail('NOT_FOUND', '未找到此订单'); return order; }
function removeDemoPhoto(id) {
  const key = maker.photoKey(id);
  if (typeof wx.removeStorageSync === 'function') wx.removeStorageSync(key);
  else wx.setStorageSync(key, '');
}
function demoMaker(action, payload, data) {
  const center = maker.normalizeCenter(data.makerCenter || data.maker);
  if (action === 'makerCenter') return clone(center);
  if (action === 'getWorkPhoto' || action === 'setWorkPhoto') {
    const id = maker.validateWorkId(payload.id);
    const work = center.works.find(item => item.id === id);
    if (!work) fail('WORK_NOT_FOUND', '请先保存自己的作品，再查看或添加照片');
    const key = maker.photoKey(id);
    if (action === 'getWorkPhoto') return { jpeg: wx.getStorageSync(key) || '' };
    const jpeg = maker.validateJpeg(payload.jpeg);
    if (jpeg) wx.setStorageSync(key, jpeg);
    else removeDemoPhoto(id);
    work.hasPhoto = Boolean(jpeg); work.updatedAt = new Date().toISOString();
    data.makerCenter = center; save(data);
    return { jpeg };
  }
  const updated = maker.applyCenterAction(center, action, payload, new Date().toISOString());
  if (action === 'deleteWork') removeDemoPhoto(payload.id);
  data.makerCenter = updated; save(data);
  return clone(updated);
}
function demo(action, payload) {
  const data = state();
  if (maker.ACTIONS.includes(action)) return demoMaker(action, payload, data);
  data.blocks = data.blocks || []; data.requests = data.requests || {};
  data.orders.forEach(order => { if (order.status === 'pending_payment' && order.expiresAt && new Date(order.expiresAt).getTime() <= Date.now()) order.status = 'expired'; });
  save(data);
  if (action === 'bootstrap') return { store: STORE, services: SERVICES, products: clone(PRODUCTS) };
  if (action === 'sendLoginCode') {
    if (!/^1\d{10}$/.test(payload.phone || '')) fail('INVALID_PHONE', '请填写 11 位手机号');
    return { sent: true, demoCode: '123456' };
  }
  if (action === 'customerLogin') {
    const type = payload.loginType === 'wechat' ? 'wechat' : 'phone';
    let id, name, phone = '';
    if (type === 'phone') {
      if (!/^1\d{10}$/.test(payload.phone || '')) fail('INVALID_PHONE', '请填写 11 位手机号');
      if (String(payload.code || '') !== '123456') fail('INVALID_CODE', '验证码不正确，演示验证码为 123456');
      id = 'phone_' + payload.phone; phone = payload.phone; name = payload.name || '顾客' + payload.phone.slice(-4);
    } else {
      if (!/^wx_demo_[a-z0-9]{4,12}$/.test(payload.openid || '')) fail('INVALID_OPENID', '微信身份无效');
      id = payload.openid; name = payload.name || '微信用户';
    }
    data.customers = data.customers && typeof data.customers === 'object' && !Array.isArray(data.customers) ? data.customers : {};
    const existing = data.customers[id] || {};
    const now = new Date().toISOString();
    const profile = { id, loginType: type, name, phone, openid: type === 'wechat' ? payload.openid : '', createdAt: existing.createdAt || now, lastLoginAt: now, loginCount: (Number(existing.loginCount) || 0) + 1 };
    data.customers[id] = profile; save(data);
    return { customer: clone(profile) };
  }
  if (action === 'profile') return { openid: 'demo-local-only', isAdmin: true, isDemo: true };
  if (action === 'availability') return { slots: slotsFor(data, payload) };
  if (action === 'listOrders') return { orders: clone(data.orders).reverse() };
  if (action === 'adminList') return { orders: clone(data.orders).reverse(), blocks: clone(data.blocks.filter(block => block.status !== 'released')) };
  if (action === 'getOrder') return { order: clone(findOrder(data, payload.id)) };
  if (action === 'getPayment') { findOrder(data, payload.id); return { enabled: false, reason: '当前为本机演示，不会收款，也不会把订单标为已支付。正式上线后通过微信支付确认付款结果。' }; }
  if (action === 'createBooking' || action === 'createInquiry') {
    if (!payload.acceptedTerms) fail('TERMS_REQUIRED', '请先阅读并同意预约须知和隐私说明');
    contactValid(payload.contact);
    if (!payload.requestId) fail('REQUEST_ID_REQUIRED', '请重新提交');
    if (data.requests[payload.requestId]) return { order: clone(findOrder(data, data.requests[payload.requestId])) };
    const now = new Date().toISOString();
    let order = { id: 'DEMO-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(), contact: { name: payload.contact.name.trim(), phone: payload.contact.phone }, createdAt: now, updatedAt: now, isDemo: true, files: [] };
    if (action === 'createBooking') {
      const service = SERVICES.find(item => item.id === payload.serviceId);
      if (!Number.isInteger(payload.people) || payload.people < 1 || payload.people > STORE.capacity) fail('INVALID_PEOPLE', '人数须为 1–' + STORE.capacity + ' 人');
      const slot = slotsFor(data, payload).find(item => item.id === payload.slotId);
      if (!slot || !slot.enabled) fail('SLOT_UNAVAILABLE', '此时段暂不可预约，请重新选择');
      const product = payload.productId ? PRODUCTS.find(item => item.id === payload.productId && item.serviceId === service.id) : null;
      if (payload.productId && !product) fail('INVALID_PRODUCT', '该产品暂不可选，请重新挑选');
      const unitPrice = product ? product.priceCents : service.priceCents;
      order = Object.assign(order, { type: 'booking', status: 'pending_payment', serviceId: service.id, serviceName: product ? product.name : service.name, productId: product ? product.id : '', productName: product ? product.name : '', date: payload.date, slotId: slot.id, start: slot.start, end: slot.end, people: payload.people, amountCents: unitPrice * payload.people, expiresAt: new Date(Date.now() + 15 * 60000).toISOString() });
    } else {
      if (!['print', 'laser', 'group'].includes(payload.type)) fail('INVALID_TYPE', '请选择询价类型');
      if (!String(payload.requirements || '').trim()) fail('REQUIREMENTS_REQUIRED', '请填写需求说明');
      order = Object.assign(order, { type: payload.type, status: 'submitted', requirements: payload.requirements.trim(), files: clone(payload.files || []) });
    }
    data.orders.push(order); data.requests[payload.requestId] = order.id; save(data); return { order: clone(order) };
  }
  if (action === 'cancelOrder') {
    const order = findOrder(data, payload.id);
    if (['confirmed', 'paid', 'processing', 'ready'].includes(order.status) && order.paidCents > 0) { order.status = 'refund_requested'; order.updatedAt = new Date().toISOString(); save(data); return { order: clone(order) }; }
    if (!['submitted', 'pending_review', 'quoted', 'pending_payment', 'pending'].includes(order.status)) fail('CANNOT_CANCEL', '此订单请联系店员处理改期或退款');
    order.status = 'cancelled'; order.updatedAt = new Date().toISOString(); save(data); return { order: clone(order) };
  }
  if (action === 'adminUpdate') {
    const order = findOrder(data, payload.id);
    if (payload.quoteCents !== undefined) {
      if (!Number.isInteger(payload.quoteCents) || payload.quoteCents <= 0 || order.type === 'booking') fail('INVALID_QUOTE', '询价金额须为大于零的整数分');
      order.quoteCents = payload.quoteCents; order.status = 'quoted';
    }
    if (payload.status) {
      const allowed = { submitted: ['quoted', 'cancelled'], quoted: ['cancelled'], pending_payment: ['cancelled'], confirmed: ['processing', 'completed'], paid: ['processing', 'completed'], processing: ['ready'], ready: ['completed'] };
      if (!(allowed[order.status] || []).includes(payload.status)) fail('INVALID_TRANSITION', '该状态暂不能直接变更；付款状态由支付服务确认');
      if (payload.status === 'quoted' && !order.quoteCents) fail('QUOTE_REQUIRED', '请先录入报价');
      order.status = payload.status;
    }
    order.updatedAt = new Date().toISOString(); save(data); return { order: clone(order) };
  }
  if (action === 'adminBlock') {
    if (!SLOT_DEFINITIONS.some(slot => slot.id === payload.slotId) || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date || '') || payload.date < dateString() || !Number.isInteger(payload.people) || payload.people < 1 || payload.people > STORE.capacity) fail('INVALID_BLOCK', '请填写有效日期、时段和占用人数');
    const slot = slotsFor(data, { date: payload.date, serviceId: 'bead', people: payload.people }).find(item => item.id === payload.slotId);
    if (!slot.enabled) fail('CAPACITY_EXCEEDED', '此时段可用名额不足');
    const block = { id: 'BLOCK-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), date: payload.date, slotId: payload.slotId, people: payload.people, note: String(payload.note || '').trim(), status: 'active', createdAt: new Date().toISOString() };
    data.blocks.push(block); save(data); return { block: clone(block) };
  }
  if (action === 'adminUnblock') {
    const block = data.blocks.find(item => item.id === payload.id);
    if (!block) fail('NOT_FOUND', '未找到此占位记录');
    block.status = 'released'; block.releasedAt = new Date().toISOString(); save(data); return { block: clone(block) };
  }
  if (action === 'simulatePayment') {
    const order = findOrder(data, payload.id);
    if (order.status === 'paid') return { order: clone(order) };
    if (order.type !== 'booking') fail('INVALID_TYPE', '仅体验预约支持在线支付');
    if (order.status !== 'pending_payment') fail('CANNOT_PAY', '这笔订单当前不可支付');
    if (order.expiresAt && new Date(order.expiresAt).getTime() <= Date.now()) { order.status = 'expired'; save(data); fail('ORDER_EXPIRED', '付款时间已过，请重新预约'); }
    if (!(order.amountCents > 0)) fail('INVALID_AMOUNT', '订单金额待门店确认，暂不能支付');
    const now = new Date().toISOString();
    order.status = 'paid'; order.paidCents = order.amountCents; order.paidAt = now; order.simulatedPayment = true; order.updatedAt = now;
    save(data); return { order: clone(order) };
  }
  if (action === 'adminRecordRefund') {
    const order = findOrder(data, payload.id);
    if (!['refund_requested', 'payment_exception'].includes(order.status) || !(order.paidCents > 0)) fail('INVALID_REFUND', '仅可为确有已付款记录的退款请求登记；演示不能伪造付款');
    if (!String(payload.reference || '').trim()) fail('REFERENCE_REQUIRED', '请输入已完成退款的流水号');
    order.status = 'refund_recorded'; order.manualRefund = { reference: payload.reference.trim(), recordedAt: new Date().toISOString(), amountCents: order.paidCents }; order.updatedAt = new Date().toISOString(); order.refundRecordNotice = '仅记录人工核对结果，未自动核验退款，不会转账。'; save(data); return { order: clone(order) };
  }
  fail('UNKNOWN_ACTION', '暂不支持此操作');
}
async function call(action, payload) {
  if (config.mode === 'demo') {
    if (sync.supports(action) && await sync.available()) {
      try { return await sync.call(action, payload || {}); }
      catch (error) { if (!error || error.code !== 'SYNC_OFFLINE') throw error; }
    }
    return demo(action, payload || {});
  }
  if (config.mode !== 'cloud') fail('CONFIG_ERROR', '运行模式配置无效');
  if (!config.cloudEnv) fail('CONFIG_ERROR', '尚未配置云环境，请由管理员设置后再试');
  if (!wx.cloud) fail('CLOUD_UNAVAILABLE', '当前微信版本不支持云开发，请升级微信');
  const response = await wx.cloud.callFunction({ name: 'shop', data: { action, payload: payload || {} } });
  const result = response.result;
  if (!result || result.ok !== true) fail(result && result.error && result.error.code || 'SERVER_ERROR', result && result.error && result.error.message || '服务暂不可用，请稍后重试');
  return result.data;
}
module.exports = { call, isDemo: config.mode === 'demo' };
