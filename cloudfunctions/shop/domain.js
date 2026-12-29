'use strict';

const crypto = require('node:crypto');
const sampleConfig = require('./config.example.json');

class DomainError extends Error {
  constructor(code, message) { super(message); this.name = 'DomainError'; this.code = code; }
}
function fail(code, message) { throw new DomainError(code, message); }
function object(value, label = '参数') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_INPUT', `${label}格式不正确`);
  return value;
}
function text(value, label, min = 1, max = 100) {
  if (typeof value !== 'string') fail('INVALID_INPUT', `请填写${label}`);
  const result = value.trim();
  if (result.length < min || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) fail('INVALID_INPUT', `${label}长度或格式不正确`);
  return result;
}
function multilineText(value, label, min = 1, max = 3000) {
  if (typeof value !== 'string') fail('INVALID_INPUT', `请填写${label}`);
  const result = value.trim().replace(/\r\n?/g, '\n');
  if (result.length < min || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) fail('INVALID_INPUT', `${label}长度或格式不正确`);
  return result;
}
function integer(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail('INVALID_INPUT', `${label}不正确`);
  return value;
}
function contact(value) {
  object(value, '联系方式');
  const name = text(value.name, '联系人', 1, 40);
  const phone = text(value.phone, '手机号', 11, 14).replace(/^\+86/, '');
  if (!/^1[3-9]\d{9}$/.test(phone)) fail('INVALID_INPUT', '请填写有效的中国大陆手机号');
  return { name, phone };
}
function accepted(value) { if (value !== true) fail('TERMS_REQUIRED', '请先阅读并同意预约与隐私条款'); }
function requestId(value) {
  const id = text(value, '请求标识', 8, 80);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) fail('INVALID_INPUT', '请求标识格式不正确');
  return id;
}
function dateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('INVALID_INPUT', '日期格式应为 YYYY-MM-DD');
  const parsed = new Date(`${value}T00:00:00+08:00`);
  if (!Number.isFinite(+parsed) || beijingDate(parsed) !== value) fail('INVALID_INPUT', '日期不存在');
  return value;
}
function beijingDate(value) { return new Date(+new Date(value) + 8 * 3600000).toISOString().slice(0, 10); }
function slotTime(date, time) { return +new Date(`${date}T${time}:00+08:00`); }
function minuteOfDay(time) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('CONFIG_INVALID', '后台场次时间格式有误');
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function configFromDocument(document) {
  const config = document ? clone(document) : clone(sampleConfig);
  integer(config.capacity, '后台总座位数', 1, 100);
  integer(config.holdMinutes, '后台占位分钟', 1, 60);
  integer(config.minLeadMinutes, '后台提前预约分钟', 0, 10080);
  integer(config.bookingAheadDays, '后台可预约天数', 1, 365);
  if (!Array.isArray(config.slots) || config.slots.length < 1 || config.slots.length > 12) fail('CONFIG_INVALID', '后台场次尚未正确配置');
  const slots = [...config.slots].sort((a, b) => minuteOfDay(a.start) - minuteOfDay(b.start));
  const ids = new Set();
  let previousEnd = -1;
  for (const slot of slots) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(slot.id) || ids.has(slot.id)) fail('CONFIG_INVALID', '后台场次标识重复或不正确');
    const start = minuteOfDay(slot.start), end = minuteOfDay(slot.end);
    if (end - start !== 120 || start < previousEnd) fail('CONFIG_INVALID', '体验场次必须为互不重叠的固定两小时场次');
    ids.add(slot.id); previousEnd = end;
  }
  if (!Array.isArray(config.services) || !config.services.length || config.services.length > 30) fail('CONFIG_INVALID', '后台体验项目尚未配置');
  const serviceIds = new Set();
  for (const service of config.services) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(service.id) || serviceIds.has(service.id)) fail('CONFIG_INVALID', '后台体验项目标识有误');
    serviceIds.add(service.id);
    integer(service.capacity, '后台项目人数上限', 1, config.capacity);
    if (service.durationMinutes !== 120) fail('CONFIG_INVALID', '后台体验项目时长须为两小时');
    if (service.priceCents !== null && service.priceCents !== undefined) integer(service.priceCents, '后台真实单人价格', 1, 10000000);
  }
  if (!Array.isArray(config.openWeekdays) || config.openWeekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) fail('CONFIG_INVALID', '后台营业日有误');
  if (!Array.isArray(config.closedDates)) fail('CONFIG_INVALID', '后台闭店日有误');
  config.closedDates.forEach(dateString);
  object(config.store, '门店配置');
  config.slots = slots;
  return config;
}
function serviceById(config, id) {
  text(id, '体验项目', 1, 40);
  const service = config.services.find(item => item.id === id && item.enabled !== false);
  if (!service) fail('SERVICE_UNAVAILABLE', '该体验项目当前不可预约');
  return service;
}
function slotById(config, id) {
  text(id, '场次', 1, 40);
  const slot = config.slots.find(item => item.id === id);
  if (!slot) fail('SLOT_UNAVAILABLE', '该场次不存在');
  return slot;
}
function bookingDayReason(config, date, now) {
  dateString(date);
  const days = Math.round((slotTime(date, '00:00') - slotTime(beijingDate(now), '00:00')) / 86400000);
  if (days < 0 || days > config.bookingAheadDays) return '日期不在可预约范围内';
  if (config.closedDates.includes(date)) return '当天休息';
  const weekday = new Date(`${date}T12:00:00+08:00`).getUTCDay();
  if (!config.openWeekdays.includes(weekday)) return '当天不营业';
  return '';
}
function slotReason(config, date, slot, now) {
  if (!config.bookingEnabled) return config.store.isDemo ? '测试场次，实际营业尚未开放预约' : '暂未开放预约';
  const dayReason = bookingDayReason(config, date, now);
  if (dayReason) return dayReason;
  if (slot.enabled === false) return '该场次暂未开放';
  if (slotTime(date, slot.start) < +now + config.minLeadMinutes * 60000) return '已超过该场次预约截止时间';
  return '';
}
function inventoryId(date, slotId) { return `${date}_${slotId}`; }
function cleanInventory(existing, date, slotId, capacity, now) {
  const result = existing ? clone(existing) : { date, slotId, reservations: {} };
  if (result.date !== date || result.slotId !== slotId) fail('INVENTORY_INVALID', '场次库存标识不一致，请联系店员');
  result.reservations = result.reservations || {};
  for (const [id, entry] of Object.entries(result.reservations)) {
    if (entry.kind === 'hold' && (!entry.expiresAt || +new Date(entry.expiresAt) <= +now)) delete result.reservations[id];
  }
  result.capacity = capacity;
  result.updatedAt = now.toISOString();
  return result;
}
function usedCapacity(inventory) {
  return Object.values(inventory.reservations).reduce((total, entry) => total + integer(entry.people, '库存人数', 1, 100), 0);
}
function ensureSpace(inventory, people) {
  if (usedCapacity(inventory) + people > inventory.capacity) fail('SLOT_FULL', '该场次余位不足，请重新选择');
}
function orderIdentity(openid, action, id) { return `o_${crypto.createHash('sha256').update(`${openid}\n${action}\n${id}`).digest('hex').slice(0, 40)}`; }
function fingerprint(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function publicOrder(order, now) {
  const result = clone(order);
  delete result._id; delete result.ownerOpenid; delete result.fingerprint; delete result.reservation;
  delete result.paymentAttemptedAt; delete result.paymentTransactionId; delete result.paymentOutTradeNo;
  if (result.manualRefund) delete result.manualRefund.recordedBy;
  if (isExpiredHold(order, now)) result.status = 'expired';
  return result;
}
function isExpiredHold(order, now) {
  return order.type === 'booking' && ['submitted', 'pending_payment'].includes(order.status) &&
    order.reservation?.kind === 'hold' && +new Date(order.reservation.expiresAt) <= +now && !(order.paidCents > 0);
}
function paymentAmount(order) { return order.type === 'booking' ? order.amountCents : order.quoteCents; }
function publicBootstrap(config) {
  const fields = ['id', 'name', 'subtitle', 'durationMinutes', 'priceCents', 'priceLabel', 'description', 'capacity', 'tag', 'color'];
  return {
    store: clone(config.store),
    services: config.services.filter(item => item.enabled !== false).map(service => Object.fromEntries(fields.map(key => [key, service[key] ?? null])))
  };
}

module.exports = { DomainError, fail, object, text, multilineText, integer, contact, accepted, requestId, dateString, beijingDate, slotTime, clone,
  configFromDocument, serviceById, slotById, bookingDayReason, slotReason, inventoryId, cleanInventory, usedCapacity, ensureSpace,
  orderIdentity, fingerprint, publicOrder, isExpiredHold, paymentAmount, publicBootstrap };
