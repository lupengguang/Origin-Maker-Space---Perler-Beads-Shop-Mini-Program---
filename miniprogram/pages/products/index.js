const api = require('../../utils/api');
const { message, price } = require('../../utils/format');
const { PRODUCT_GROUPS } = require('../../utils/catalog');

Page({
  data: { isDemo: api.isDemo, loading: true, error: '', products: [], productGroups: [], selectedId: '', selectedName: '', selectedPrice: '' },
  onLoad() { this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const { products } = await api.call('bootstrap');
      const list = (products || []).map(item => Object.assign({}, item, { priceText: price(item.priceCents) }));
      const groups = PRODUCT_GROUPS.map(group => Object.assign({}, group, { items: list.filter(item => item.group === group.key) })).filter(group => group.items.length);
      const current = getApp().globalData.selectedProductId || '';
      const selected = list.find(item => item.id === current);
      this.setData({ products: list, productGroups: groups, selectedId: selected ? selected.id : '', selectedName: selected ? selected.name : '', selectedPrice: selected ? selected.priceText : '', loading: false });
      if (!list.length) this.setData({ error: '暂无可选价目，请联系门店确认' });
    } catch (error) { this.setData({ error: message(error), loading: false }); }
  },
  choose(event) {
    const product = this.data.products.find(item => item.id === event.currentTarget.dataset.id);
    if (!product) return;
    this.setData({ selectedId: product.id, selectedName: product.name, selectedPrice: product.priceText });
  },
  confirm() {
    const product = this.data.products.find(item => item.id === this.data.selectedId);
    if (!product) return wx.showToast({ title: '先挑一个价目项', icon: 'none' });
    getApp().globalData.selectedProductId = product.id;
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.switchTab({ url: '/pages/booking/index' });
  }
});
