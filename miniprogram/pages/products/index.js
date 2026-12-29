const api = require('../../utils/api');
const { message, price } = require('../../utils/format');

Page({
  data: { isDemo: api.isDemo, loading: true, error: '', products: [], selectedId: '', selectedName: '', selectedPrice: '' },
  onLoad() { this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const { products } = await api.call('bootstrap');
      const list = (products || []).map(item => Object.assign({}, item, { priceText: price(item.priceCents), originalPriceText: price(item.originalPriceCents) }));
      const current = getApp().globalData.selectedProductId || '';
      const selected = list.find(item => item.id === current);
      this.setData({ products: list, selectedId: selected ? selected.id : '', selectedName: selected ? selected.name : '', selectedPrice: selected ? selected.priceText : '', loading: false });
      if (!list.length) this.setData({ error: '暂无可选产品，请联系门店确认' });
    } catch (error) { this.setData({ error: message(error), loading: false }); }
  },
  choose(event) {
    const product = this.data.products.find(item => item.id === event.currentTarget.dataset.id);
    if (!product) return;
    this.setData({ selectedId: product.id, selectedName: product.name, selectedPrice: product.priceText });
  },
  confirm() {
    const product = this.data.products.find(item => item.id === this.data.selectedId);
    if (!product) return wx.showToast({ title: '先挑一个产品', icon: 'none' });
    getApp().globalData.selectedProductId = product.id;
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.navigateTo({ url: '/pages/booking/index' });
  }
});
