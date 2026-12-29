const statuses = [
  { id: 'all', name: '全部进度' },
  { id: 'pay', name: '待付款', values: ['pending_payment', 'quoted'] },
  { id: 'active', name: '进行中', values: ['pending', 'submitted', 'pending_review', 'confirmed', 'paid', 'processing', 'ready'] },
  { id: 'complete', name: '已完成', values: ['completed'] },
  { id: 'after', name: '售后', values: ['refund_requested', 'payment_exception', 'refunded', 'refund_recorded'] }
];

function matchesStatus(order, filter) {
  const selected = statuses.find(item => item.id === filter);
  return !selected || !selected.values || selected.values.includes(order.status);
}
module.exports = { statuses, matchesStatus };
