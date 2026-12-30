// 本机联调：订单优先写入门店后台（127.0.0.1:4318），后台不可达时由调用方回退本机演示。
const BASE = 'http://127.0.0.1:4318';
const SUPPORTED = ['createBooking', 'listOrders', 'getOrder', 'cancelOrder', 'simulatePayment', 'customerLogin'];
let status = 'unknown';
let checkedAt = 0;
let probing = null;

function failure(code, message) { const error = new Error(message); error.code = code; return error; }
function offline() { return failure('SYNC_OFFLINE', '门店后台未连接'); }
function fromBody(body) { return failure(body && body.error && body.error.code || 'SYNC_FAILED', body && body.error && body.error.message || '后台未完成这次操作'); }

function http(method, path, data) {
  return new Promise((resolve, reject) => {
    if (typeof wx !== 'undefined' && typeof wx.request === 'function') {
      wx.request({
        url: BASE + path, method, data, timeout: 2000, header: { 'content-type': 'application/json' },
        success: response => { const body = response.data || {}; if (response.statusCode >= 200 && response.statusCode < 300 && body.ok !== false) resolve(body); else reject(fromBody(body)); },
        fail: () => reject(offline())
      });
      return;
    }
    if (typeof fetch === 'function') {
      fetch(BASE + path, { method, headers: { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data), mode: 'cors' })
        .then(async response => { const body = await response.json().catch(() => ({})); if (response.ok && body.ok !== false) resolve(body); else reject(fromBody(body)); })
        .catch(() => reject(offline()));
      return;
    }
    reject(offline());
  });
}

function supports(action) { return SUPPORTED.includes(action); }

async function available() {
  const stale = status === 'offline' && Date.now() - checkedAt > 15000;
  if (status === 'online') return true;
  if (status === 'offline' && !stale) return false;
  if (!probing) {
    probing = http('GET', '/api/preview/ping')
      .then(() => { status = 'online'; return true; })
      .catch(() => { status = 'offline'; return false; })
      .then(value => { checkedAt = Date.now(); probing = null; return value; });
  }
  return probing;
}

async function call(action, payload) {
  if (action === 'createBooking') {
    const body = await http('POST', '/api/preview/order', {
      productId: payload.productId || '', productName: payload.productName || '', unitPriceCents: payload.unitPriceCents, portions: payload.portions,
      date: payload.date, slotId: payload.slotId, people: payload.people,
      contact: payload.contact, acceptedTerms: payload.acceptedTerms
    });
    return { order: body.order };
  }
  if (action === 'simulatePayment') { const body = await http('POST', '/api/preview/pay', { id: payload.id }); return { order: body.order }; }
  if (action === 'cancelOrder') { const body = await http('POST', '/api/preview/cancel', { id: payload.id }); return { order: body.order }; }
  if (action === 'getOrder') { const body = await http('GET', '/api/preview/order?id=' + encodeURIComponent(payload.id)); return { order: body.order }; }
  if (action === 'listOrders') { const body = await http('GET', '/api/preview/orders'); return { orders: body.orders || [] }; }
  if (action === 'customerLogin') {
    const body = await http('POST', '/api/preview/login', { loginType: payload.loginType, phone: payload.phone, code: payload.code, openid: payload.openid, name: payload.name });
    return { customer: body.customer };
  }
  throw failure('SYNC_UNSUPPORTED', '后台暂不支持此操作');
}

module.exports = { BASE, supports, available, call };
