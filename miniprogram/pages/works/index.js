const api = require('../../utils/api');
const { message } = require('../../utils/format');
const ui = require('../../utils/maker-ui');

function blankWork() { return { id: '', title: '', category: 'bead', notes: '', stage: 'idea', pixels: ui.EMPTY_PIXELS, templateId: '', hasPhoto: false }; }

Page({
  data: { isDemo: api.isDemo, loading: true, busy: false, error: '', center: { works: [], favorites: [], workViews: [] }, categories: ui.CATEGORIES, stages: ui.STAGES, palette: ui.PALETTE, categoryFilter: 'all', visibleWorks: [], editing: false, saved: false, editor: blankWork(), editorCells: ui.pixelsToCells(ui.EMPTY_PIXELS), selectedColor: '1', paintedCount: 0, fromOrder: false },
  onLoad(options) { this._initialOptions = options || {}; this._initialHandled = false; },
  onShow() { this.load(); },
  async load() {
    const generation = (this._loadGeneration || 0) + 1; this._loadGeneration = generation;
    this.setData({ loading: true, error: '' });
    try {
      const center = await api.call('makerCenter');
      if (generation !== this._loadGeneration) return;
      this.applyCenter(center);
      if (!this._initialHandled) { await this.openInitial(); this._initialHandled = true; }
      else if (this.data.editing && this.data.saved) {
        const saved = this.data.center.works.find(work => work.id === this.data.editor.id);
        if (saved) this.setData({ editor: Object.assign({}, this.data.editor, { hasPhoto: !!saved.hasPhoto }) });
      }
    } catch (error) { this.setData({ error: message(error) }); }
    finally { if (generation === this._loadGeneration) this.setData({ loading: false }); }
  },
  applyCenter(raw) { this.setData({ center: ui.centerView(raw) }); this.filterWorks(); },
  async openInitial() {
    const options = this._initialOptions || {};
    if (options.fromOrder) {
      const { order } = await api.call('getOrder', { id: options.fromOrder });
      if (!order || !order.id) throw new Error('没有找到这笔订单，请回订单页重试');
      const id = ui.orderWorkId(order.id);
      const existing = this.data.center.works.find(work => work.id === id);
      if (existing) { this.openEditor(existing, true, true); wx.showToast({ title: '已打开这笔订单的作品', icon: 'none' }); return; }
      if (this.data.center.works.length >= 50) throw new Error('手账已满 50 件，请整理后再记录新作品');
      const hint = String(order.serviceId || '') + ' ' + String(order.serviceName || '');
      const category = order.type === 'laser' || /laser|激光/.test(hint) ? 'laser' : order.type === 'print' || /print|打印/.test(hint) ? 'print' : 'bead';
      const title = order.serviceName || (category === 'laser' ? '我的激光造物' : category === 'print' ? '我的 3D 打印作品' : '我的拼豆作品');
      this.openEditor(Object.assign(blankWork(), { id, title: title.slice(0, 40), category, notes: '来自我的订单：' + order.id + '\n先记下这次体验的灵感与制作过程。' }), false, true);
      return;
    }
    if (options.id) {
      const work = this.data.center.works.find(item => item.id === options.id);
      if (!work) throw new Error('这件作品已不存在，请返回手账查看其他作品');
      this.openEditor(work, true, false); return;
    }
    if (options.template) {
      if (!this.data.center.joinedAt) throw new Error('请先主动开通免费会员，再从模板创建作品');
      const template = ui.templateById(options.template);
      if (!template) throw new Error('没有找到这个模板，请返回会员页重新选择');
      if (this.data.center.works.length >= 50) throw new Error('手账已满 50 件，请整理后再使用模板');
      this.openEditor(Object.assign(blankWork(), { id: ui.createWorkId(), title: template.title || template.name, category: template.category, notes: template.notes, pixels: template.pixels, templateId: template.id }), false, false);
      return;
    }
    if (options.new === '1') this.newWork();
  },
  chooseFilter(event) { this.setData({ categoryFilter: event.currentTarget.dataset.id }); this.filterWorks(); },
  filterWorks() { this.setData({ visibleWorks: this.data.center.workViews.filter(work => this.data.categoryFilter === 'all' || work.category === this.data.categoryFilter) }); },
  newWork() {
    if (this.data.loading && !this.data.center.workViews) return;
    if (this.data.center.works.length >= 50) return wx.showToast({ title: '手账最多保存 50 件作品', icon: 'none' });
    this.openEditor(Object.assign(blankWork(), { id: ui.createWorkId() }), false, false);
  },
  editWork(event) { const work = this.data.center.works.find(item => item.id === event.currentTarget.dataset.id); if (work) this.openEditor(work, true, false); },
  openEditor(work, saved, fromOrder) {
    const editor = Object.assign(blankWork(), work);
    this._dirty = false;
    this.setData({ editing: true, saved: !!saved, editor, fromOrder: !!fromOrder, editorCells: ui.pixelsToCells(editor.pixels), paintedCount: editor.pixels.replace(/0/g, '').length, selectedColor: '1', error: '' });
  },
  input(event) {
    if (this.data.busy) return;
    const field = event.currentTarget.dataset.field;
    if (!['title', 'notes'].includes(field)) return;
    this._dirty = true; this.setData({ editor: Object.assign({}, this.data.editor, { [field]: event.detail.value }) });
  },
  chooseCategory(event) {
    if (this.data.busy) return;
    const category = event.currentTarget.dataset.id;
    if (!ui.CATEGORIES.some(item => item.id === category)) return;
    const template = this.data.editor.templateId && ui.templateById(this.data.editor.templateId);
    const editor = Object.assign({}, this.data.editor, { category });
    if (template && template.category !== category) editor.templateId = '';
    this._dirty = true; this.setData({ editor });
  },
  chooseStage(event) { if (!this.data.busy) { this._dirty = true; this.setData({ editor: Object.assign({}, this.data.editor, { stage: event.currentTarget.dataset.id }) }); } },
  chooseColor(event) { this.setData({ selectedColor: String(event.currentTarget.dataset.color) }); },
  paint(event) {
    if (this.data.busy) return;
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index > 63) return;
    const previous = this.data.editor.pixels;
    const pixels = previous.slice(0, index) + this.data.selectedColor + previous.slice(index + 1);
    this._dirty = true;
    this.setData({ editor: Object.assign({}, this.data.editor, { pixels }), editorCells: ui.pixelsToCells(pixels), paintedCount: pixels.replace(/0/g, '').length });
  },
  clearCanvas() {
    if (this.data.busy || !this.data.paintedCount) return;
    wx.showModal({ title: '清空这张小画板？', content: '只清空画板，作品标题和笔记会保留。保存后才更新手账。', confirmText: '清空画板', success: result => { if (result.confirm) { this._dirty = true; this.setData({ editor: Object.assign({}, this.data.editor, { pixels: ui.EMPTY_PIXELS }), editorCells: ui.pixelsToCells(ui.EMPTY_PIXELS), paintedCount: 0 }); } } });
  },
  async save() {
    if (this.data.busy) return false;
    const editor = this.data.editor;
    const title = editor.title.trim();
    if (!title || title.length > 40) { wx.showToast({ title: '作品标题请填 1–40 个字', icon: 'none' }); return false; }
    if (editor.notes.length > 1000) { wx.showToast({ title: '笔记最多 1000 个字', icon: 'none' }); return false; }
    const payload = { id: editor.id, title, category: editor.category, notes: editor.notes, stage: editor.stage, pixels: editor.pixels };
    if (editor.templateId) payload.templateId = editor.templateId;
    this.setData({ busy: true, error: '' });
    try {
      const result = await api.call('saveWork', payload); this.applyCenter(result);
      const saved = this.data.center.works.find(work => work.id === editor.id);
      if (!saved) throw new Error('保存结果尚未返回，请稍后刷新确认');
      this.openEditor(saved, true, this.data.fromOrder);
      wx.showToast({ title: '已保存到我的手账', icon: 'success' });
      return true;
    } catch (error) { this.setData({ error: message(error) }); return false; }
    finally { this.setData({ busy: false }); }
  },
  cancelEdit() {
    if (this.data.busy) return;
    const close = () => { this._dirty = false; this.setData({ editing: false, error: '', fromOrder: false }); };
    if (!this._dirty) return close();
    wx.showModal({ title: '先不保存这些修改？', content: '未保存的内容会舍弃；手账中已保存的版本会保留。', confirmText: '舍弃修改', success: result => { if (result.confirm) close(); } });
  },
  deleteWork() {
    if (this.data.busy || !this.data.saved) return;
    const id = this.data.editor.id;
    wx.showModal({ title: '删除这件私有作品？', content: '作品、笔记和作品照片将一起删除，无法恢复。订单和收藏模板不受影响。', confirmText: '确认删除', confirmColor: '#ad6650', success: async result => {
      if (!result.confirm) return;
      this.setData({ busy: true, error: '' });
      try { this.applyCenter(await api.call('deleteWork', { id })); this._dirty = false; this.setData({ editing: false, saved: false, editor: blankWork(), fromOrder: false }); wx.showToast({ title: '作品已删除', icon: 'none' }); }
      catch (error) { this.setData({ error: message(error) }); }
      finally { this.setData({ busy: false }); }
    } });
  },
  photo() { if (this.data.saved && !this.data.busy) wx.navigateTo({ url: '/pages/work-photo/index?id=' + encodeURIComponent(this.data.editor.id) }); },
  exportCard() {
    if (!this.data.saved || this.data.busy) return;
    if (!this.data.center.joinedAt) return wx.navigateTo({ url: '/pages/membership/index' });
    const open = () => wx.navigateTo({ url: '/pages/work-card/index?id=' + encodeURIComponent(this.data.editor.id) });
    if (!this._dirty) return open();
    wx.showModal({ title: '先保存最新修改？', content: '作品卡读取的是已保存版本。保存成功后，再进入作品卡导出页。', confirmText: '保存并导出', success: async result => { if (result.confirm && await this.save()) open(); } });
  },
  templates() { wx.navigateTo({ url: '/pages/membership/index' }); }
});
