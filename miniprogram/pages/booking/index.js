const api = require('../../utils/api');
const { money, price, dates, message, requestId } = require('../../utils/format');
const { PRODUCT_GROUPS } = require('../../utils/catalog');

Page({
  data: { isDemo: api.isDemo, loading: true, slotsLoading: false, submitting: false, error: '', services: [], products: [], productGroups: [], selectedProduct: {}, productId: '', dates: dates(14), serviceIndex: 0, selectedService: {}, selectedDate: dates(1)[0].value, dateAnchor: '', slots: [], slotId: '', people: 1, maxPeople: 1, name: '', phone: '', accepted: false, totalText: '待确认', hasPrice: false },
  onLoad() { this.load(); },
  onShow() {
    const serviceId = getApp().globalData.selectedServiceId;
    if (serviceId && this.data.services.length) { const index = this.data.services.findIndex(s => s.id === serviceId); if (index >= 0) this.setService(index); getApp().globalData.selectedServiceId = ''; }
    const productId = getApp().globalData.selectedProductId;
    if (productId && this.data.products.length) { getApp().globalData.selectedProductId = ''; this.applyProduct(productId); }
  },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const { services, store, products } = await api.call('bootstrap');
      const list = (services || []).map(item => Object.assign({}, item, { priceText: money(item.priceCents), hasPrice: typeof item.priceCents === 'number' }));
      const productList = (products || []).map(item => Object.assign({}, item, { priceText: price(item.priceCents) }));
      const productGroups = PRODUCT_GROUPS.map(group => Object.assign({}, group, { items: productList.filter(item => item.group === group.key) })).filter(group => group.items.length);
      const wanted = getApp().globalData.selectedServiceId;
      const index = Math.max(0, list.findIndex(s => s.id === wanted));
      getApp().globalData.selectedServiceId = '';
      this.setData({ services: list, products: productList, productGroups, store: store || {} });
      if (list.length) await this.setService(index); else this.setData({ error: '暂无可预约体验，请稍后再来' });
      if (getApp().globalData.selectedProductId) { const id = getApp().globalData.selectedProductId; getApp().globalData.selectedProductId = ''; this.applyProduct(id); }
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ loading: false }); }
  },
  async setService(index) {
    const service = this.data.services[index]; if (!service) return;
    const product = this.data.selectedProduct;
    const keepProduct = Boolean(product.id && product.serviceId === service.id);
    const maxPeople = Math.max(1, Number(service.capacity) || Number(this.data.store && this.data.store.capacity) || 1);
    const unit = keepProduct ? product.priceCents : service.priceCents;
    this.setData({ serviceIndex: index, selectedService: service, selectedProduct: keepProduct ? product : {}, productId: keepProduct ? product.id : '', hasPrice: keepProduct ? true : service.hasPrice, slotId: '', maxPeople, people: Math.min(this.data.people, maxPeople), totalText: money(unit) });
    this.focusDate(this.data.selectedDate);
    this.updateTotal(); await this.loadSlots();
  },
  async applyProduct(productId) {
    const product = this.data.products.find(item => item.id === productId);
    if (!product) return;
    const index = this.data.services.findIndex(item => item.id === product.serviceId);
    this.setData({ selectedProduct: product, productId: product.id, hasPrice: true });
    if (index >= 0 && index !== this.data.serviceIndex) await this.setService(index);
    else this.updateTotal();
  },
  openProducts() { wx.navigateTo({ url: '/pages/products/index' }); },
  chooseProduct(event) {
    const id = event.currentTarget.dataset.id;
    if (id === this.data.productId) { this.setData({ selectedProduct: {}, productId: '', hasPrice: this.data.selectedService.hasPrice }); this.updateTotal(); return; }
    this.applyProduct(id);
  },
  chooseService(event) { this.setService(Number(event.currentTarget.dataset.index)); },
  focusDate(value) { this.setData({ dateAnchor: 'date-' + value }); },
  chooseDate(event) { const date = event.currentTarget.dataset.date; this.setData({ selectedDate: date, slotId: '' }); this.focusDate(date); this.loadSlots(); },
  chooseSlot(event) { const slot = this.data.slots.find(s => s.id === event.currentTarget.dataset.id); if (slot && slot.enabled) this.setData({ slotId: slot.id }); },
  changePeople(event) { const people = Math.max(1, Math.min(this.data.maxPeople, this.data.people + Number(event.currentTarget.dataset.delta))); if (people !== this.data.people) { this.setData({ people, slotId: '' }); this.updateTotal(); this.loadSlots(); } },
  updateTotal() { const product = this.data.selectedProduct; const unit = product.id ? product.priceCents : this.data.selectedService.priceCents; const portions = Math.max(1, Math.ceil(this.data.people / (Number(product.coversPeople) || 1))); this.setData({ totalText: typeof unit === 'number' && Number.isFinite(unit) ? money(unit * portions) : '待确认' }); },
  async loadSlots() {
    if (!this.data.selectedService.id) return;
    const sequence = (this._slotSequence || 0) + 1; this._slotSequence = sequence;
    this.setData({ slotsLoading: true, error: '', slots: [] });
    try { const result = await api.call('availability', { date: this.data.selectedDate, serviceId: this.data.selectedService.id, people: this.data.people }); if (sequence === this._slotSequence) this.setData({ slots: result.slots || [] }); }
    catch (error) { if (sequence === this._slotSequence) this.setData({ error: message(error) }); }
    finally { if (sequence === this._slotSequence) this.setData({ slotsLoading: false }); }
  },
  input(event) { const field = event.currentTarget.dataset.field; if (['name', 'phone'].includes(field)) this.setData({ [field]: event.detail.value }); },
  toggleTerms() { this.setData({ accepted: !this.data.accepted }); },
  terms() { wx.navigateTo({ url: '/pages/terms/index?section=booking' }); },
  async submit() {
    if (this.data.submitting) return;
    if (!this.data.slotId) return wx.showToast({ title: '请先选择可约时段', icon: 'none' });
    if (!this.data.name.trim() || !/^1\d{10}$/.test(this.data.phone)) return wx.showToast({ title: '请填写称呼和正确手机号', icon: 'none' });
    if (!this.data.accepted) return wx.showToast({ title: '请先阅读并同意须知', icon: 'none' });
    const product = this.data.selectedProduct;
    const unit = product.id ? product.priceCents : this.data.selectedService.priceCents;
    const portions = Math.max(1, Math.ceil(this.data.people / (Number(product.coversPeople) || 1)));
    const payload = { serviceId: this.data.selectedService.id, productId: this.data.productId || '', productName: product.id ? product.name : '', unitPriceCents: typeof unit === 'number' ? unit : 0, portions, date: this.data.selectedDate, slotId: this.data.slotId, people: this.data.people, contact: { name: this.data.name.trim(), phone: this.data.phone }, acceptedTerms: true };
    const key = JSON.stringify(payload); if (key !== this._requestKey) { this._requestKey = key; this._requestId = requestId('booking'); }
    payload.requestId = this._requestId;
    this.setData({ submitting: true, error: '' });
    try { const { order } = await api.call('createBooking', payload); this._requestId = ''; this._requestKey = ''; this.setData({ accepted: false, slotId: '' }); wx.navigateTo({ url: '/pages/payment/index?id=' + encodeURIComponent(order.id) }); }
    catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ submitting: false }); }
  }
});
