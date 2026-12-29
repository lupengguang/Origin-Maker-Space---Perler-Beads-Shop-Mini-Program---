const api = require('../../utils/api');
const { formatOrder, message } = require('../../utils/format');

const { statuses, matchesStatus } = require('../../utils/order-status');
Page({
  data: { isDemo: api.isDemo, loading: true, error: '', orders: [], visible: [], filter: 'all', statusFilter: 'all', statuses, filters: [{ id: 'all', name: '全部' }, { id: 'booking', name: '到店体验' }, { id: 'inquiry', name: '加工 / 活动' }], isAdmin: false },
  onShow() {
    const global = getApp().globalData;
    if (statuses.some(item => item.id === global.orderStatusFilter)) {
      this.setData({ filter: 'all', statusFilter: global.orderStatusFilter });
      delete global.orderStatusFilter;
    }
    this.load();
  },
  async load() {
    this.setData({ loading: true, error: '' });
    const results = await Promise.allSettled([api.call('listOrders'), api.call('profile')]);
    if (results[0].status === 'fulfilled') this.setData({ orders: (results[0].value.orders || []).map(formatOrder) }); else this.setData({ error: message(results[0].reason) });
    this.setData({ isAdmin: results[1].status === 'fulfilled' && !!results[1].value.isAdmin, loading: false }); this.filterOrders();
  },
  chooseFilter(event) { this.setData({ filter: event.currentTarget.dataset.id }); this.filterOrders(); },
  chooseStatus(event) { this.setData({ statusFilter: event.currentTarget.dataset.id }); this.filterOrders(); },
  resetFilters() { this.setData({ filter: 'all', statusFilter: 'all' }); this.filterOrders(); },
  filterOrders() {
    const { filter, statusFilter, orders } = this.data;
    const visible = orders.filter(order => {
      const matchesType = filter === 'all' || (filter === 'booking' ? order.type === 'booking' : order.type !== 'booking');
      return matchesType && matchesStatus(order, statusFilter);
    });
    this.setData({ visible });
  },
  open(event) { wx.navigateTo({ url: '/pages/order-detail/index?id=' + encodeURIComponent(event.currentTarget.dataset.id) }); },
  book() { wx.switchTab({ url: '/pages/booking/index' }); },
  admin() { wx.navigateTo({ url: '/pages/admin/index' }); },
  terms() { wx.navigateTo({ url: '/pages/terms/index' }); }
});
