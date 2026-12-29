'use strict';

// 普通商户微信支付 API v3 适配。密钥仅从云函数环境读取，不放小程序端。
// 未配齐全部参数时始终关闭真实收款。
const crypto = require('node:crypto');
const https = require('node:https');

const REQUIRED = ['APP_ID', 'MCH_ID', 'MCH_SERIAL_NO', 'MCH_PRIVATE_KEY_BASE64',
  'PUBLIC_KEY_ID', 'PUBLIC_KEY_BASE64', 'NOTIFY_URL', 'API_V3_KEY'];

function settings(env = process.env) {
  const out = {};
  REQUIRED.forEach(key => { out[key] = env['WXPAY_' + key] || ''; });
  return out;
}

function isConfigured(env = process.env) {
  const cfg = settings(env);
  return REQUIRED.every(key => Boolean(cfg[key])) && /^https:\/\//.test(cfg.NOTIFY_URL)
    && Buffer.byteLength(cfg.API_V3_KEY, 'utf8') === 32;
}

function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function keyFromBase64(value) {
  return Buffer.from(value, 'base64').toString('utf8');
}

function outTradeNo(order, env = process.env) {
  return 'W' + crypto.createHash('sha256')
    .update((env.WXPAY_APP_ID || '') + ':' + order.id).digest('hex').slice(0, 30);
}

function amountFor(order) {
  const total = order.type === 'booking' ? order.amountCents : order.quoteCents;
  if (!Number.isSafeInteger(total) || total < 1 || total > 100000000) {
    throw failure('PRICE_NOT_SET', '请等待店员确认实际价格');
  }
  return total;
}

function sign(text, privateKeyBase64) {
  return crypto.sign('RSA-SHA256', Buffer.from(text), keyFromBase64(privateKeyBase64)).toString('base64');
}

function verifySignedMessage({ headers, rawBody }, env = process.env, now = Date.now()) {
  const cfg = settings(env);
  const normalized = {};
  Object.keys(headers || {}).forEach(key => { normalized[key.toLowerCase()] = headers[key]; });
  const timestamp = normalized['wechatpay-timestamp'];
  const nonce = normalized['wechatpay-nonce'];
  const signature = normalized['wechatpay-signature'];
  const serial = normalized['wechatpay-serial'];
  if (!timestamp || !nonce || !signature || serial !== cfg.PUBLIC_KEY_ID
      || !/^\d+$/.test(String(timestamp)) || Math.abs(now / 1000 - Number(timestamp)) > 300) {
    throw failure('PAY_SIGNATURE_INVALID', '支付通知或响应签名无效');
  }
  let valid = false;
  try {
    valid = crypto.verify('RSA-SHA256', Buffer.from(timestamp + '\n' + nonce + '\n' + rawBody + '\n'),
      keyFromBase64(cfg.PUBLIC_KEY_BASE64), Buffer.from(signature, 'base64'));
  } catch (_) { valid = false; }
  if (!valid) throw failure('PAY_SIGNATURE_INVALID', '支付通知或响应签名无效');
  return true;
}

function request(method, path, payload, env = process.env) {
  if (!isConfigured(env)) throw failure('PAYMENT_NOT_CONFIGURED', '微信支付尚未开通');
  const cfg = settings(env);
  const body = payload ? JSON.stringify(payload) : '';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(16).toString('hex');
  const signature = sign(method + '\n' + path + '\n' + timestamp + '\n' + nonce + '\n' + body + '\n', cfg.MCH_PRIVATE_KEY_BASE64);
  const authorization = 'WECHATPAY2-SHA256-RSA2048 mchid="' + cfg.MCH_ID
    + '",nonce_str="' + nonce + '",timestamp="' + timestamp + '",serial_no="'
    + cfg.MCH_SERIAL_NO + '",signature="' + signature + '"';
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.mch.weixin.qq.com', path, method,
      headers: { Authorization: authorization, Accept: 'application/json',
        'Wechatpay-Serial': cfg.PUBLIC_KEY_ID,
        'Content-Type': 'application/json', 'User-Agent': 'YuandianBooking/0.1',
        'Content-Length': Buffer.byteLength(body) }
    }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) { res.destroy(); reject(failure('PAY_RESPONSE_INVALID', '支付响应过大')); }
        else chunks.push(chunk);
      });
      res.on('error', () => reject(failure('PAY_NETWORK_ERROR', '支付服务连接失败，请稍后刷新订单')));
      res.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        try {
          // 官方关单成功返回 204 空响应；其余响应均验签。
          if (res.statusCode === 204 && rawBody === '') return resolve({});
          verifySignedMessage({ headers: res.headers, rawBody }, env);
          const result = JSON.parse(rawBody);
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const error = failure('PAY_UPSTREAM_ERROR', '微信支付处理失败，请联系门店或稍后重试');
            error.upstreamCode = result.code;
            throw error;
          }
          resolve(result);
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(8000, () => req.destroy(failure('PAY_TIMEOUT', '支付请求超时，请先刷新订单确认结果')));
    req.on('error', error => reject(error.code === 'PAY_TIMEOUT' ? error : failure('PAY_NETWORK_ERROR', '支付服务连接失败，请稍后刷新订单')));
    req.end(body);
  });
}

