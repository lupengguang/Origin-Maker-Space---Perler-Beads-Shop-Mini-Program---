'use strict';

const cloud = require('wx-server-sdk');
const crypto = require('node:crypto');
const { cloudAdapter } = require('./adapters');
const { createShopService } = require('./service');
const payment = require('./payment');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database({ throwOnNotFound: false });
const service = createShopService({
  adapter: cloudAdapter(db), payment,
  adminOpenids: (process.env.ADMIN_OPENIDS || '').split(',').map(value => value.trim()).filter(Boolean),
  paymentIdentity: { appid: process.env.WXPAY_APP_ID, mchid: process.env.WXPAY_MCH_ID }
});

exports.main = async event => {
  // HTTP access functions must preserve the original raw body for signature verification.
  // No action/payload endpoint accepts payment settlement, even from an administrator.
  if (typeof event?.httpMethod === 'string') {
    if (event.httpMethod !== 'POST') return { statusCode: 405, headers: { Allow: 'POST' }, body: '' };
    try {
      if (payment.enabled !== true || typeof payment.verifyNotification !== 'function') throw new Error('Payment unavailable');
      if (typeof event.body !== 'string') throw new Error('Raw HTTP body required');
      const rawBody = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
      const transaction = await payment.verifyNotification({ headers: event.headers || {}, rawBody });
      await service.applyPaymentNotification(transaction);
      return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'SUCCESS', message: '成功' }) };
    } catch (_) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'FAIL', message: '通知校验或处理未通过' }) };
    }
  }
  // Identity is derived exclusively from WeChat's trusted invocation context.
  const { OPENID } = cloud.getWXContext();
  if (event?.action === 'reconcilePayments') {
    const expected = Buffer.from(process.env.RECONCILE_TOKEN || '', 'utf8');
    const supplied = Buffer.from(typeof event.payload?.token === 'string' ? event.payload.token : '', 'utf8');
    if (OPENID || expected.length < 32 || supplied.length !== expected.length || !crypto.timingSafeEqual(expected, supplied)) {
      return { ok: false, error: { code: 'FORBIDDEN', message: '该操作仅限已配置的服务端对账任务' } };
    }
    try { return { ok: true, data: await service.reconcilePayments() }; }
    catch (_) { return { ok: false, error: { code: 'RECONCILE_FAILED', message: '对账任务失败，请查看服务端日志' } }; }
  }
  return service.dispatch(event, { openid: OPENID });
};
