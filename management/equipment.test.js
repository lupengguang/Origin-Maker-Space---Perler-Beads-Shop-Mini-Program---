'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEquipmentService, COLLECTION, TASK_COLLECTION, daysFor, stamp } = require('./equipment-store');
const { clipTask, WINDOWS } = require('./equipment');
const { memoryAdapter } = require('../cloudfunctions/shop/adapters');
const user={role:'staff',name:'店员甲'};
const date='2031-05-01', tomorrow='2031-05-02';
function fixture() {
  const adapter = memoryAdapter();
  const run = createEquipmentService(adapter, () => Date.parse(date+'T08:00:00+08:00'));
  const call = (action,payload) => run(action,payload,user);
  const plan = overrides => call('scheduleEquipment',{date,endDate:date,startTime:'12:00',endTime:'14:00',mode:'3D 打印',machineId:'h2d',operator:'小原',id:'task-one',title:'样件',...overrides});
  return {call,plan,run,adapter};
}
test('H2D 两种模式不能重叠，紧接前一任务可以排期，同一操作员不能同时监管两台激光机',async()=>{
  const {plan}=fixture();
  await plan(); await plan();
  await assert.rejects(plan({id:'task-two',mode:'激光加工'}),{code:'SCHEDULE_CONFLICT'});
  await plan({id:'task-two',mode:'激光加工',startTime:'14:00',endTime:'15:00'});
  await assert.rejects(plan({id:'task-three',machineId:'m1u',mode:'激光加工',startTime:'14:30',endTime:'15:00'}),{code:'SCHEDULE_CONFLICT'});
});

function move(overrides = {}) {
  return { date, id: 'task-one', expectedVersion: 1, requestId: 'move-task-0001', startDate: tomorrow, endDate: tomorrow,
    startTime: '12:00', endTime: '14:00', mode: '3D 打印', machineId: 'h2d', operator: '小原', title: '样件', orderId: '', ...overrides };
}
test('改期跨到完全不同日期，旧日清空、新日各一份；重放请求不再次移动或增加版本', async () => {
  const { call, plan } = fixture();
  const original = (await plan({ endDate: tomorrow, endTime: '10:00' })).task;
  assert.equal(original.version, 1);
  const target = '2031-05-04', targetEnd = '2031-05-05';
  const payload = move({ startDate: target, endDate: targetEnd, startTime: '18:00', endTime: '09:00' });
  const changed = await call('rescheduleEquipment', payload);
  assert.equal(changed.task.version, 2); assert.equal(changed.task.id, original.id); assert.equal(changed.task.createdAt, original.createdAt);
  assert.equal((await call('rescheduleEquipment', payload)).task.version, 2);
  for (const old of [date, tomorrow]) assert.equal((await call('equipmentDay', { date: old })).tasks.length, 0);
  for (const next of [target, targetEnd]) assert.equal((await call('equipmentDay', { date: next })).tasks.length, 1);
});

test('目标物理设备冲突或激光人员冲突时，所有旧日、新日和索引均原样回滚', async () => {
  const { call, plan, adapter } = fixture();
  await plan({ endDate: tomorrow, endTime: '10:00' });
  await plan({ id: 'blocking-task', date: '2031-05-03', endDate: '2031-05-03', startTime: '12:00', endTime: '15:00', mode: '激光加工' });
  const before = adapter.snapshot();
  await assert.rejects(call('rescheduleEquipment', move({ startDate: '2031-05-03', endDate: '2031-05-03' })), { code: 'SCHEDULE_CONFLICT' });
  assert.deepEqual(adapter.snapshot(), before);
  await assert.rejects(call('rescheduleEquipment', move({ startDate: '2031-05-03', endDate: '2031-05-03', machineId: 'm1u', mode: '激光加工' })), { code: 'SCHEDULE_CONFLICT' });
  assert.deepEqual(adapter.snapshot(), before);
  assert.equal((await call('rescheduleEquipment', move({ startDate: '2031-05-03', endDate: '2031-05-03', machineId: 'm1u', mode: '激光加工', operator: '另一位操作员' }))).task.version, 2);
});