async function getPayment({ order, openid, now = Date.now() }, env = process.env) {
  if (!isConfigured(env)) return { enabled: false, reason: '尚未配置微信支付商户，当前不会发起收款' };
  const cfg = settings(env);
  if (!openid || order.ownerOpenid !== openid) throw failure('FORBIDDEN', '无权支付此订单');
  const expiry = order.reservation && order.reservation.expiresAt || order.paymentExpiresAt
    || order.quoteExpiresAt || order.holdUntil || order.expiresAt;
  const expiresAt = typeof expiry === 'number' ? expiry : Date.parse(expiry);
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs + 1000) throw failure('ORDER_EXPIRED', '付款时限已过，请重新预约或联系门店');
  const result = await request('POST', '/v3/pay/transactions/jsapi', {
    appid: cfg.APP_ID, mchid: cfg.MCH_ID,
    description: '原点创客空间-' + (order.serviceName || '定制服务'),
    out_trade_no: outTradeNo(order, env), time_expire: new Date(expiresAt).toISOString(),
    attach: order.id, notify_url: cfg.NOTIFY_URL,
    amount: { total: amountFor(order), currency: 'CNY' }, payer: { openid }
  }, env);
  if (!result.prepay_id) throw failure('PAY_RESPONSE_INVALID', '未取得有效支付参数');
  const timeStamp = String(Math.floor(Date.now() / 1000));
  const nonceStr = crypto.randomBytes(16).toString('hex');
  const pkg = 'prepay_id=' + result.prepay_id;
  return { enabled: true, payment: { timeStamp, nonceStr, package: pkg, signType: 'RSA',
    paySign: sign(cfg.APP_ID + '\n' + timeStamp + '\n' + nonceStr + '\n' + pkg + '\n', cfg.MCH_PRIVATE_KEY_BASE64) } };
}

function validateTransaction(transaction, order, env = process.env) {
  const cfg = settings(env);
  const identityMatches = transaction.appid === cfg.APP_ID && transaction.mchid === cfg.MCH_ID
    && transaction.out_trade_no === outTradeNo(order, env);
  // 未付款响应可能不含付款人信息；成功付款必须逐项核对金额、币种及付款人。
  const paidMatches = transaction.trade_state !== 'SUCCESS' || transaction.amount
    && transaction.amount.total === amountFor(order) && transaction.amount.currency === 'CNY'
    && transaction.payer && transaction.payer.openid === order.ownerOpenid;
  const correct = identityMatches && paidMatches;
  if (!correct) throw failure('PAY_ORDER_MISMATCH', '支付结果与订单不一致，需门店核对');
  if (transaction.trade_state === 'SUCCESS' && (!transaction.transaction_id || !transaction.success_time)) {
    throw failure('PAY_RESPONSE_INVALID', '支付结果缺少交易凭证');
  }
  return { paid: transaction.trade_state === 'SUCCESS', tradeState: transaction.trade_state,
    transactionId: transaction.transaction_id || '', paidCents: transaction.trade_state === 'SUCCESS' ? transaction.amount.total : 0,
    paidAt: transaction.success_time || '' };
}

async function queryPayment({ order }, env = process.env) {
  if (!isConfigured(env)) return { paid: false, tradeState: 'NOT_CONFIGURED' };
  const cfg = settings(env);
  try {
    const result = await request('GET', '/v3/pay/transactions/out-trade-no/'
      + encodeURIComponent(outTradeNo(order, env)) + '?mchid=' + encodeURIComponent(cfg.MCH_ID), null, env);
    return validateTransaction(result, order, env);
  } catch (error) {
    if (error.upstreamCode === 'ORDER_NOT_EXIST') return { paid: false, tradeState: 'NOTFOUND' };
    throw error;
  }
}

async function closePayment({ order }, env = process.env) {
  if (!isConfigured(env)) return { closed: false, reason: 'NOT_CONFIGURED' };
  try {
    await request('POST', '/v3/pay/transactions/out-trade-no/' + encodeURIComponent(outTradeNo(order, env)) + '/close',
      { mchid: settings(env).MCH_ID }, env);
    return { closed: true };
  } catch (error) {
    if (error.upstreamCode === 'ORDER_CLOSED' || error.upstreamCode === 'ORDER_NOT_EXIST') return { closed: true };
    if (error.upstreamCode === 'ORDERPAID') return { closed: false, reason: 'PAID' };
    throw error;
  }
}

function verifyNotification({ headers, rawBody }, env = process.env, now = Date.now()) {
  if (!isConfigured(env)) throw failure('PAYMENT_NOT_CONFIGURED', '支付回调尚未配置');
  if (typeof rawBody !== 'string' || Buffer.byteLength(rawBody) > 1024 * 1024) throw failure('PAY_BODY_INVALID', '通知报文无效');
  verifySignedMessage({ headers, rawBody }, env, now);
  const notification = JSON.parse(rawBody);
  if (notification.event_type !== 'TRANSACTION.SUCCESS') throw failure('PAY_EVENT_UNSUPPORTED', '不支持的通知类型');
  const resource = notification.resource || {};
  if (resource.algorithm !== 'AEAD_AES_256_GCM') throw failure('PAY_BODY_INVALID', '通知加密算法不正确');
  const encrypted = Buffer.from(resource.ciphertext || '', 'base64');
  if (encrypted.length < 17) throw failure('PAY_BODY_INVALID', '通知密文无效');
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(settings(env).API_V3_KEY), resource.nonce);
  decipher.setAuthTag(encrypted.subarray(encrypted.length - 16));
  decipher.setAAD(Buffer.from(resource.associated_data || ''));
  const decrypted = Buffer.concat([decipher.update(encrypted.subarray(0, encrypted.length - 16)), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

module.exports = { enabled: isConfigured(), isConfigured, getPayment, queryPayment, closePayment,
  verifyNotification, verifySignedMessage, validateTransaction, outTradeNo, amountFor, settings };
