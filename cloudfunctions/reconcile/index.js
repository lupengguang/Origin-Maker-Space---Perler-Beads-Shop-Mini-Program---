'use strict';
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

// 仅配置云端 Timer 触发器，不开通 HTTP 路由；密钥只在两个云函数环境中保存。
exports.main = async event => {
  const context = cloud.getWXContext();
  if (context.OPENID || event?.Type !== 'Timer') {
    throw new Error('仅接受云端定时触发');
  }
  const token = process.env.RECONCILE_TOKEN || '';
  if (Buffer.byteLength(token) < 32) throw new Error('请先配置足够长度的 RECONCILE_TOKEN');
  const response = await cloud.callFunction({ name: 'shop', data: {
    action: 'reconcilePayments', payload: { token }
  } });
  if (!response.result || response.result.ok !== true) throw new Error('支付对账执行未成功，请检查 shop 云函数日志');
  // 仅返回计数，不将订单、手机号或密钥写入定时任务输出。
  return response.result.data;
};
