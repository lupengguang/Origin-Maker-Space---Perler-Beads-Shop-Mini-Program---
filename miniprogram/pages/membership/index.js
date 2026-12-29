const api = require('../../utils/api');
const { message } = require('../../utils/format');
const { centerView, templateViews } = require('../../utils/maker-ui');

Page({
  data: { isDemo: api.isDemo, loading: true, busy: false, error: '', center: { nickname: '', joinedAt: '', joinedLabel: '', works: [], favorites: [] }, templates: templateViews([]), onlyFavorites: false, visibleTemplates: [] },
  onShow() { this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try { this.applyCenter(await api.call('makerCenter')); }
    catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  applyCenter(raw) { const center = centerView(raw); this.setData({ center, templates: templateViews(center.favorites) }); this.filterTemplates(); },
  chooseFilter(event) { this.setData({ onlyFavorites: event.currentTarget.dataset.filter === 'favorites' }); this.filterTemplates(); },
  filterTemplates() { this.setData({ visibleTemplates: this.data.templates.filter(item => !this.data.onlyFavorites || item.favorite) }); },
  join() {
    if (this.data.busy || this.data.center.joinedAt) return;
    wx.showModal({ title: '开通免费会员？', content: '开通后可收藏本页 3 款灵感模板、从模板创建作品，并导出已保存的作品卡。免费开通，无需支付。', confirmText: '确认免费开通', success: async result => {
      if (!result.confirm) return;
      this.setData({ busy: true, error: '' });
      try { this.applyCenter(await api.call('joinMaker')); wx.showToast({ title: '免费会员已开通', icon: 'success' }); }
      catch (error) { this.setData({ error: message(error) }); }
      finally { this.setData({ busy: false }); }
    } });
  },
  requireMembership() { wx.showModal({ title: '先开通免费会员', content: '收藏模板、使用模板和导出作品卡属于免费会员功能。可点击页面上方“免费开通会员”，确认后再使用。', showCancel: false }); },
  async favorite(event) {
    if (this.data.busy) return;
    if (!this.data.center.joinedAt) return this.requireMembership();
    const templateId = event.currentTarget.dataset.id;
    const template = this.data.templates.find(item => item.id === templateId); if (!template) return;
    this.setData({ busy: true, error: '' });
    try { this.applyCenter(await api.call('toggleMakerFavorite', { templateId, favorite: !template.favorite })); wx.showToast({ title: template.favorite ? '已取消收藏' : '已加入我的收藏', icon: 'none' }); }
    catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  },
  useTemplate(event) {
    if (this.data.busy) return;
    if (!this.data.center.joinedAt) return this.requireMembership();
    if (this.data.center.works.length >= 50) return wx.showToast({ title: '手账已满，请先整理作品', icon: 'none' });
    wx.navigateTo({ url: '/pages/works/index?template=' + encodeURIComponent(event.currentTarget.dataset.id) });
  },
  works() { wx.navigateTo({ url: '/pages/works/index' }); }
});
