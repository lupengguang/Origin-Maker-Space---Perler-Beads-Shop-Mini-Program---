const STATUS = {
  submitted: ['待店员审核', 'muted'], pending_review: ['待店员审核', 'muted'],
  quoted: ['已报价，待确认', 'coral'], pending_payment: ['待付款', 'coral'],
  pending: ['待确认', 'coral'], confirmed: ['已确认', 'teal'], paid: ['已付款', 'teal'],
  processing: ['制作中', 'teal'], ready: ['待领取 / 交付', 'teal'],
  completed: ['已完成', 'muted'], cancelled: ['已取消', 'muted'],
  expired: ['已过期', 'muted'], refunded: ['已退款', 'muted'], refund_requested: ['待人工退款', 'coral'], payment_exception: ['付款异常，待核实', 'coral'], refund_recorded: ['退款已人工核对', 'muted']
};
function money(cents) { return typeof cents === 'number' && Number.isFinite(cents) ? (cents / 100).toFixed(cents % 100 ? 2 : 0) : '待确认'; }
function price(cents) { return typeof cents === 'number' && Number.isFinite(cents) ? String(Number((cents / 100).toFixed(2))) : '待确认'; }
function dateString(date) { const value = date === undefined ? new Date() : new Date(date); return new Date(value.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); }
function dates(count) { const beijingNow = new Date(Date.now() + 8 * 60 * 60 * 1000); const firstDay = Date.UTC(beijingNow.getUTCFullYear(), beijingNow.getUTCMonth(), beijingNow.getUTCDate()); return Array.from({ length: count || 14 }, (_, i) => { const d = new Date(firstDay + i * 86400000); return { value: d.toISOString().slice(0, 10), day: String(d.getUTCDate()).padStart(2, '0'), month: d.getUTCMonth() + 1, week: i === 0 ? '今天' : i === 1 ? '明天' : '周' + '日一二三四五六'[d.getUTCDay()] }; }); }
function displayTime(value) { const parsed = new Date(value); if (Number.isNaN(parsed.getTime())) return ''; const china = new Date(parsed.getTime() + 8 * 60 * 60 * 1000); return china.toISOString().slice(0, 16).replace('T', ' '); }
function formatOrder(order) {
  const status = STATUS[order.status] || [order.statusLabel || '待处理', 'muted'];
  const labels = { booking: '到店体验', print: '3D 打印加工', laser: '激光加工', group: '团建 / 学校活动' };
  const amount = typeof order.quoteCents === 'number' ? order.quoteCents : order.amountCents;
  const paymentExceptionText = order.paymentException ? (typeof order.paymentException === 'string' ? order.paymentException : order.paymentException.message || order.paymentException.reason || '已收到付款异常记录，需店员核实付款与退款情况') : '';
  const canRequestRefund = ['confirmed', 'paid', 'processing', 'ready'].includes(order.status) && order.paidCents > 0;
  return Object.assign({}, order, { statusLabel: status[0], statusTone: status[1], typeLabel: labels[order.type] || '订单', title: order.serviceName || labels[order.type] || '造物订单', amountText: money(amount), hasAmount: typeof amount === 'number', paidText: money(order.paidCents), dateText: order.date ? order.date + ' ' + (order.start || '') + (order.end ? '–' + order.end : '') : '具体安排待店员确认', createdText: order.createdAt ? displayTime(order.createdAt) : '', paymentExceptionText, canRequestRefund, canCancel: canRequestRefund || ['submitted', 'pending_review', 'quoted', 'pending_payment', 'pending'].indexOf(order.status) > -1, canPay: ['pending_payment', 'quoted'].indexOf(order.status) > -1 && typeof amount === 'number' && !order.paymentCheckPending && !order.paymentException });
}
function requestId(prefix) { return (prefix || 'req') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
function message(error) { return error && (error.message || error.errMsg) || '操作未完成，请稍后重试'; }
module.exports = { money, price, dateString, dates, formatOrder, requestId, message, STATUS };
