const api = require('../../utils/api');
const { formatOrder, dates, dateString, message } = require('../../utils/format');
Page({
  data: { isDemo: api.isDemo, loading: true, busy: false, isAdmin: false, error: '', orders: [], visible: [], blocks: [], filter: 'all', filters: [{ id: 'all', name: '全部订单' }, { id: 'booking', name: '到店预约' }, { id: 'inquiry', name: '加工 / 活动' }], counts: { booking: 0, inquiry: 0, blocks: 0 }, selectedDate: dateString(), today: dateString(), slots: [], slotLabels: [], slotIndex: 0, blockPeople: 1, blockNote: '', capacity: 8 },
  onShow() { this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const profile = await api.call('profile');
      this.setData({ isAdmin: !!profile.isAdmin });
      if (!profile.isAdmin) return;
      // 此处仅决定页面显示。每个管理动作仍必须由服务端校验白名单。
      const results = await Promise.all([api.call('adminList'), api.call('bootstrap')]);
      const orders = (results[0].orders || []).map(formatOrder);
      const blocks = (results[0].blocks || []).filter(b => b.date >= dateString()).sort((a, b) => (a.date + a.slotId).localeCompare(b.date + b.slotId));
      this._serviceId = results[1].services && results[1].services[0] && results[1].services[0].id;
      this.setData({ orders, blocks, capacity: results[1].store && (results[1].store.capacity || results[1].store.seatCapacity) || 8, counts: { booking: orders.filter(o => o.type === 'booking' && !['cancelled', 'completed', 'expired'].includes(o.status)).length, inquiry: orders.filter(o => o.type !== 'booking' && !['cancelled', 'completed'].includes(o.status)).length, blocks: blocks.length } });
      this.filterOrders(); await this.loadSlots();
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  chooseFilter(event) { this.setData({ filter: event.currentTarget.dataset.id }); this.filterOrders(); },
  filterOrders() { this.setData({ visible: this.data.orders.filter(order => this.data.filter === 'all' || (this.data.filter === 'booking' ? order.type === 'booking' : order.type !== 'booking')) }); },
  async loadSlots() {
    if (!this._serviceId) return;
    const sequence = (this._slotsSequence || 0) + 1; this._slotsSequence = sequence;
    try { const { slots } = await api.call('availability', { date: this.data.selectedDate, serviceId: this._serviceId, people: this.data.blockPeople }); if (sequence === this._slotsSequence) this.setData({ slots: slots || [], slotLabels: (slots || []).map(slot => slot.start + '–' + slot.end + ' · 余 ' + slot.remaining + ' 位'), slotIndex: 0 }); }
    catch (error) { if (sequence === this._slotsSequence) this.setData({ slots: [], slotLabels: [], error: message(error) }); }
  },
  changeDate(event) { this.setData({ selectedDate: event.detail.value }); this.loadSlots(); },
  changeSlot(event) { this.setData({ slotIndex: Number(event.detail.value) }); },
  changePeople(event) { const blockPeople = Math.max(1, Math.min(this.data.capacity, this.data.blockPeople + Number(event.currentTarget.dataset.delta))); this.setData({ blockPeople }); this.loadSlots(); },
  inputNote(event) { this.setData({ blockNote: event.detail.value }); },
  async block() {
    if (this.data.busy) return;
    const slot = this.data.slots[this.data.slotIndex];
    if (!slot || !slot.enabled) return wx.showToast({ title: '请选择可用时段', icon: 'none' });
    if (!this.data.blockNote.trim()) return wx.showToast({ title: '请填写占位原因', icon: 'none' });
    this.setData({ busy: true, error: '' });
    try { await api.call('adminBlock', { date: this.data.selectedDate, slotId: slot.id, people: this.data.blockPeople, note: this.data.blockNote.trim() }); this.setData({ blockNote: '' }); wx.showToast({ title: '已录入占位', icon: 'success' }); await this.load(); }
    catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  },
  unblock(event) {
    if (this.data.busy) return;
    const id = event.currentTarget.dataset.id;
    wx.showModal({ title: '释放这笔线下占位？', content: '仅释放这条占位所占用的名额，其他客户订单不受影响。', confirmText: '释放占位', success: async result => { if (!result.confirm) return; this.setData({ busy: true, error: '' }); try { await api.call('adminUnblock', { id }); await this.load(); } catch (error) { this.setData({ error: message(error) }); } finally { this.setData({ busy: false }); } } });
  },
  open(event) { wx.navigateTo({ url: '/pages/order-detail/index?id=' + encodeURIComponent(event.currentTarget.dataset.id) }); },
  quote(event) {
    if (this.data.busy) return;
    const id = event.currentTarget.dataset.id;
    wx.showModal({ title: '录入总报价（元）', content: '先与客户确认文件、材料、数量、交期。本次操作不会确认客户付款。', editable: true, placeholderText: '如 128 或 128.50', confirmText: '保存报价', success: async result => { if (!result.confirm) return; const value = String(result.content || '').trim(); if (!/^\d{1,7}(\.\d{1,2})?$/.test(value) || Number(value) <= 0) return wx.showToast({ title: '请输入大于零的金额', icon: 'none' }); this.setData({ busy: true, error: '' }); try { await api.call('adminUpdate', { id, quoteCents: Math.round(Number(value) * 100) }); await this.load(); } catch (error) { this.setData({ error: message(error) }); } finally { this.setData({ busy: false }); } } });
  },
  recordRefund(event) {
    if (this.data.busy) return;
    const id = event.currentTarget.dataset.id;
    wx.showModal({ title: '记录已完成的退款', content: '请先在微信支付商户平台完成全额原路退款。此操作仅记录人工核对结果，不会转账。请输入已完成退款的外部流水号。', editable: true, placeholderText: '退款流水号 / 商户退款单号', confirmText: '已退款，记录', confirmColor: '#a96751', success: async result => { if (!result.confirm) return; const reference = String(result.content || '').trim(); if (reference.length < 4 || reference.length > 100) return wx.showToast({ title: '请输入有效退款流水号', icon: 'none' }); this.setData({ busy: true, error: '' }); try { await api.call('adminRecordRefund', { id, reference }); await this.load(); } catch (error) { this.setData({ error: message(error) }); } finally { this.setData({ busy: false }); } } });
  },
  status(event) {
    if (this.data.busy) return;
    const order = this.data.orders.find(item => item.id === event.currentTarget.dataset.id); if (!order) return;
    const next = { submitted: [{ status: 'cancelled', label: '取消需求 / 预约' }], pending_review: [{ status: 'cancelled', label: '取消需求 / 预约' }], quoted: [{ status: 'cancelled', label: '取消需求' }], pending_payment: [{ status: 'cancelled', label: '取消未付款预约' }], confirmed: [{ status: 'processing', label: '开始体验 / 制作' }, { status: 'completed', label: '已完成交付' }], paid: [{ status: 'processing', label: '开始体验 / 制作' }, { status: 'completed', label: '已完成交付' }], processing: [{ status: 'ready', label: '制作完成，待领取 / 交付' }], ready: [{ status: 'completed', label: '已完成交付' }] }[order.status] || [];
    if (!next.length) return wx.showToast({ title: '此状态暂无可用操作', icon: 'none' });
    wx.showActionSheet({ itemList: next.map(item => item.label), success: selected => { const item = next[selected.tapIndex]; wx.showModal({ title: '更新订单状态？', content: order.title + '：' + item.label + '。付款状态由服务端支付结果决定。', confirmText: '确认更新', success: async result => { if (!result.confirm) return; this.setData({ busy: true, error: '' }); try { await api.call('adminUpdate', { id: order.id, status: item.status }); await this.load(); } catch (error) { this.setData({ error: message(error) }); } finally { this.setData({ busy: false }); } } }); } });
  }
});