test('两个旧版本同时改期只成功一个；同请求不同内容被拒绝，旧请求仍可幂等重试', async () => {
  const { call, plan } = fixture(); await plan();
  const results = await Promise.allSettled([
    call('rescheduleEquipment', move()),
    call('rescheduleEquipment', move({ requestId: 'other-move-0001', startDate: '2031-05-03', endDate: '2031-05-03' }))
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'VERSION_CONFLICT');
  await assert.rejects(call('rescheduleEquipment', move({ title: '改了请求内容' })), { code: 'IDEMPOTENCY_CONFLICT' });
  await call('rescheduleEquipment', move({ date: tomorrow, expectedVersion: 2, requestId: 'second-move-0001', startDate: '2031-05-04', endDate: '2031-05-04' }));
  const replay = await call('rescheduleEquipment', move());
  assert.equal(replay.replayed, true); assert.equal(replay.task.version, 3); assert.equal(replay.task.start, stamp('2031-05-04', '12:00'));
});

test('改期与自己的旧区间重叠合法；从跨日中间一天改期会清理整个旧区间', async () => {
  const { call, plan } = fixture();
  await plan({ endDate: '2031-05-03', endTime: '10:00' });
  const changed = await call('rescheduleEquipment', move({ date: tomorrow, startDate: tomorrow, endDate: '2031-05-03', startTime: '08:00', endTime: '09:00' }));
  assert.equal(changed.task.version, 2);
  assert.equal((await call('equipmentDay', { date })).tasks.length, 0);
  await call('cancelEquipment', { date: '2031-05-03', id: 'task-one', expectedVersion: 2 });
  for (const next of [tomorrow, '2031-05-03']) assert.equal((await call('equipmentDay', { date: next })).tasks.length, 0);
  const replay = await call('rescheduleEquipment', move({ date: tomorrow, startDate: tomorrow, endDate: '2031-05-03', startTime: '08:00', endTime: '09:00' }));
  assert.equal(replay.cancelled, true);
});

test('新任务ID跨日期唯一，取消后旧提交不会意外重建；取消也校验已知版本', async () => {
  const { call, plan } = fixture(); await plan();
  await assert.rejects(plan({ date: tomorrow, endDate: tomorrow }), { code: 'IDEMPOTENCY_CONFLICT' });
  await call('rescheduleEquipment', move());
  await assert.rejects(call('cancelEquipment', { date: tomorrow, id: 'task-one', expectedVersion: 1 }), { code: 'VERSION_CONFLICT' });
  await call('cancelEquipment', { date: tomorrow, id: 'task-one', expectedVersion: 2 });
  await assert.rejects(plan(), { code: 'TASK_CANCELLED' });
});

test('旧任务没有版本和全局索引仍可读取及改期，原创建信息保留', async () => {
  const { call, adapter } = fixture();
  const legacy = { id: 'legacy-task', machineId: 'h2d', mode: '3D 打印', title: '旧任务', operator: '小原', orderId: '',
    start: stamp(date, '12:00'), end: stamp(tomorrow, '00:00'), createdAt: '2030-01-01T00:00:00Z', createdBy: '老店员' };
  await adapter.set(COLLECTION, date, { tasks: [legacy] });
  assert.equal((await call('equipmentDay', { date })).tasks[0].version, 1);
  const result = await call('rescheduleEquipment', move({ id: legacy.id, title: legacy.title }));
  assert.equal(result.task.version, 2); assert.equal(result.task.createdBy, '老店员'); assert.equal(result.task.createdAt, legacy.createdAt);
  assert.ok(Object.keys(adapter.snapshot()[TASK_COLLECTION]).length >= 2);
});

test('恰在午夜结束不占次日；非法期限与缺版本被拒绝', async () => {
  const { call, plan } = fixture();
  await plan({ endDate: tomorrow, endTime: '00:00' });
  assert.deepEqual(daysFor(stamp(date, '12:00'), stamp(tomorrow, '00:00')), [date]);
  assert.equal((await call('equipmentDay', { date: tomorrow })).tasks.length, 0);
  await assert.rejects(call('rescheduleEquipment', move({ expectedVersion: undefined })), { code: 'INVALID_INPUT' });
  await assert.rejects(call('rescheduleEquipment', move({ startDate: tomorrow, endDate: '2031-05-10' })), { code: 'INVALID_INPUT' });
});

test('第二次写入故障时日副本、全局版本和请求记录全部回滚', async () => {
  const f = fixture(); await f.plan({ endDate: tomorrow, endTime: '10:00' });
  const before = f.adapter.snapshot(); let count = 0;
  const failing = { ...f.adapter, transaction: fn => f.adapter.transaction(tx => fn({ ...tx, async set(collection, id, value) {
    if (++count === 2) throw new Error('injected write failure'); return tx.set(collection, id, value);
  } })) };
  const run = createEquipmentService(failing, () => stamp(date, '08:00'));
  await assert.rejects(run('rescheduleEquipment', move({ startDate: '2031-05-04', endDate: '2031-05-05' }), user), /injected write failure/);
  assert.deepEqual(f.adapter.snapshot(), before);
});

test('时间轴按实际比例裁切跨日任务，视窗之外不虚构任务宽度', () => {
  const task = { start: stamp(date, '22:00'), end: stamp(tomorrow, '04:00') };
  const first = clipTask(task, date, 0, 24), second = clipTask(task, tomorrow, 0, 24);
  assert.equal(first.left, 22 / 24 * 100); assert.equal(first.width, 2 / 24 * 100); assert.equal(first.intoNextDay, true);
  assert.equal(second.left, 0); assert.equal(second.width, 4 / 24 * 100); assert.equal(second.fromPreviousDay, true);
  assert.equal(clipTask(task, tomorrow, 10, 22), null);
  assert.equal(clipTask({ start: stamp(date, '12:00'), end: stamp(date, '12:00') }, date), null);
  assert.ok(WINDOWS.some(scope => scope.from === 0 && scope.to === 24));
});

test('设备动效可跟随系统或站内开关关闭，任务与空轨都有键盘等价入口', () => {
  const fs = require('node:fs'), path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, 'equipment.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, 'equipment.js'), 'utf8');
  assert.match(css, /prefers-reduced-motion:reduce/); assert.match(css, /html\[data-motion=off\]/);
  assert.match(js, /motionAllowed\(\)/); assert.match(js, /为此设备新增/); assert.match(js, /new FormData\(form\)/);
});

test('时间轴保存后读回失败不会重选旧版本；切换日期失败清空旧图并禁止写入，刷新可恢复', async t => {
  // Minimal DOM/event adapter, with real mount() and asynchronous API failures (no browser dependency).
  class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.value = ''; this.listeners = {}; this.style = { setProperty() {} }; this.className = ''; }
    get classList() { const self = this; return {
      contains: value => self.className.split(' ').includes(value),
      add: value => { if (!self.className.split(' ').includes(value)) self.className += ' ' + value; },
      remove: value => { self.className = self.className.split(' ').filter(item => item !== value).join(' '); },
      toggle(value, on) { if (on) this.add(value); else this.remove(value); }
    }; }
    append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } if (this.tagName === 'select' && !this.value) this.value = this.children[0]?.value || ''; }
    replaceChildren(...items) { this.children = []; if (this.tagName === 'select') this.value = ''; this.append(...items); }
    all() { return this.children.flatMap(item => [item, ...item.all()]); }
    querySelectorAll(selector) { return this.all().filter(item => selector[0] === '.' ? item.classList.contains(selector.slice(1)) : item.tagName === selector); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    contains(item) { return this === item || this.all().includes(item); }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(name, listener) { (this.listeners[name] ||= []).push(listener); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this); }
    focus() {} scrollIntoView() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 60 }; }
  }
  const originals = Object.fromEntries(['document', 'Option', 'FormData'].map(name => [name, globalThis[name]]));
  t.after(() => { for (const [name, value] of Object.entries(originals)) { if (value === undefined) delete globalThis[name]; else globalThis[name] = value; } });
  globalThis.document = { createElement: tag => new Element(tag), documentElement: { dataset: { motion: 'off' } } };
  globalThis.Option = function (name, value) { const item = new Element('option'); item.textContent = name; item.value = value; return item; };
  globalThis.FormData = class { constructor(form) { this.items = form.all().filter(item => item.name).map(item => [item.name, item.value]); } [Symbol.iterator]() { return this.items[Symbol.iterator](); } };
  let task, failNext = false, writes = 0;
  const call = async (action, payload) => {
    if (action === 'equipmentDay') {
      if (failNext) { failNext = false; throw new Error('模拟读回网络失败'); }
      task ||= { id: 'ui-network-task', machineId: 'h2d', mode: '3D 打印', title: '故障回归任务', operator: '甲', orderId: '',
        start: stamp(payload.date, '10:10'), end: stamp(payload.date, '12:10'), version: 1 };
      return { date: payload.date, machines: [{ id: 'h2d', name: 'H2D', modes: ['3D 打印', '激光加工'] }], tasks: [task] };
    }
    assert.equal(action, 'rescheduleEquipment'); writes++;
    task = { ...task, start: stamp(payload.startDate, payload.startTime), end: stamp(payload.endDate, payload.endTime), version: 2 };
    failNext = true; return { task };
  };
  const root = new Element('div');
  await require('./equipment').mount(root, { call, user, mode: 'demo' });
  root.querySelector('.eq-task').onclick({ stopPropagation() {} });
  const form = root.querySelector('.eq-form');
  // Legacy schedules may use any minute; selecting one must preserve its exact values
  // and allow submission without the browser rejecting a 15-minute step mismatch.
  for (const [name, expected] of [['startTime', '10:10'], ['endTime', '12:10']]) {
    const input = form.all().find(item => item.name === name);
    assert.equal(input.value, expected); assert.equal(input.step, '60');
    const [hour, minute] = input.value.split(':').map(Number);
    assert.equal((hour * 3600 + minute * 60) % Number(input.step), 0);
  }
  form.all().find(item => item.name === 'startTime').value = '11:00';
  form.all().find(item => item.name === 'endTime').value = '13:00';
  await form.onsubmit({ preventDefault() {} });
  assert.equal(writes, 1); assert.match(form.querySelector('.eq-status').textContent, /已保存，但时间轴读取失败/);
  assert.equal(root.querySelectorAll('.eq-task').length, 0); assert.equal(root.querySelector('.eq-save').disabled, true);
  await form.onsubmit({ preventDefault() {} }); assert.equal(writes, 1);
  await root.querySelector('.eq-heading').children.find(item => item.textContent === '刷新排期').onclick();
  assert.match(root.querySelector('.eq-detail-meta').textContent, /版本 2/); assert.equal(root.querySelector('.eq-save').disabled, false);
  failNext = true;
  await root.querySelector('.eq-heading').children.find(item => item.textContent === '后一天').onclick();
  assert.equal(root.querySelectorAll('.eq-task').length, 0); assert.equal(root.querySelector('.eq-fields').disabled, true);
  assert.equal(root.querySelector('.eq-detail').hidden, true);
});
test('跨天打印在两天都可见，次日不被重复排期，从次日取消会清理整个区间',async()=>{
  const {call,plan}=fixture();
  await plan({endDate:tomorrow,endTime:'10:00'});
  assert.equal((await call('equipmentDay',{date:tomorrow})).tasks.length,1);
  await assert.rejects(plan({date:tomorrow,endDate:tomorrow,startTime:'08:00',endTime:'10:00',id:'another-task'}),{code:'SCHEDULE_CONFLICT'});
  await call('cancelEquipment',{date:tomorrow,id:'task-one'});
  for (const d of [date,tomorrow]) assert.equal((await call('equipmentDay',{date:d})).tasks.length,0);
});
test('并发调度不重复占机，只有门店账号可查看，关联订单必须存在',async()=>{
  const {run,plan}=fixture();
  await assert.rejects(run('equipmentDay',{date},{role:'visitor'}),{code:'FORBIDDEN'});
  await assert.rejects(plan({orderId:'unknown'}),{code:'ORDER_NOT_FOUND'});
  const results=await Promise.allSettled([plan(),plan({id:'task-two'})]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
});
