const api = require('../../utils/api');
const { money, message } = require('../../utils/format');

Page({
  data: { isDemo: api.isDemo, loading: true, error: '', store: {}, services: [], beads: [0,0,1,1,0,0,0,2,1,1,2,0,2,2,3,3,2,2,2,3,3,3,3,2,0,2,3,3,2,0,0,0,2,2,0,0].map((color, index) => ({ index, color })) },
  onLoad() { this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const result = await api.call('bootstrap');
      this.setData({ store: result.store || {}, services: (result.services || []).map(service => Object.assign({}, service, { priceText: money(service.priceCents), hasPrice: typeof service.priceCents === 'number' })) });
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  book(event) { getApp().globalData.selectedServiceId = event.currentTarget.dataset.id || ''; wx.switchTab({ url: '/pages/booking/index' }); },
  inquire(event) { wx.navigateTo({ url: '/pages/inquiry/index?type=' + (event.currentTarget.dataset.type || 'print') }); },
  terms() { wx.navigateTo({ url: '/pages/terms/index' }); }
});
