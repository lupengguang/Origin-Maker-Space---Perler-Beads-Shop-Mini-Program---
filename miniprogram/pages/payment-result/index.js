const api = require('../../utils/api');
const { formatOrder, message } = require('../../utils/format');

Page({
  data: { isDemo: api.isDemo, loading: true, error: '', ready: false, amountText: '—', title: '', dateText: '', orderId: '', contactText: '' },
  onLoad(options) { this._id = options.id || ''; },
  onShow() { this.load(); },
  async load() {
    if (!this._id) { this.setData({ loading: false, error: '缺少订单编号，请从我的订单进入' }); return; }
    try {
      const { order } = await api.call('getOrder', { id: this._id });
      const formatted = formatOrder(order);
      this.setData({ ready: true, loading: false, amountText: formatted.hasAmount ? formatted.amountText : '待确认', title: formatted.title, dateText: formatted.dateText, orderId: order.id, contactText: order.contact ? order.contact.name + ' · ' + order.contact.phone : '待补充' });
    } catch (error) { this.setData({ error: message(error), loading: false }); }
  },
  copyId() { if (this.data.orderId) wx.setClipboardData({ data: this.data.orderId }); },
  viewOrder() { wx.redirectTo({ url: '/pages/order-detail/index?id=' + encodeURIComponent(this._id) }); },
  backHome() { wx.switchTab({ url: '/pages/home/index' }); }
});
