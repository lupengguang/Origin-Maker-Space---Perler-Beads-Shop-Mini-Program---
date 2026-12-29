const api = require('../../utils/api');
const { message, requestId } = require('../../utils/format');
const TYPES = [ { id: 'print', name: '3D 打印', mark: '◇', hint: '模型先审核，切片后确认报价和交期。' }, { id: 'laser', name: '激光加工', mark: '✴', hint: '先确认文件、材料成分与厚度，再安排制作。' }, { id: 'group', name: '团建 / 学校', mark: '✳', hint: '把人数和想法告诉我们，一起安排活动方案。' } ];
Page({
  data: { isDemo: api.isDemo, types: TYPES, type: 'print', selectedType: TYPES[0], name: '', phone: '', dimensions: '', material: '', quantity: '', desiredDate: '', organization: '', headcount: '', budget: '', invoice: '', requirements: '', files: [], accepted: false, submitting: false, error: '' },
  onLoad(options) { this.setType(options.type || 'print'); },
  setType(type) { const selectedType = TYPES.find(item => item.id === type) || TYPES[0]; this.setData({ type: selectedType.id, selectedType, error: '' }); },
  chooseType(event) { this.setType(event.currentTarget.dataset.type); },
  input(event) { const field = event.currentTarget.dataset.field; if (['name','phone','dimensions','material','quantity','desiredDate','organization','headcount','budget','invoice','requirements'].includes(field)) this.setData({ [field]: event.detail.value }); },
  async chooseFiles() {
    if (!api.isDemo) return wx.showModal({ title: '文件上传待开放', content: '当前版本尚未接入经过权限控制的云文件上传。你可以先提交文字需求，店员确认安全的文件提交方式后再补充。请勿在需求中填写公开下载链接或敏感内容。', showCancel: false });
    const remaining = 3 - this.data.files.length;
    if (!remaining) return wx.showToast({ title: '演示最多选择 3 个文件', icon: 'none' });
    wx.chooseMessageFile({ count: remaining, type: 'file', success: result => { const chosen = (result.tempFiles || []).map(file => ({ name: file.name, size: file.size, sizeText: file.size > 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.ceil(file.size / 1024) + ' KB', demoOnly: true })); this.setData({ files: this.data.files.concat(chosen) }); }, fail: error => { if (!String(error.errMsg || '').includes('cancel')) wx.showToast({ title: '未能选择文件，请稍后重试', icon: 'none' }); } });
  },
  removeFile(event) { this.setData({ files: this.data.files.filter((_, index) => index !== Number(event.currentTarget.dataset.index)) }); },
  toggleTerms() { this.setData({ accepted: !this.data.accepted }); },
  terms() { wx.navigateTo({ url: '/pages/terms/index?section=inquiry' }); },
  async submit() {
    if (this.data.submitting) return;
    if (!this.data.name.trim() || !/^1\d{10}$/.test(this.data.phone)) return wx.showToast({ title: '请填写称呼和正确手机号', icon: 'none' });
    if (!this.data.requirements.trim()) return wx.showToast({ title: '请描述想做的作品或活动', icon: 'none' });
    if (!this.data.accepted) return wx.showToast({ title: '请先阅读并同意须知', icon: 'none' });
    const d = this.data;
    const info = d.type === 'group' ? [ ['单位 / 团队', d.organization], ['预计人数', d.headcount], ['预算范围', d.budget], ['采购 / 开票要求', d.invoice] ] : [ ['成品尺寸 / 单位', d.dimensions], ['材料 / 颜色 / 厚度', d.material], ['制作数量', d.quantity] ];
    info.push(['期望日期 / 是否可调整', d.desiredDate]);
    const requirements = info.filter(pair => pair[1].trim()).map(pair => pair[0] + '：' + pair[1].trim()).concat(['需求详情：' + d.requirements.trim()]).join('\n');
    const payload = { type: d.type, contact: { name: d.name.trim(), phone: d.phone }, requirements, files: api.isDemo ? d.files : [], acceptedTerms: true };
    const key = JSON.stringify(payload); if (key !== this._requestKey) { this._requestKey = key; this._requestId = requestId('inquiry'); } payload.requestId = this._requestId;
    this.setData({ submitting: true, error: '' });
    try { const { order } = await api.call('createInquiry', payload); this._requestKey = ''; this._requestId = ''; this.setData({ accepted: false }); wx.redirectTo({ url: '/pages/order-detail/index?id=' + encodeURIComponent(order.id) }); }
    catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ submitting: false }); }
  }
});
