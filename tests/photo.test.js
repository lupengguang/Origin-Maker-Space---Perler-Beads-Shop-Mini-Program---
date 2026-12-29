'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { thumbnail } = require('../miniprogram/utils/photo');

test('作品照片压缩时保持宽高比，超过容量会再次缩小', async () => {
  const sizes = [];
  const canvas = {
    createImage: () => ({ width: 2400, height: 1600, set src(value) { this.onload(); } }),
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL() {
      sizes.push([this.width, this.height]);
      return 'data:image/jpeg;base64,' + 'A'.repeat(this.width === 640 ? 150000 : 100);
    }
  };
  assert.equal((await thumbnail(canvas, 'local-photo')).length, 100);
  assert.deepEqual(sizes, [[640, 427], [480, 320]]);
});

const { drawCard, WIDTH, HEIGHT } = require('../miniprogram/utils/work-card');
test('导出的图卡带作品信息、长标题省略和 8×8 像素，笔记始终私有', async () => {
  const labels = [], rects = [];
  const context = { fillText: text => labels.push(text), measureText: text => ({ width: text.length * 40 }), fillRect: (...args) => rects.push(args) };
  const canvas = { getContext: () => context };
  await drawCard(canvas, { title: '长'.repeat(40), notes: '内部笔记', category: 'print', stage: 'done', pixels: '1'.repeat(64) }, '测试创客', '');
  assert.deepEqual([canvas.width, canvas.height], [WIDTH, HEIGHT]);
  assert.equal(rects.length, 66);
  assert.ok(labels.includes('3D 打印') && labels.includes('已完成') && labels.includes('测试创客'));
  assert.ok(labels.some(label => label.endsWith('…')));
  assert.ok(!labels.includes('内部笔记'));
});
