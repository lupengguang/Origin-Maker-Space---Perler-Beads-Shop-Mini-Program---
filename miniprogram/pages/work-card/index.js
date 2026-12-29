const api = require('../../utils/api');
const { message } = require('../../utils/format');
const { drawCard, WIDTH, HEIGHT } = require('../../utils/work-card');

Page({
  data: { loading: true, error: '', ready: false, busy: false, photo: false, hasPhoto: false, isDemo: api.isDemo },
  onLoad(options) { this.workId = options.id; this.load(); },
  async load() {
    this.setData({ error: '', loading: true, ready: false });
    try {
      const center = await api.call('makerCenter');
      if (!center.joinedAt) throw new Error('请先到会员权益中心免费加入，再导出作品卡。');
      this.work = center.works.find(item => item.id === this.workId);
      if (!this.work) throw new Error('作品已删除，请返回作品手账。');
      this.nickname = center.nickname;
      this.jpeg = this.work.hasPhoto ? (await api.call('getWorkPhoto', { id: this.workId })).jpeg : '';
      this.setData({ hasPhoto: Boolean(this.jpeg), photo: Boolean(this.jpeg), loading: false });
      await this.draw();
    } catch (error) { this.setData({ loading: false, error: message(error) }); }
  },
  canvasNode() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#art').fields({ node: true }).exec(results => {
        if (results[0] && results[0].node) resolve(results[0].node);
        else reject(new Error('图卡暂时无法绘制，请重试。'));
      });
    });
  },
  async draw() {
    this.setData({ ready: false, error: '', busy: true });
    try {
      const canvas = await this.canvasNode();
      await drawCard(canvas, this.work, this.nickname, this.data.photo ? this.jpeg : '');
      const result = await new Promise((resolve, reject) => wx.canvasToTempFilePath({
        canvas, destWidth: WIDTH, destHeight: HEIGHT, fileType: 'png', success: resolve, fail: reject
      }, this));
      this.setData({ card: result.tempFilePath, ready: true });
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  },
  toggleCover() {
    if (!this.data.hasPhoto || this.data.busy) return;
    this.setData({ photo: !this.data.photo });
    this.draw();
  },
  async save() {
    if (this.data.busy || !this.data.ready) return;
    this.setData({ busy: true, error: '' });
    try {
      await new Promise((resolve, reject) => wx.saveImageToPhotosAlbum({ filePath: this.data.card, success: resolve, fail: reject }));
      wx.showToast({ title: '图卡已导出', icon: 'none' });
    } catch (error) {
      const reason = error.errMsg || '';
      if (!reason.includes('cancel')) this.setData({ error: /auth|deny/i.test(reason) ? '请在微信设置中允许保存图片到相册，再点导出。' : message(error) });
    } finally { this.setData({ busy: false }); }
  }
});
