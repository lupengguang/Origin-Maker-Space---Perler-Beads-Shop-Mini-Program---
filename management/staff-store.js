'use strict';
const crypto = require('node:crypto');
const D = require('../cloudfunctions/shop/domain');
const SHIFT_COLLECTION = 'shop_management_shifts';
const STAFF_COLLECTION = 'shop_management_staff';
const STAFF_ACTIONS = new Set(['staffWeek', 'staffSaveWeek', 'staffAdd', 'staffRemove']);
const SHIFTS = [
  { id: 'morning', name: '早班', short: '早', time: '10:00–16:00' },
  { id: 'evening', name: '晚班', short: '晚', time: '16:00–22:00' },
  { id: 'full', name: '全天', short: '全', time: '10:00–22:00' },
  { id: 'rest', name: '休息', short: '休', time: '—' }
];
const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const DAY = 86400000;
const MAX_PEOPLE = 40;
function dateCN(ms) { return new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10); }
function dayStart(date) { return Date.parse(date + 'T00:00:00+08:00'); }
function mondayOf(date) {
  const weekday = new Date(dayStart(date) + 8 * 3600000).getUTCDay();
  return dateCN(dayStart(date) - ((weekday + 6) % 7) * DAY);
}
function weekDays(start) { return WEEKDAY_NAMES.map((_, index) => dateCN(dayStart(start) + index * DAY)); }
function shiftById(id) { return SHIFTS.find(shift => shift.id === id) || null; }
function personKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  // 账号名可以是中文，标识只做前缀与长度校验。
  if (!/^(user|staff):[\p{L}\p{N}_.:@-]{1,80}$/u.test(key)) D.fail('INVALID_INPUT', '人员标识不正确');
  return key;
}
function shiftName(value) {
  const shift = shiftById(typeof value === 'string' ? value.trim() : '');
  if (!shift) D.fail('INVALID_INPUT', '班次只能是早班、晚班、全天或休息');
  return shift.id;
}
function createStaffService(adapter, clock = Date.now, accounts = []) {
  // schedule: false 的账号可以登录后台，但不进入排班名单。
  const fixed = accounts.filter(account => account && account.username && account.schedule !== false).map(account => ({
    key: 'user:' + account.username, name: account.name || account.username, role: account.role === 'owner' ? '店主' : '店员', custom: false
  }));
  async function people() {
    const found = await adapter.get(STAFF_COLLECTION, 'index');
    const extra = Array.isArray(found?.items) ? found.items : [];
    return [...fixed, ...extra.map(item => ({ key: 'staff:' + item.id, name: item.name, role: '兼职', custom: true, note: item.note || '' }))];
  }
  async function readWeek(start) {
    const days = weekDays(start);
    const docs = await Promise.all(days.map(date => adapter.get(SHIFT_COLLECTION, date)));
    const plan = {};
    days.forEach((date, index) => {
      const entries = docs[index]?.entries && typeof docs[index].entries === 'object' ? docs[index].entries : {};
      plan[date] = {};
      for (const [key, value] of Object.entries(entries)) if (shiftById(value?.shift)) plan[date][key] = value.shift;
    });
    return { start, end: days[days.length - 1], days: days.map((date, index) => ({ date, weekday: WEEKDAY_NAMES[index] })),
      shifts: SHIFTS, people: await people(), plan };
  }
  return async (action, input, user) => {
    if (!user || !['owner', 'staff'].includes(user.role)) D.fail('FORBIDDEN', '请使用门店账号登录');
    const p = D.object(input);
    if (action === 'staffWeek') return readWeek(mondayOf(D.dateString(p.start === undefined ? dateCN(clock()) : p.start)));
    if (action === 'staffAdd') {
      const name = D.text(p.name, '姓名', 1, 20);
      const note = D.text(p.note || '', '备注', 0, 40);
      const roster = await people();
      if (roster.some(person => person.name === name)) D.fail('DUPLICATE_STAFF', '已有同名人员，请换个称呼或在备注中区分');
      if (roster.length >= MAX_PEOPLE) D.fail('STAFF_LIMIT', '排班人员已达上限');
      return adapter.transaction(async tx => {
        const index = await tx.get(STAFF_COLLECTION, 'index');
        const items = Array.isArray(index?.items) ? index.items : [];
        const item = { id: crypto.randomBytes(6).toString('hex'), name, note, createdAt: new Date(clock()).toISOString(), createdBy: user.name };
        await tx.set(STAFF_COLLECTION, 'index', { ...(index || {}), items: [...items, item] });
        return { staff: { key: 'staff:' + item.id, name: item.name, role: '兼职', custom: true, note } };
      });
    }
    if (action === 'staffRemove') {
      const id = D.text(p.id, '人员编号', 1, 40);
      return adapter.transaction(async tx => {
        const index = await tx.get(STAFF_COLLECTION, 'index');
        const items = Array.isArray(index?.items) ? index.items : [];
        if (!items.some(item => item.id === id)) D.fail('STAFF_NOT_FOUND', '这位人员已不在排班名单中');
        await tx.set(STAFF_COLLECTION, 'index', { ...(index || {}), items: items.filter(item => item.id !== id) });
        return { removed: id };
      });
    }
    if (action !== 'staffSaveWeek') D.fail('UNKNOWN_ACTION', '不支持的排班操作');
    const start = mondayOf(D.dateString(p.start));
    const days = weekDays(start);
    const submitted = Array.isArray(p.days) ? p.days : null;
    if (!submitted) D.fail('INVALID_INPUT', '请提交整周排班');
    const plan = {};
    for (const item of submitted) {
      const date = D.dateString(D.object(item).date);
      if (!days.includes(date)) D.fail('INVALID_INPUT', '排班日期必须在本周内，请先切换周再提交');
      const entries = {};
      for (const entry of Array.isArray(item.entries) ? item.entries : []) {
        const record = D.object(entry);
        if (record.shift === undefined || record.shift === null || record.shift === '') continue;
        const key = personKey(record.key);
        entries[key] = { shift: shiftName(record.shift), name: D.text(record.name || '', '姓名', 0, 20) };
      }
      if (Object.keys(entries).length > MAX_PEOPLE) D.fail('STAFF_LIMIT', '同一天排班人员过多');
      plan[date] = entries;
    }
    const timestamp = new Date(clock()).toISOString();
    await adapter.transaction(async tx => {
      for (const date of days) {
        const entries = plan[date] || {};
        const doc = await tx.get(SHIFT_COLLECTION, date);
        await tx.set(SHIFT_COLLECTION, date, { date, entries, updatedAt: timestamp, updatedBy: user.name, ...(doc?.createdAt ? { createdAt: doc.createdAt } : { createdAt: timestamp }) });
      }
    });
    return readWeek(start);
  };
}
module.exports = { STAFF_ACTIONS, createStaffService, SHIFTS, SHIFT_COLLECTION, STAFF_COLLECTION, mondayOf, weekDays };
