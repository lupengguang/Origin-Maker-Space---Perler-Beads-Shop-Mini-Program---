const api = require('../../utils/api');
const { formatOrder, message } = require('../../utils/format');
Page({
  data: { isDemo: api.isDemo, loading: true, busy: false, error: '', order: null, steps: [] },
  onLoad(options) { this._id = options.id || ''; },
  onShow() { this.load(); },
  async load() {
    if (!this._id) { this.setData({ loading: false, error: '缺少订单编号，请从我的订单重新进入' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      const { order } = await api.call('getOrder', { id: this._id });
      const current = formatOrder(order);
      const cancelled = ['cancelled', 'expired', 'refunded', 'refund_requested', 'payment_exception', 'refund_recorded'].includes(order.status);
      const labels = order.type === 'booking' ? ['提交预约', '确认付款', '到店体验', '体验完成'] : ['提交需求', '审核报价', '确认付款', '制作交付'];
      const positions = order.type === 'booking' ? { submitted: 0, pending_review: 0, pending_payment: 0, quoted: 0, confirmed: 1, paid: 1, processing: 2, ready: 2, completed: 3 } : { submitted: 0, pending_review: 0, quoted: 1, pending_payment: 1, confirmed: 2, paid: 2, processing: 2, ready: 3, completed: 3 };
      const position = positions[order.status] === undefined ? -1 : positions[order.status];
      this.setData({ order: current, steps: cancelled ? [] : labels.map((label, index) => ({ label, current: index === position, done: index <= position, number: index + 1 })) });
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  pay() {
    if (this.data.busy || !this._id) return;
    wx.navigateTo({ url: '/pages/payment/index?id=' + encodeURIComponent(this._id) });
  },
  cancel() {
    if (this.data.busy) return;
    const refund = this.data.order && this.data.order.canRequestRefund;
    wx.showModal({ title: refund ? '申请取消并退款？' : '取消这笔订单？', content: refund ? '这会提交退款申请，不会即时退回款项。请与门店确认取消与退款规则；门店人工办理原路退款并核实后完成处理。' : '未付款订单取消后释放时间以服务端核实结果为准；已经发起支付的订单需先核对交易。重新预约以当时余位为准。', confirmText: refund ? '提交申请' : '确认取消', confirmColor: '#b56851', success: async result => { if (!result.confirm) return; this.setData({ busy: true, error: '' }); try { await api.call('cancelOrder', { id: this._id }); await this.load(); } catch (error) { this.setData({ error: message(error) }); } finally { this.setData({ busy: false }); } } });
  },
  copyId() { if (this.data.order) wx.setClipboardData({ data: this.data.order.id }); },
  startWork() {
    if (this.data.order) wx.navigateTo({ url: '/pages/works/index?fromOrder=' + encodeURIComponent(this.data.order.id) });
  },
  orders() { wx.switchTab({ url: '/pages/orders/index' }); },
  terms() { wx.navigateTo({ url: '/pages/terms/index' }); }
});
