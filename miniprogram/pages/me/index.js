const api = require('../../utils/api');
const { message } = require('../../utils/format');
const { centerView } = require('../../utils/maker-ui');
const { matchesStatus } = require('../../utils/order-status');
const customer = require('../../utils/customer');

Page({
  data: { isDemo: api.isDemo, loading: true, busy: false, error: '', orderError: '', customer: null, center: { nickname: '', joinedAt: '', works: [], favorites: [], workViews: [] }, recentWorks: [], nicknameEditing: false, nicknameDraft: '', avatarLetter: '原', isAdmin: false, orderCounts: { pay: '—', active: '—', complete: '—', all: '—' } },
  onShow() { this.applyCustomer(); this.load(); },
  applyCustomer() {
    const saved = customer.read();
    this.setData({ customer: saved ? Object.assign({}, saved, { loginLabel: customer.label(saved) }) : null });
  },
  wechatLogin() { wx.navigateTo({ url: '/pages/login/index?mode=wechat' }); },
  phoneLogin() { wx.navigateTo({ url: '/pages/login/index?mode=phone' }); },
  logout() {
    wx.showModal({ title: '退出登录？', content: '退出后本机不再保存登录信息，下次可重新登录。', success: result => {
      if (!result.confirm) return;
      customer.clear();
      getApp().globalData.customer = null;
      this.setData({ customer: null });
      wx.showToast({ title: '已退出登录', icon: 'none' });
    } });
  },
  async load() {
    this.setData({ loading: true, error: '', orderError: '' });
    const results = await Promise.allSettled([api.call('makerCenter'), api.call('listOrders'), api.call('profile')]);
    if (results[0].status === 'fulfilled') this.applyCenter(results[0].value);
    else this.setData({ error: message(results[0].reason) });
    if (results[1].status === 'fulfilled') {
      const orders = results[1].value.orders || [];
      this.setData({ orderCounts: {
        pay: orders.filter(item => matchesStatus(item, 'pay')).length,
        active: orders.filter(item => matchesStatus(item, 'active')).length,
        complete: orders.filter(item => matchesStatus(item, 'complete')).length,
        all: orders.filter(item => matchesStatus(item, 'all')).length
      } });
    } else this.setData({ orderError: '订单暂时没有读到，可进入订单页重试。', orderCounts: { pay: '—', active: '—', complete: '—', all: '—' } });
    this.setData({ isAdmin: results[2].status === 'fulfilled' && !!results[2].value.isAdmin, loading: false });
  },
  applyCenter(raw) { const center = centerView(raw); this.setData({ center, recentWorks: center.workViews.slice(0, 2), avatarLetter: Array.from(center.nickname || '原')[0] }); },
  editNickname() { this.setData({ nicknameEditing: true, nicknameDraft: this.data.center.nickname || '' }); },
  inputNickname(event) { this.setData({ nicknameDraft: event.detail.value }); },
  cancelNickname() { if (!this.data.busy) this.setData({ nicknameEditing: false }); },
  async saveNickname() {
    if (this.data.busy) return;
    const nickname = this.data.nicknameDraft.trim();
    if (!nickname || nickname.length > 20) return wx.showToast({ title: '昵称请填 1–20 个字', icon: 'none' });
    this.setData({ busy: true, error: '' });
    try { this.applyCenter(await api.call('updateMakerProfile', { nickname })); this.setData({ nicknameEditing: false }); wx.showToast({ title: '昵称已保存', icon: 'success' }); }
    catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  },
  orders(event) { getApp().globalData.orderStatusFilter = event.currentTarget.dataset.filter || 'all'; wx.switchTab({ url: '/pages/orders/index' }); },
  works() { wx.navigateTo({ url: '/pages/works/index' }); },
  newWork() { wx.navigateTo({ url: '/pages/works/index?new=1' }); },
  openWork(event) { wx.navigateTo({ url: '/pages/works/index?id=' + encodeURIComponent(event.currentTarget.dataset.id) }); },
  membership() { wx.navigateTo({ url: '/pages/membership/index' }); },
  booking() { wx.switchTab({ url: '/pages/booking/index' }); },
  terms() { wx.navigateTo({ url: '/pages/terms/index' }); },
  admin() { wx.navigateTo({ url: '/pages/admin/index' }); }
});
