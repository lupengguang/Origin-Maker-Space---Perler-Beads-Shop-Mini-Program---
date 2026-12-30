const api = require('../../utils/api');
const customer = require('../../utils/customer');
const { message } = require('../../utils/format');

function suffix() { return Math.random().toString(36).slice(2, 8); }

Page({
  data: { isDemo: api.isDemo, mode: 'wechat', phone: '', code: '', name: '', sending: false, countdown: 0, busy: false, error: '' },
  onLoad(options) { if (options && options.mode === 'phone') this.setData({ mode: 'phone' }); },
  onUnload() { if (this._timer) clearInterval(this._timer); },
  switchMode(event) { const mode = event.currentTarget.dataset.mode; if (mode === 'wechat' || mode === 'phone') this.setData({ mode, error: '' }); },
  inputPhone(event) { this.setData({ phone: String(event.detail.value || '').slice(0, 11) }); },
  inputCode(event) { this.setData({ code: String(event.detail.value || '').slice(0, 6) }); },
  inputName(event) { this.setData({ name: String(event.detail.value || '').slice(0, 20) }); },
  async sendCode() {
    if (this.data.sending || this.data.countdown) return;
    if (!/^1\d{10}$/.test(this.data.phone)) return wx.showToast({ title: '请填写 11 位手机号', icon: 'none' });
    this.setData({ sending: true, error: '' });
    try {
      await api.call('sendLoginCode', { phone: this.data.phone });
      wx.showModal({ title: '演示验证码', content: '演示环境验证码固定为 123456，正式上线后会发送真实短信。', showCancel: false });
      this.startCountdown();
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ sending: false }); }
  },
  startCountdown() {
    if (this._timer) clearInterval(this._timer);
    this.setData({ countdown: 60 });
    this._timer = setInterval(() => {
      const next = this.data.countdown - 1;
      if (next <= 0) { clearInterval(this._timer); this._timer = null; this.setData({ countdown: 0 }); return; }
      this.setData({ countdown: next });
    }, 1000);
  },
  async wechatLogin() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await api.call('customerLogin', { loginType: 'wechat', openid: 'wx_demo_' + suffix(), name: this.data.name.trim() || '微信用户' });
      this.finish(result.customer);
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  },
  async phoneLogin() {
    if (this.data.busy) return;
    if (!/^1\d{10}$/.test(this.data.phone)) return wx.showToast({ title: '请填写 11 位手机号', icon: 'none' });
    if (!/^\d{6}$/.test(this.data.code)) return wx.showToast({ title: '请填写 6 位验证码', icon: 'none' });
    this.setData({ busy: true, error: '' });
    try {
      const result = await api.call('customerLogin', { loginType: 'phone', phone: this.data.phone, code: this.data.code, name: this.data.name.trim() });
      this.finish(result.customer);
    } catch (error) { this.setData({ error: message(error) }); }
    finally { this.setData({ busy: false }); }
  },
  finish(profile) {
    customer.save(profile);
    getApp().globalData.customer = profile;
    wx.showToast({ title: '登录成功', icon: 'success' });
    setTimeout(() => wx.switchTab({ url: '/pages/home/index' }), 600);
  },
  terms() { wx.navigateTo({ url: '/pages/terms/index' }); }
});
