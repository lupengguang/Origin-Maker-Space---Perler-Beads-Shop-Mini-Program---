'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const payment = require('../cloudfunctions/shop/payment');
const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const now = Date.parse('2026-11-01T10:00:00+08:00');
const env = {
  WXPAY_APP_ID: 'wx_test_only', WXPAY_MCH_ID: 'mch_test_only', WXPAY_MCH_SERIAL_NO: 'merchant_serial',
  WXPAY_MCH_PRIVATE_KEY_BASE64: Buffer.from(pair.privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
  WXPAY_PUBLIC_KEY_ID: 'PUB_KEY_ID_TEST',
  WXPAY_PUBLIC_KEY_BASE64: Buffer.from(pair.publicKey.export({ type: 'spki', format: 'pem' })).toString('base64'),
  WXPAY_NOTIFY_URL: 'https://example.invalid/payment-notify', WXPAY_API_V3_KEY: '0123456789abcdef0123456789abcdef'
};
const order = { id: 'o_test_order', type: 'booking', ownerOpenid: 'customer_A', amountCents: 12345 };
function transaction(extra = {}) {
  return { appid: env.WXPAY_APP_ID, mchid: env.WXPAY_MCH_ID, out_trade_no: payment.outTradeNo(order, env),
    trade_state: 'SUCCESS', amount: { total: 12345, currency: 'CNY' }, payer: { openid: 'customer_A' },
    transaction_id: 'transaction_test', success_time: '2026-11-01T10:00:00+08:00', ...extra };
}
function signed(rawBody, timestamp = Math.floor(now / 1000)) {
  const nonce = 'signed-test-nonce';
  const signature = crypto.sign('RSA-SHA256', Buffer.from(timestamp + '\n' + nonce + '\n' + rawBody + '\n'), pair.privateKey).toString('base64');
  return { headers: { 'Wechatpay-Timestamp': String(timestamp), 'Wechatpay-Nonce': nonce,
    'Wechatpay-Signature': signature, 'Wechatpay-Serial': env.WXPAY_PUBLIC_KEY_ID }, rawBody };
}
function encryptedNotification() {
  const nonce = '0123456789ab', associated = 'transaction';
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(env.WXPAY_API_V3_KEY), nonce);
  cipher.setAAD(Buffer.from(associated));
  const bytes = Buffer.concat([cipher.update(JSON.stringify(transaction())), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({ id: 'notification_test', event_type: 'TRANSACTION.SUCCESS',
    resource: { algorithm: 'AEAD_AES_256_GCM', nonce, associated_data: associated, ciphertext: bytes.toString('base64') } });
}

test('未配置商户时真实支付关闭，不进行网络请求', async () => {
  assert.equal(payment.isConfigured({}), false);
  assert.deepEqual(await payment.getPayment({ order, openid: 'customer_A' }, {}), {
    enabled: false, reason: '尚未配置微信支付商户，当前不会发起收款'
  });
  assert.equal(payment.isConfigured(env), true);
  assert.equal(payment.isConfigured({ ...env, WXPAY_API_V3_KEY: 'bad' }), false);
  assert.equal(payment.isConfigured({ ...env, WXPAY_NOTIFY_URL: 'http://example.invalid' }), false);
});
test('支付金额由服务端订单读取，拒绝待定、零、负数及小数价格', () => {
  for (const amountCents of [null, undefined, 0, -1, 1.2, Infinity]) {
    assert.throws(() => payment.amountFor({ ...order, amountCents }), { code: 'PRICE_NOT_SET' });
  }
  assert.equal(payment.amountFor({ type: 'laser', quoteCents: 500, amountCents: 1 }), 500);
});
test('商户订单号稳定、长度符合限制，跨AppID隔离', () => {
  const id = payment.outTradeNo(order, env);
  assert.match(id, /^W[a-f0-9]{30}$/);
  assert.equal(id, payment.outTradeNo(order, env));
  assert.notEqual(id, payment.outTradeNo(order, { ...env, WXPAY_APP_ID: 'another_app' }));
});
test('有效付款需同时核对主体、商户订单号、币种、金额和付款人', () => {
  assert.equal(payment.validateTransaction(transaction(), order, env).paidCents, 12345);
  for (const extra of [
    { appid: 'other_app' }, { mchid: 'other_mch' }, { out_trade_no: 'other_order' },
    { amount: { total: 1, currency: 'CNY' } }, { amount: { total: 12345, currency: 'USD' } },
    { payer: { openid: 'customer_B' } }, { transaction_id: '' }
  ]) assert.throws(() => payment.validateTransaction(transaction(extra), order, env));
});
test('未付款查询不依赖未生成的付款人，但仍核对商户和订单', () => {
  assert.equal(payment.validateTransaction(transaction({ trade_state: 'NOTPAY', payer: undefined }), order, env).paid, false);
  assert.throws(() => payment.validateTransaction(transaction({ trade_state: 'NOTPAY', mchid: 'other' }), order, env));
});
test('RSA签名保护原始通知报文，拒绝篡改、未知公钥和过期签名', () => {
  const notification = signed('{"test":true}');
  assert.equal(payment.verifySignedMessage(notification, env, now), true);
  assert.throws(() => payment.verifySignedMessage({ ...notification, rawBody: '{"test":false}' }, env, now), { code: 'PAY_SIGNATURE_INVALID' });
  assert.throws(() => payment.verifySignedMessage(notification, { ...env, WXPAY_PUBLIC_KEY_ID: 'unknown' }, now), { code: 'PAY_SIGNATURE_INVALID' });
  assert.throws(() => payment.verifySignedMessage(signed('{}', now / 1000 - 301), env, now), { code: 'PAY_SIGNATURE_INVALID' });
});
test('有效回调验签后解密；错误AES密钥或篡改密文不可受理', () => {
  const rawBody = encryptedNotification();
  assert.deepEqual(payment.verifyNotification(signed(rawBody), env, now), transaction());
  assert.throws(() => payment.verifyNotification(signed(rawBody), { ...env, WXPAY_API_V3_KEY: 'ffffffffffffffffffffffffffffffff' }, now));
  const data = JSON.parse(rawBody);
  data.resource.ciphertext = Buffer.alloc(32).toString('base64');
  assert.throws(() => payment.verifyNotification(signed(JSON.stringify(data)), env, now));
});
test('无权付款或占位过期时在联网前拒绝', async () => {
  await assert.rejects(payment.getPayment({ order, openid: 'customer_B', now }, env), { code: 'FORBIDDEN' });
  await assert.rejects(payment.getPayment({ order: { ...order, reservation: { expiresAt: now - 1000 } }, openid: 'customer_A', now }, env), { code: 'ORDER_EXPIRED' });
});
