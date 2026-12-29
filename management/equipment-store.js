'use strict';
const crypto = require('node:crypto');
const D = require('../cloudfunctions/shop/domain');
const COLLECTION = 'shop_equipment_days';
const TASK_COLLECTION = 'shop_equipment_tasks';
const MACHINES = [
  { id: 'h2d', name: '拓竹 H2D', modes: ['3D 打印', '激光加工', '维护'] },
  ...[2, 3, 4].map(n => ({ id: 'printer-' + n, name: '3D 打印机 ' + n, modes: ['3D 打印', '维护'] })),
  { id: 'm1u', name: 'xTool M1 Ultra', modes: ['激光加工', '维护'] }
];
const EQUIPMENT_ACTIONS = ['equipmentDay', 'scheduleEquipment', 'rescheduleEquipment', 'cancelEquipment'];
const DAY = 86400000;
const FIELDS = ['id', 'machineId', 'mode', 'title', 'start', 'end', 'operator', 'orderId'];
function stamp(date, time) {
  D.dateString(date);
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) D.fail('INVALID_INPUT', '请选择有效时间');
  return Date.parse(date + 'T' + time + ':00+08:00');
}
function daysFor(start, end) {
  const first = Date.parse(D.beijingDate(start) + 'T00:00:00+08:00');
  const days = [];
  for (let value = first; value < end; value += DAY) days.push(D.beijingDate(value));
  return days;
}
function key(prefix, value) { return prefix + crypto.createHash('sha256').update(value).digest('hex'); }
function sameTask(a, b) { return FIELDS.every(field => (a[field] || '') === (b[field] || '')); }
function version(task) { return Number.isSafeInteger(task?.version) && task.version > 0 ? task.version : 1; }
function normalize(p, id, date) {
  const machine = MACHINES.find(item => item.id === p.machineId);
  if (!machine || !machine.modes.includes(p.mode)) D.fail('INVALID_INPUT', '设备与工艺不匹配');
  const start = stamp(date, p.startTime), end = stamp(p.endDate, p.endTime);
  if (start >= end || end - start > 7 * DAY) D.fail('INVALID_INPUT', '结束时间须晚于开始时间，单次排期最多七天');
  return { id, machineId: machine.id, mode: p.mode, title: D.text(p.title, '任务名称', 1, 80), start, end,
    operator: D.text(p.operator || '', '操作员', p.mode === '激光加工' ? 1 : 0, 30), orderId: D.text(p.orderId || '', '订单号', 0, 80) };
}
function assertConflicts(candidate, documents) {
  for (const doc of documents) {
    const tasks = (doc?.tasks || []).filter(other => other.id !== candidate.id);
    if (tasks.length >= 200) D.fail('DAY_LIMIT', '当天排期已满');
    for (const other of tasks) {
      if (candidate.start >= other.end || other.start >= candidate.end) continue;
      if (other.machineId === candidate.machineId) D.fail('SCHEDULE_CONFLICT', '这台设备在所选时间已有安排，原排期没有改变');
      if (candidate.mode === '激光加工' && other.mode === candidate.mode && other.operator === candidate.operator) D.fail('SCHEDULE_CONFLICT', '这位操作员已有同时段激光任务，原排期没有改变');
    }
  }
}
function assertVersion(task, expected) {
  D.integer(expected, '任务版本', 1, Number.MAX_SAFE_INTEGER);
  if (version(task) !== expected) D.fail('VERSION_CONFLICT', '任务已被其他人调整，请刷新并重新选择后再操作');
}
function createEquipmentService(adapter, clock = Date.now) {
  return async (action, input, user) => {
    if (!user || !['owner', 'staff'].includes(user.role)) D.fail('FORBIDDEN', '请使用门店账号登录');
    const p = D.object(input), date = D.dateString(p.date);
    if (action === 'equipmentDay') {
      const doc = await adapter.get(COLLECTION, date);
      return { date, machines: MACHINES, tasks: (doc?.tasks || []).map(task => ({ ...task, version: version(task) })).sort((a, b) => a.start - b.start) };
    }
    const id = D.requestId(p.id), taskKey = key('task_', id);
    if (action === 'cancelEquipment') {
      return adapter.transaction(async tx => {
        const record = await tx.get(TASK_COLLECTION, taskKey);
        if (record?.status === 'cancelled') return { removed: false };
        const anchor = record ? null : await tx.get(COLLECTION, date);
        const task = record?.task || anchor?.tasks.find(item => item.id === id);
        if (!task) return { removed: false };
        if (p.expectedVersion !== undefined) assertVersion(task, p.expectedVersion);
        const days = daysFor(task.start, task.end);
        if (!days.includes(date)) D.fail('VERSION_CONFLICT', '任务已移到其他日期，请刷新后再取消');
        const docs = await Promise.all(days.map(day => anchor && day === date ? anchor : tx.get(COLLECTION, day)));
        for (let index = 0; index < days.length; index++) {
          const doc = docs[index];
          if (doc) await tx.set(COLLECTION, days[index], { ...doc, tasks: doc.tasks.filter(item => item.id !== id) });
        }
        await tx.set(TASK_COLLECTION, taskKey, { status: 'cancelled', task: { ...task, version: version(task) }, updatedAt: new Date(clock()).toISOString(), updatedBy: user.name });
        return { removed: true };
      });
    }
    if (!['scheduleEquipment', 'rescheduleEquipment'].includes(action)) D.fail('UNKNOWN_ACTION', '不支持的排期操作');
    const moving = action === 'rescheduleEquipment';
    const candidate = normalize(p, id, moving ? p.startDate : date);
    const targetDays = daysFor(candidate.start, candidate.end);
    const requestId = moving ? D.requestId(p.requestId) : null;
    if (moving) D.integer(p.expectedVersion, '任务版本', 1, Number.MAX_SAFE_INTEGER);
    const fingerprint = D.fingerprint(moving ? { ...candidate, expectedVersion: p.expectedVersion } : candidate);
    const operationKey = moving ? key('op_', id + '\n' + requestId) : null;
    return adapter.transaction(async tx => {
      const record = await tx.get(TASK_COLLECTION, taskKey);
      const previousOperation = moving ? await tx.get(TASK_COLLECTION, operationKey) : null;
      if (previousOperation) {
        if (previousOperation.fingerprint !== fingerprint) D.fail('IDEMPOTENCY_CONFLICT', '同一改期请求不能用于不同内容');
        return { task: record?.task || previousOperation.task, replayed: true, cancelled: record?.status === 'cancelled' };
      }
      if (record?.status === 'cancelled') D.fail('TASK_CANCELLED', '任务已取消；新增任务请使用新的编号');
      if (!moving && record) {
        if (record.createFingerprint !== fingerprint) D.fail('IDEMPOTENCY_CONFLICT', '该任务编号已用于其他排期，请重新提交');
        return { task: record.task, replayed: true };
      }
      const anchor = moving && !record ? await tx.get(COLLECTION, date) : null;
      const oldTask = moving ? record?.task || anchor?.tasks.find(item => item.id === id) : null;
      if (moving && !oldTask) D.fail('TASK_NOT_FOUND', '原排期不存在，请刷新后重新选择');
      if (moving) assertVersion(oldTask, p.expectedVersion);
      const oldDays = oldTask ? daysFor(oldTask.start, oldTask.end) : [];
      const allDays = [...new Set([...oldDays, ...targetDays])].sort();
      const docs = await Promise.all(allDays.map(day => anchor && day === date ? anchor : tx.get(COLLECTION, day)));
      const byDay = new Map(allDays.map((day, index) => [day, docs[index]]));
      if (!moving) {
        // Old deployments had only day documents: register a matching legacy task on its first retry.
        const legacy = docs.flatMap(doc => doc?.tasks || []).find(task => task.id === id);
        if (legacy) {
          if (!sameTask(legacy, candidate)) D.fail('IDEMPOTENCY_CONFLICT', '该编号已用于其他任务');
          const saved = { ...legacy, version: version(legacy) };
          await tx.set(TASK_COLLECTION, taskKey, { status: 'active', task: saved, createFingerprint: fingerprint });
          return { task: saved, replayed: true };
        }
      } else {
        for (const day of oldDays) {
          const copies = (byDay.get(day)?.tasks || []).filter(task => task.id === id);
          if (copies.length !== 1 || !sameTask(copies[0], oldTask) || version(copies[0]) !== version(oldTask)) D.fail('VERSION_CONFLICT', '旧排期记录已变化，请刷新后核对');
        }
        for (const doc of docs) {
          for (const copy of doc?.tasks || []) if (copy.id === id && (!sameTask(copy, oldTask) || version(copy) !== version(oldTask))) D.fail('IDEMPOTENCY_CONFLICT', '发现相同编号的不同旧任务，请人工核对');
        }
      }
      if (candidate.end <= clock()) D.fail('INVALID_INPUT', '结束时间已过，请选新的区间');
      if (candidate.orderId && !await tx.get('shop_orders', candidate.orderId)) D.fail('ORDER_NOT_FOUND', '关联订单不存在，请核对订单号');
      assertConflicts(candidate, targetDays.map(day => byDay.get(day)));
      const time = new Date(clock()).toISOString();
      const saved = { ...(oldTask || {}), ...candidate, version: oldTask ? version(oldTask) + 1 : 1,
        createdBy: oldTask?.createdBy || user.name, createdAt: oldTask?.createdAt || time, updatedBy: user.name, updatedAt: time };
      // Old/new day copies and the canonical task/request index commit together, after every check/read.
      for (const day of allDays) {
        const doc = byDay.get(day), remaining = (doc?.tasks || []).filter(task => task.id !== id);
        await tx.set(COLLECTION, day, { ...(doc || {}), tasks: targetDays.includes(day) ? [...remaining, saved] : remaining });
      }
      await tx.set(TASK_COLLECTION, taskKey, { status: 'active', task: saved, createFingerprint: record?.createFingerprint || (!moving ? fingerprint : null) });
      if (moving) await tx.set(TASK_COLLECTION, operationKey, { requestId, taskId: id, fingerprint, task: saved, createdAt: time });
      return { task: saved };
    });
  };
}
module.exports = { EQUIPMENT_ACTIONS, createEquipmentService, daysFor, stamp, MACHINES, COLLECTION, TASK_COLLECTION };
