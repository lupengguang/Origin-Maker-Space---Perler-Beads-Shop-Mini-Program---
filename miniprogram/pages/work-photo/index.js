const api = require('../../utils/api');
const { message } = require('../../utils/format');
const { pickPhoto, thumbnail } = require('../../utils/photo');

Page({
  data: { isDemo: api.isDemo, loading: true, loaded: false, error: '', preview: '', changed: false, busy: false },
  onLoad(options) {
    this.workId = options.id;
    this.load();
  },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const { jpeg } = await api.call('getWorkPhoto', { id: this.workId });
      this.saved = jpeg;
      this.showPhoto(jpeg);
      this.setData({ loaded: true });
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  showPhoto(jpeg) {
    this.draft = jpeg;
    this.setData({ preview: jpeg ? 'data:image/jpeg;base64,' + jpeg : '', changed: jpeg !== this.saved });
  },
  canvasNode() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#thumb').fields({ node: true }).exec(results => {
        if (results[0] && results[0].node) resolve(results[0].node);
        else reject(new Error('图片处理暂不可用，请重新进入作品照片。'));
      });
    });
  },
  async choose() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const path = await pickPhoto(wx);
      const canvas = await this.canvasNode();
      this.showPhoto(await thumbnail(canvas, path));
    } catch (error) {
      if (!String(error.errMsg || '').includes('cancel')) this.setData({ error: message(error) });
    } finally { this.setData({ busy: false }); }
  },
  remove() { this.showPhoto(''); },
  restore() { this.showPhoto(this.saved); },
  async save() {
    if (this.data.busy || !this.data.changed) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await api.call('setWorkPhoto', { id: this.workId, jpeg: this.draft });
      this.saved = result.jpeg;
      this.showPhoto(result.jpeg);
      wx.showToast({ title: result.jpeg ? '照片已保存' : '照片已移除', icon: 'none' });
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  }
});
