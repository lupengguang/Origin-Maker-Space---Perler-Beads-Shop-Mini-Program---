const maker = require('./maker');

const PALETTE = [
  { id: '0', name: '空白', color: '#f7f5ed' },
  { id: '1', name: '珊瑚', color: '#da8b72' },
  { id: '2', name: '叶绿', color: '#83a58a' },
  { id: '3', name: '麦黄', color: '#e6c981' },
  { id: '4', name: '深墨', color: '#354c41' },
  { id: '5', name: '雾蓝', color: '#89aeb4' }
];
const CATEGORIES = maker.CATEGORIES;
const STAGES = maker.STAGES;
const EMPTY_PIXELS = '0'.repeat(64);
const TEMPLATE_DETAILS = {
  'bead-flower': { subtitle: '一朵小花，陪你慢慢开。', useNote: '先用小画板试试配色，再记录拼豆材料与熨烫想法。', tone: 'coral' },
  'print-tag': { subtitle: '给随身小物，一个自己的名字。', useNote: '记录尺寸、文字和材料想法；图案仅作灵感草图，不是 3D 模型。', tone: 'teal' },
  'laser-sign': { subtitle: '让一句喜欢的话，有个小小位置。', useNote: '记录标牌的文字、尺寸和材料；图案仅作灵感草图，不是切割文件。', tone: 'sand' }
};

function pixelsToCells(pixels) {
  const value = /^[0-5]{64}$/.test(pixels || '') ? pixels : EMPTY_PIXELS;
  return value.split('').map((color, index) => ({ index, color }));
}
function dateLabel(value) {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return new Date(parsed.getTime() + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, '.');
}
function workView(work) {
  const category = CATEGORIES.find(item => item.id === work.category);
  const stage = STAGES.find(item => item.id === work.stage);
  return Object.assign({}, work, {
    categoryName: category ? category.name : '造物', stageName: stage ? stage.name : '灵感中',
    tone: work.category === 'bead' ? 'coral' : work.category === 'print' ? 'teal' : 'sand',
    cells: pixelsToCells(work.pixels), updatedLabel: dateLabel(work.updatedAt || work.createdAt),
    hasDrawing: /[1-5]/.test(work.pixels || '')
  });
}
function centerView(raw) {
  const center = maker.normalizeCenter(raw || {});
  return Object.assign({}, center, { workViews: center.works.map(workView), joinedLabel: dateLabel(center.joinedAt) });
}
function templateViews(favorites) {
  return maker.TEMPLATES.map(template => Object.assign({}, template, TEMPLATE_DETAILS[template.id], {
    categoryName: (CATEGORIES.find(item => item.id === template.category) || {}).name || '造物',
    cells: pixelsToCells(template.pixels), favorite: (favorites || []).includes(template.id)
  }));
}
function templateById(id) { return maker.TEMPLATES.find(item => item.id === id); }
function orderWorkId(id) {
  const direct = 'order-' + String(id).replace(/[^A-Za-z0-9_-]/g, '_');
  if (direct.length <= 80) return direct;
  // A stable UI identifier only; this is not a security or cryptographic hash.
  let first = 2166136261, second = 5381;
  for (let index = 0; index < id.length; index++) { first = Math.imul(first ^ id.charCodeAt(index), 16777619); second = Math.imul(second, 33) ^ id.charCodeAt(index); }
  return 'order-' + (first >>> 0).toString(16).padStart(8, '0') + (second >>> 0).toString(16).padStart(8, '0');
}

module.exports = { PALETTE, CATEGORIES, STAGES, EMPTY_PIXELS, pixelsToCells, workView, centerView, templateViews, templateById, orderWorkId, createWorkId: maker.createWorkId };
