'use strict';

const crypto = require('node:crypto');
const D = require('./domain');
const COLLECTIONS = Object.freeze({ makers: 'shop_makers', photos: 'shop_work_photos' });
const TEMPLATE_CATEGORIES = Object.freeze({ 'bead-flower': 'bead', 'print-tag': 'print', 'laser-sign': 'laser' });
const ACTIONS = Object.freeze(['makerCenter', 'updateMakerProfile', 'joinMaker', 'saveWork', 'deleteWork', 'toggleMakerFavorite', 'getWorkPhoto', 'setWorkPhoto']);
const MAX_WORKS = 50;
const MAX_PHOTO_BYTES = 80 * 1024;

function emptyCenter() { return { nickname: '', joinedAt: '', works: [], favorites: [] }; }
function workId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/.test(value)) D.fail('INVALID_WORK_ID', '作品编号须为 8–80 位字母、数字、横线或下划线');
  return value;
}
function templateId(value) {
  if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(TEMPLATE_CATEGORIES, value)) D.fail('INVALID_TEMPLATE', '该模板不存在');
  return value;
}
function validateWork(payload, center) {
  const id = workId(payload.id);
  const title = D.text(payload.title, '作品标题', 1, 40);
  if (!['bead', 'print', 'laser'].includes(payload.category)) D.fail('INVALID_CATEGORY', '请选择有效的作品分类');
  if (!['idea', 'making', 'done'].includes(payload.stage)) D.fail('INVALID_STAGE', '请选择有效的制作阶段');
  const notes = D.multilineText(payload.notes === undefined ? '' : payload.notes, '作品笔记', 0, 1000);
  if (typeof payload.pixels !== 'string' || !/^[0-5]{64}$/.test(payload.pixels)) D.fail('INVALID_PIXELS', '图案须为 64 格，每格使用 0–5 的颜色编号');
  const work = { id, title, category: payload.category, notes, stage: payload.stage, pixels: payload.pixels };
  if (payload.templateId !== undefined && payload.templateId !== '') {
    const source = templateId(payload.templateId);
    if (!center.joinedAt) D.fail('MEMBERSHIP_REQUIRED', '免费加入创客会员后即可从模板创建作品');
    if (TEMPLATE_CATEGORIES[source] !== payload.category) D.fail('INVALID_TEMPLATE', '模板与作品分类不一致');
    work.templateId = source;
  }
  return work;
}
function validateJpeg(value) {
  if (typeof value !== 'string') D.fail('INVALID_PHOTO', '照片必须为 JPEG 的纯 base64 字符串');
  if (!value) return '';
  if (value.length > 4 * Math.ceil(MAX_PHOTO_BYTES / 3)) D.fail('PHOTO_TOO_LARGE', '照片压缩后不能超过 80 KiB');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) D.fail('INVALID_PHOTO', '照片必须为 JPEG 的纯 base64 字符串');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > MAX_PHOTO_BYTES) D.fail('PHOTO_TOO_LARGE', '照片压缩后不能超过 80 KiB');
  if (bytes.length < 4 || bytes.toString('base64') !== value || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) D.fail('INVALID_PHOTO', '只支持带完整起止标记的 JPEG 照片');
  return value;
}
function makerId(openid) { return `m_${crypto.createHash('sha256').update(openid).digest('hex')}`; }
function photoId(openid, id) { return `p_${crypto.createHash('sha256').update(`${openid}\n${id}`).digest('hex')}`; }
function publicCenter(document) {
  if (!document) return emptyCenter();
  return {
    nickname: typeof document.nickname === 'string' ? document.nickname : '',
    joinedAt: typeof document.joinedAt === 'string' ? document.joinedAt : '',
    works: Array.isArray(document.works) ? document.works.map(item => {
      const result = {};
      for (const key of ['id', 'title', 'category', 'notes', 'stage', 'pixels', 'templateId', 'createdAt', 'updatedAt']) {
        if (item[key] !== undefined) result[key] = item[key];
      }
      result.hasPhoto = item.hasPhoto === true;
      return result;
    }) : [],
    favorites: Array.isArray(document.favorites) ? document.favorites.filter(id => Object.prototype.hasOwnProperty.call(TEMPLATE_CATEGORIES, id)) : []
  };
}
function requireOwner(document, openid) {
  if (document && document.ownerOpenid !== openid) D.fail('FORBIDDEN', '无法访问其他人的私人作品');
}
function createMakerService({ adapter, now = () => new Date() }) {
  async function dispatch(action, payload, openid) {
    const id = makerId(openid);
    const time = new Date(now()).toISOString();
    // Reading a new visitor's empty center never creates a database document.
    if (action === 'makerCenter') {
      const document = await adapter.get(COLLECTIONS.makers, id);
      requireOwner(document, openid);
      return publicCenter(document);
    }
    return adapter.transaction(async tx => {
      const document = await tx.get(COLLECTIONS.makers, id);
      requireOwner(document, openid);
      const center = publicCenter(document);
      if (action === 'getWorkPhoto' || action === 'setWorkPhoto') {
        const target = workId(payload.id);
        const work = center.works.find(item => item.id === target);
        if (!work) D.fail('WORK_NOT_FOUND', '请先保存自己的作品，再查看或添加照片');
        const photoKey = photoId(openid, target);
        if (action === 'getWorkPhoto') {
          const photo = await tx.get(COLLECTIONS.photos, photoKey);
          requireOwner(photo, openid);
          if (photo && photo.workId !== target) D.fail('FORBIDDEN', '无法访问其他作品的照片');
          return { jpeg: photo?.jpeg || '' };
        }
        const jpeg = validateJpeg(payload.jpeg);
        work.hasPhoto = Boolean(jpeg);
        work.updatedAt = time;
        if (jpeg) await tx.set(COLLECTIONS.photos, photoKey, { ownerOpenid: openid, workId: target, jpeg, updatedAt: time });
        else await tx.remove(COLLECTIONS.photos, photoKey);
        await tx.set(COLLECTIONS.makers, id, { ...center, ownerOpenid: openid, updatedAt: time });
        return { jpeg };
      }
      if (action === 'updateMakerProfile') center.nickname = D.text(payload.nickname, '昵称', 0, 20);
      else if (action === 'joinMaker') {
        if (!center.joinedAt) center.joinedAt = time;
      } else if (action === 'saveWork') {
        const input = validateWork(payload, center);
        const index = center.works.findIndex(item => item.id === input.id);
        const previous = index >= 0 ? center.works[index] : null;
        if (!previous && center.works.length >= MAX_WORKS) D.fail('WORK_LIMIT', '最多保存 50 个私人作品，请先整理或删除旧作品');
        const work = { ...input, createdAt: previous?.createdAt || time, updatedAt: time, hasPhoto: previous?.hasPhoto === true };
        if (index >= 0) center.works[index] = work;
        else center.works.unshift(work);
      } else if (action === 'deleteWork') {
        const target = workId(payload.id);
        center.works = center.works.filter(item => item.id !== target);
        // Deterministic per-owner photo IDs mean deletion cannot touch another user's photo.
        await tx.remove(COLLECTIONS.photos, photoId(openid, target));
      } else if (action === 'toggleMakerFavorite') {
        const target = templateId(payload.templateId);
        if (typeof payload.favorite !== 'boolean') D.fail('INVALID_INPUT', '请明确是否收藏此模板');
        if (!center.joinedAt) D.fail('MEMBERSHIP_REQUIRED', '免费加入创客会员后即可收藏模板');
        center.favorites = center.favorites.filter(item => item !== target);
        if (payload.favorite) center.favorites.push(target);
      } else D.fail('UNKNOWN_ACTION', '不支持的创客中心操作');
      await tx.set(COLLECTIONS.makers, id, { ...center, ownerOpenid: openid, updatedAt: time });
      return publicCenter(center);
    });
  }
  return { dispatch };
}

module.exports = { ACTIONS, COLLECTIONS, MAX_WORKS, MAX_PHOTO_BYTES, TEMPLATE_CATEGORIES, emptyCenter, workId,
  templateId, validateWork, validateJpeg, makerId, photoId, publicCenter, createMakerService };
