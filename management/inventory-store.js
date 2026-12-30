'use strict';
const crypto = require('node:crypto');
const D = require('../cloudfunctions/shop/domain');
const MATERIAL_COLLECTION = 'shop_management_materials';
const LOG_COLLECTION = 'shop_management_material_logs';
const INVENTORY_ACTIONS = new Set(['materialList', 'materialSave', 'materialMove']);
const CATEGORIES = ['拼豆', '耗材', '板材', '五金件', '工具', '其他'];
const UNITS = ['克', '包', '张', '个', '套', '米', '瓶', '卷'];
const MAX_ITEMS = 300, MAX_LOGS = 200, MAX_QUANTITY = 1000000;
function items(document) { return Array.isArray(document?.items) ? document.items : []; }
function material(id, input) {
  const name = D.text(input.name, '物料名称', 1, 30);
  const category = D.text(input.category, '分类', 1, 10);
  const unit = D.text(input.unit, '单位', 1, 6);
  const safeStock = D.integer(input.safeStock === undefined ? 0 : input.safeStock, '安全库存', 0, MAX_QUANTITY);
  return { id, name, category, unit, safeStock };
}
function logEntry(kind, record, change, note, user, clock) {
  return { id: 'log-' + crypto.randomBytes(8).toString('hex'), materialId: record.id, materialName: record.name, kind,
    quantity: change.quantity, before: change.before, after: change.after, note: note || '',
    actor: user.name, at: new Date(clock()).toISOString() };
}
function createInventoryService(adapter, clock = Date.now) {
  async function read() {
    const [materials, logs] = await Promise.all([adapter.get(MATERIAL_COLLECTION, 'index'), adapter.get(LOG_COLLECTION, 'index')]);
    return { materials: items(materials), logs: items(logs) };
  }
  function summary(list) {
    const low = list.filter(item => item.stock <= item.safeStock);
    return { count: list.length, lowCount: low.length, lowNames: low.slice(0, 5).map(item => item.name), totalStock: list.reduce((sum, item) => sum + item.stock, 0) };
  }
  return async (action, input, user) => {
    if (!user || !['owner', 'staff'].includes(user.role)) D.fail('FORBIDDEN', '请使用门店账号登录');
    const p = D.object(input);
    if (action === 'materialList') {
      const { materials, logs } = await read();
      return { materials: materials.slice().sort((a, b) => a.category.localeCompare(b.category, 'zh') || a.name.localeCompare(b.name, 'zh')),
        logs: logs.slice(0, 30), summary: summary(materials), categories: CATEGORIES, units: UNITS };
    }
    if (action === 'materialSave') {
      const existing = p.id === undefined || p.id === null || p.id === '' ? null : D.text(p.id, '物料编号', 1, 40);
      const stock = D.integer(p.stock === undefined ? 0 : p.stock, '初始库存', 0, MAX_QUANTITY);
      const note = D.text(p.note || '', '备注', 0, 60);
      const timestamp = new Date(clock()).toISOString();
      return adapter.transaction(async tx => {
        const document = await tx.get(MATERIAL_COLLECTION, 'index');
        const list = items(document);
        if (existing) {
          const found = list.find(item => item.id === existing);
          if (!found) D.fail('MATERIAL_NOT_FOUND', '物料已不存在，请刷新后重试');
          const next = { ...found, ...material(found.id, p), updatedAt: timestamp, updatedBy: user.name };
          await tx.set(MATERIAL_COLLECTION, 'index', { ...(document || {}), items: list.map(item => item.id === found.id ? next : item) });
          return { material: next };
        }
        if (list.some(item => item.name === D.text(p.name, '物料名称', 1, 30))) D.fail('DUPLICATE_MATERIAL', '已有同名物料，请直接为它入库');
        if (list.length >= MAX_ITEMS) D.fail('MATERIAL_LIMIT', '物料档案已达上限');
        const created = { ...material('mat-' + crypto.randomBytes(6).toString('hex'), p), stock, createdAt: timestamp, createdBy: user.name, updatedAt: timestamp, updatedBy: user.name, note };
        await tx.set(MATERIAL_COLLECTION, 'index', { ...(document || {}), items: [...list, created] });
        if (stock > 0) {
          const logs = await tx.get(LOG_COLLECTION, 'index');
          const entry = logEntry('in', created, { quantity: stock, before: 0, after: stock }, note || '建档初始库存', user, clock);
          await tx.set(LOG_COLLECTION, 'index', { ...(logs || {}), items: [entry, ...items(logs)].slice(0, MAX_LOGS) });
        }
        return { material: created };
      });
    }
    if (action !== 'materialMove') D.fail('UNKNOWN_ACTION', '不支持的库存操作');
    const id = D.text(p.id, '物料编号', 1, 40);
    const kind = D.text(p.kind, '操作类型', 1, 6);
    if (!['in', 'out', 'adjust'].includes(kind)) D.fail('INVALID_INPUT', '操作类型只能是入库、出库或调整');
    const quantity = D.integer(p.quantity, kind === 'adjust' ? '调整后库存' : '数量', kind === 'adjust' ? 0 : 1, MAX_QUANTITY);
    const note = D.text(p.note || '', '备注', 0, 60);
    const timestamp = new Date(clock()).toISOString();
    return adapter.transaction(async tx => {
      const document = await tx.get(MATERIAL_COLLECTION, 'index');
      const list = items(document);
      const found = list.find(item => item.id === id);
      if (!found) D.fail('MATERIAL_NOT_FOUND', '物料已不存在，请刷新后重试');
      const before = Number.isSafeInteger(found.stock) ? found.stock : 0;
      const after = kind === 'in' ? before + quantity : kind === 'out' ? before - quantity : quantity;
      if (after < 0) D.fail('INSUFFICIENT_STOCK', '库存不足，当前只有 ' + before + ' ' + found.unit);
      if (kind === 'out' && quantity > before) D.fail('INSUFFICIENT_STOCK', '库存不足，当前只有 ' + before + ' ' + found.unit);
      const next = { ...found, stock: after, updatedAt: timestamp, updatedBy: user.name };
      await tx.set(MATERIAL_COLLECTION, 'index', { ...(document || {}), items: list.map(item => item.id === id ? next : item) });
      const logs = await tx.get(LOG_COLLECTION, 'index');
      const entry = logEntry(kind, next, { quantity: kind === 'adjust' ? after - before : quantity, before, after }, note, user, clock);
      await tx.set(LOG_COLLECTION, 'index', { ...(logs || {}), items: [entry, ...items(logs)].slice(0, MAX_LOGS) });
      return { material: next, log: entry, summary: summary(list.map(item => item.id === id ? next : item)) };
    });
  };
}
module.exports = { INVENTORY_ACTIONS, createInventoryService, MATERIAL_COLLECTION, LOG_COLLECTION, CATEGORIES, UNITS };
