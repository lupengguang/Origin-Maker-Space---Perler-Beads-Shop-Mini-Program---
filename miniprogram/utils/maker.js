const CATEGORIES = [
  { id: 'bead', name: '拼豆' }, { id: 'print', name: '3D 打印' }, { id: 'laser', name: '激光切割' }
];
const STAGES = [
  { id: 'idea', name: '灵感中' }, { id: 'making', name: '制作中' }, { id: 'done', name: '已完成' }
];
const TEMPLATES = [
  { id: 'bead-flower', title: '一朵小花', name: '一朵小花', category: 'bead', notes: '从像素小花开始，记录自己的配色。',
    pixels: '0001100000122100012222100123321001233210001221000001100000011000' },
  { id: 'print-tag', title: '我的名字牌', name: '我的名字牌', category: 'print', notes: '先画轮廓，再记录尺寸、文字和材料想法；模型与打印工艺需另行确认。',
    pixels: '0000000002222220020000200201102002011020020000200222222000000000' },
  { id: 'laser-sign', title: '桌边小招牌', name: '桌边小招牌', category: 'laser', notes: '记录招牌布局和材料想法；此像素草图不是可直接加工的激光图稿。',
    pixels: '0000000004444440040000400403304004033040040000400444444000044000' }
];
const ACTIONS = ['makerCenter', 'updateMakerProfile', 'joinMaker', 'saveWork', 'deleteWork', 'toggleMakerFavorite', 'getWorkPhoto', 'setWorkPhoto'];
const MAX_WORKS = 50;
const MAX_PHOTO_BYTES = 80 * 1024;
const PHOTO_KEY_PREFIX = 'yuandian_work_photo_v1:';
function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
function copy(value) { return JSON.parse(JSON.stringify(value)); }
function emptyCenter() { return { nickname: '', joinedAt: '', works: [], favorites: [] }; }
function validateWorkId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/.test(value)) fail('INVALID_WORK_ID', '作品编号须为 8–80 位字母、数字、横线或下划线');
  return value;
}
function validateText(value, label, max, multiline, required) {
  if (typeof value !== 'string') fail('INVALID_INPUT', '请填写' + label);
  const result = value.trim().replace(/\r\n?/g, '\n');
  const controls = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
  if ((required && !result) || result.length > max || controls.test(result)) fail('INVALID_INPUT', label + '长度或格式不正确');
  return result;
}
function templateById(id) {
  const template = TEMPLATES.find(item => item.id === id);
  if (!template) fail('INVALID_TEMPLATE', '该模板不存在');
  return copy(template);
}
function validateWork(payload, center) {
  const result = { id: validateWorkId(payload.id), title: validateText(payload.title, '作品标题', 40, false, true),
    category: payload.category, notes: validateText(payload.notes === undefined ? '' : payload.notes, '作品笔记', 1000, true, false),
    stage: payload.stage, pixels: payload.pixels };
  if (!CATEGORIES.some(item => item.id === result.category)) fail('INVALID_CATEGORY', '请选择有效的作品分类');
  if (!STAGES.some(item => item.id === result.stage)) fail('INVALID_STAGE', '请选择有效的制作阶段');
  if (typeof result.pixels !== 'string' || !/^[0-5]{64}$/.test(result.pixels)) fail('INVALID_PIXELS', '图案须为 64 格，每格使用 0–5 的颜色编号');
  if (payload.templateId !== undefined && payload.templateId !== '') {
    const template = templateById(payload.templateId);
    if (!center || !center.joinedAt) fail('MEMBERSHIP_REQUIRED', '免费加入创客会员后即可从模板创建作品');
    if (template.category !== result.category) fail('INVALID_TEMPLATE', '模板与作品分类不一致');
    result.templateId = template.id;
  }
  return result;
}
function normalizeCenter(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyCenter();
  const result = emptyCenter();
  result.nickname = typeof value.nickname === 'string' ? value.nickname.slice(0, 20) : '';
  result.joinedAt = typeof value.joinedAt === 'string' ? value.joinedAt : '';
  result.works = (Array.isArray(value.works) ? value.works : []).filter(item => item && typeof item === 'object').slice(0, MAX_WORKS).map(item => {
    const work = {};
    for (const key of ['id', 'title', 'category', 'notes', 'stage', 'pixels', 'templateId', 'createdAt', 'updatedAt']) {
      if (item[key] !== undefined) work[key] = item[key];
    }
    work.hasPhoto = item.hasPhoto === true;
    return work;
  });
  result.favorites = [...new Set((Array.isArray(value.favorites) ? value.favorites : []).filter(id => TEMPLATES.some(item => item.id === id)))];
  return result;
}
function applyCenterAction(previous, action, payload, now) {
  const center = normalizeCenter(previous);
  if (action === 'makerCenter') return center;
  if (action === 'updateMakerProfile') center.nickname = validateText(payload.nickname, '昵称', 20, false, false);
  else if (action === 'joinMaker') { if (!center.joinedAt) center.joinedAt = now; }
  else if (action === 'saveWork') {
    const input = validateWork(payload, center);
    const index = center.works.findIndex(item => item.id === input.id);
    const previousWork = index >= 0 ? center.works[index] : null;
    if (!previousWork && center.works.length >= MAX_WORKS) fail('WORK_LIMIT', '最多保存 50 个私人作品，请先整理或删除旧作品');
    const work = Object.assign(input, { createdAt: previousWork && previousWork.createdAt || now, updatedAt: now, hasPhoto: Boolean(previousWork && previousWork.hasPhoto) });
    if (index >= 0) center.works[index] = work;
    else center.works.unshift(work);
  } else if (action === 'deleteWork') {
    const id = validateWorkId(payload.id);
    center.works = center.works.filter(item => item.id !== id);
  } else if (action === 'toggleMakerFavorite') {
    const template = templateById(payload.templateId);
    if (typeof payload.favorite !== 'boolean') fail('INVALID_INPUT', '请明确是否收藏此模板');
    if (!center.joinedAt) fail('MEMBERSHIP_REQUIRED', '免费加入创客会员后即可收藏模板');
    center.favorites = center.favorites.filter(id => id !== template.id);
    if (payload.favorite) center.favorites.push(template.id);
  } else fail('UNKNOWN_ACTION', '不支持的创客中心操作');
  return center;
}
function validateJpeg(value) {
  if (typeof value !== 'string') fail('INVALID_PHOTO', '照片必须为 JPEG 的纯 base64 字符串');
  if (!value) return '';
  if (value.length > 4 * Math.ceil(MAX_PHOTO_BYTES / 3)) fail('PHOTO_TOO_LARGE', '照片压缩后不能超过 80 KiB');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) fail('INVALID_PHOTO', '照片必须为 JPEG 的纯 base64 字符串');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const length = value.length / 4 * 3 - padding;
  if (length > MAX_PHOTO_BYTES) fail('PHOTO_TOO_LARGE', '照片压缩后不能超过 80 KiB');
  const canonical = padding === 2 ? alphabet.indexOf(value[value.length - 3]) % 16 === 0 : padding === 1 ? alphabet.indexOf(value[value.length - 2]) % 4 === 0 : true;
  function byteAt(index) {
    const start = Math.floor(index / 3) * 4;
    const number = (alphabet.indexOf(value[start]) << 18) | (alphabet.indexOf(value[start + 1]) << 12) |
      (value[start + 2] === '=' ? 0 : alphabet.indexOf(value[start + 2]) << 6) | (value[start + 3] === '=' ? 0 : alphabet.indexOf(value[start + 3]));
    return (number >>> ((2 - index % 3) * 8)) & 255;
  }
  if (length < 4 || !canonical || byteAt(0) !== 255 || byteAt(1) !== 216 || byteAt(length - 2) !== 255 || byteAt(length - 1) !== 217) fail('INVALID_PHOTO', '只支持带完整起止标记的 JPEG 照片');
  return value;
}
function createWorkId() { return 'work-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12); }
function photoKey(id) { return PHOTO_KEY_PREFIX + validateWorkId(id); }

module.exports = { CATEGORIES, STAGES, TEMPLATES, ACTIONS, MAX_WORKS, MAX_PHOTO_BYTES, PHOTO_KEY_PREFIX,
  emptyCenter, normalizeCenter, templateById, validateWorkId, validateWork, validateJpeg, applyCenterAction, createWorkId, photoKey };
