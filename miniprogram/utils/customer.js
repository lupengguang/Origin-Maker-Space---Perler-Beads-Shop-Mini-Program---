// 顾客登录态：只保存在本机，同时由 api 同步到门店后台的注册客户档案。
const KEY = 'yuandian_customer_session_v1';

function read() {
  try {
    const stored = wx.getStorageSync(KEY);
    return stored && typeof stored === 'object' ? stored : null;
  } catch (_) { return null; }
}
function save(customer) {
  try { wx.setStorageSync(KEY, customer); } catch (_) {}
  return customer;
}
function clear() {
  try { wx.removeStorageSync(KEY); } catch (_) {}
}
function label(customer) {
  if (!customer) return '';
  return customer.loginType === 'phone' ? '手机号登录' : '微信登录';
}

module.exports = { KEY, read, save, clear, label };
