const api = require('../../utils/api');
const { formatOrder, money, message } = require('../../utils/format');

function countdownText(milliseconds) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

Page({
  data: { isDemo: api.isDemo, loading: true, error: '', ready: false, title: '', amountText: '—', detail: [], remaining: '', expired: false, paid: false, paying: false },
  onLoad(options) { this._id = options.id || ''; },
  onShow() { this.load(); },
  onHide() { this.clearTimer(); },
  onUnload() { this.clearTimer(); },
  clearTimer() { if (this._timer) { clearInterval(this._timer); this._timer = null; } },
  async load() {
    if (!this._id) { this.setData({ loading: false, error: '缺少订单编号，请从我的订单进入' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      const { order } = await api.call('getOrder', { id: this._id });
      const formatted = formatOrder(order);
      const people = Number(order.people) || 1;
      const unit = typeof order.amountCents === 'number' ? order.amountCents / people : null;
      const detail = [
        { label: '预约项目', value: formatted.title },
        { label: '单价', value: unit === null ? '待门店确认' : '¥' + money(unit) + ' / 人' },
        { label: '人数', value: people + ' 人' },
        { label: '到店时间', value: formatted.dateText },
        { label: '联系人', value: order.contact ? order.contact.name + ' · ' + order.contact.phone : '待补充' }
      ];
      const paid = ['paid', 'processing', 'ready', 'completed'].includes(order.status);
      this.setData({ ready: true, title: formatted.title, amountText: formatted.hasAmount ? formatted.amountText : '待确认', detail, paid, expired: order.status === 'expired' });
      this.startTimer(order, paid);
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  startTimer(order, paid) {
    this.clearTimer();
    if (paid || !order || !order.expiresAt) { this.setData({ remaining: '' }); return; }
    const deadline = new Date(order.expiresAt).getTime();
    const tick = () => {
      const left = deadline - Date.now();
      if (left <= 0) { this.clearTimer(); this.setData({ remaining: '00:00', expired: true }); return; }
      this.setData({ remaining: countdownText(left) });
    };
    tick();
    this._timer = setInterval(tick, 1000);
  },
  async pay() {
    if (this.data.paying) return;
    if (this.data.paid) return wx.redirectTo({ url: '/pages/order-detail/index?id=' + encodeURIComponent(this._id) });
    if (this.data.expired) return wx.showToast({ title: '付款时间已过，请重新预约', icon: 'none' });
    this.setData({ paying: true, error: '' });
    try {
      if (api.isDemo) {
        const confirmed = await new Promise(resolve => wx.showModal({ title: '模拟支付', content: '演示环境不会真实扣款。继续会把这笔订单在本机标记为已付款。', confirmText: '模拟支付', success: result => resolve(result.confirm), fail: () => resolve(false) }));
        if (!confirmed) return;
        await api.call('simulatePayment', { id: this._id });
        this.clearTimer();
        wx.redirectTo({ url: '/pages/payment-result/index?id=' + encodeURIComponent(this._id) });
        return;
      }
      const result = await api.call('getPayment', { id: this._id });
      if (!result.enabled || !result.payment) {
        await new Promise(resolve => wx.showModal({ title: '暂不可在线付款', content: result.reason || '支付尚未开通，请等待门店通知。订单不会被标为已付款。', showCancel: false, complete: resolve }));
        return;
      }
      const payment = result.payment;
      if (!payment.timeStamp || !payment.nonceStr || !payment.package || !payment.paySign) throw new Error('支付参数不完整，请联系门店');
      await new Promise((resolve, reject) => wx.requestPayment({ timeStamp: String(payment.timeStamp), nonceStr: payment.nonceStr, package: payment.package, signType: payment.signType || 'RSA', paySign: payment.paySign, success: resolve, fail: reject }));
      await this.load();
      if (this.data.paid) wx.redirectTo({ url: '/pages/payment-result/index?id=' + encodeURIComponent(this._id) });
      else wx.showModal({ title: '付款结果确认中', content: '支付结果由微信与门店核实，请稍后刷新订单。请勿重复付款。', showCancel: false });
    } catch (error) {
      if (String(error.errMsg || '').includes('cancel')) wx.showToast({ title: '已取消支付', icon: 'none' });
      else this.setData({ error: message(error) });
      await this.load();
    } finally { this.setData({ paying: false }); }
  },
  orders() { wx.redirectTo({ url: '/pages/order-detail/index?id=' + encodeURIComponent(this._id) }); }
});
