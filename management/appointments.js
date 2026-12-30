/* 客户预约：顾客在小程序/顾客页提交的到店预约，随 SSE 推送即时刷新。 */
const WorkshopAppointments = (() => {
  const STATUS = {
    submitted: ['待审核', 'orange'], pending: ['待确认', 'orange'], pending_review: ['待审核', 'orange'],
    pending_payment: ['待付款', 'orange'], quoted: ['已报价，待确认', 'orange'], confirmed: ['已确认', 'green'],
    paid: ['已付款', 'green'], processing: ['进行中', 'green'], ready: ['待交付', 'green'],
    completed: ['已完成', 'gray'], cancelled: ['已取消', 'gray'], expired: ['已过期', 'gray'],
    refund_requested: ['待人工退款', 'red'], refunded: ['已退款', 'gray'], refund_recorded: ['退款已核对', 'gray']
  };
  const SOURCE = { preview: '小程序预览页', customer: '顾客测试页' };
  const FILTERS = [['all', '全部预约'], ['today', '今天到店'], ['week', '未来 7 天'], ['pending', '待确认']];
  const dateCN = ms => new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10);
  const weekdayOf = date => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(Date.parse(date + 'T00:00:00+08:00') + 8 * 3600000).getUTCDay()];
  const dayDiff = date => Math.round((Date.parse(date + 'T00:00:00+08:00') - Date.parse(dateCN(Date.now()) + 'T00:00:00+08:00')) / 86400000);
  const monthDay = date => date.slice(5);
  const timeCN = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Date(date.getTime() + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
  };
  const ACTIVE = new Set(['submitted', 'pending', 'pending_review', 'pending_payment', 'quoted', 'confirmed', 'paid', 'processing', 'ready']);
  let filter = 'all';

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined && text !== '') el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function headingOf(date) {
    const diff = dayDiff(date);
    const prefix = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : diff === -1 ? '昨天' : diff < 0 ? '已过去' : '';
    return (prefix ? prefix + ' · ' : '') + monthDay(date) + ' ' + weekdayOf(date);
  }
  function bookable(order) {
    const date = order.date;
    if (!date) return false;
    const diff = dayDiff(date);
    if (filter === 'today') return diff === 0;
    if (filter === 'week') return diff >= 0 && diff < 7;
    if (filter === 'pending') return ['submitted', 'pending_review', 'pending_payment', 'quoted'].includes(order.status);
    return true;
  }

  function card(order) {
    const item = node('article', '', 'ap-card');
    const head = node('div', '', 'ap-card-head');
    const when = node('div', '', 'ap-when');
    when.append(node('strong', order.start && order.end ? order.start + '–' + order.end : (order.start || '待定')), node('span', headingOf(order.date)));
    const info = STATUS[order.status] || [order.status || '待处理', 'gray'];
    const badge = node('span', info[0], 'badge ' + info[1]);
    head.append(when, badge);

    const body = node('div', '', 'ap-body');
    const title = node('strong', order.serviceName || '到店体验', 'ap-service');
    body.append(title);
    const contact = node('div', '', 'ap-contact');
    const name = node('span', order.contact?.name || '未填写称呼', 'ap-name');
    contact.append(name);
    if (order.contact?.phone) {
      const phone = node('a', order.contact.phone, 'ap-phone');
      phone.href = 'tel:' + order.contact.phone;
      contact.append(node('span', ' · ', 'ap-dot'), phone);
    }
    contact.append(node('span', ' · ' + (order.people || 1) + ' 人', 'ap-people'));
    body.append(contact);

    const meta = node('div', '', 'ap-meta');
    meta.append(node('span', '单号 ' + order.id), node('span', SOURCE[order.source] || '小程序提交'));
    if (order.createdAt) meta.append(node('span', '提交于 ' + timeCN(order.createdAt)));
    body.append(meta);
    item.append(head, body);
    return item;
  }

  function render(root, { orders, updatedAt }) {
    root.replaceChildren();
    const bookings = (orders || []).filter(order => order.type === 'booking' && order.date);
    const today = bookings.filter(order => dayDiff(order.date) === 0 && ACTIVE.has(order.status));
    const upcoming = bookings.filter(order => { const diff = dayDiff(order.date); return diff > 0 && diff < 7 && ACTIVE.has(order.status); });
    const pending = bookings.filter(order => ['submitted', 'pending_review', 'pending_payment', 'quoted'].includes(order.status));
    const people = today.reduce((sum, order) => sum + (Number(order.people) || 0), 0);

    const head = node('div', '', 'ap-heading');
    const metrics = node('div', '', 'ap-metrics');
    const metric = (label, value, tone) => {
      const box = node('div', 'ap-metric' + (tone ? ' ' + tone : ''));
      box.append(node('span', label), node('strong', String(value)));
      return box;
    };
    metrics.append(metric('今天到店人数', people, 'is-green'), metric('今天预约单数', today.length), metric('未来 7 天', upcoming.length), metric('待确认', pending.length, pending.length ? 'is-orange' : ''));
    const live = node('span', '实时同步 · 更新于 ' + timeCN(updatedAt || Date.now()), 'ap-live');
    head.append(metrics, live);

    const tabs = node('div', '', 'ap-filters');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '预约筛选');
    for (const [id, label] of FILTERS) {
      const tab = node('button', label, 'ap-filter' + (filter === id ? ' is-active' : ''));
      tab.type = 'button';
      tab.setAttribute('aria-pressed', String(filter === id));
      tab.addEventListener('click', () => { filter = id; render(root, { orders, updatedAt }); });
      tabs.append(tab);
    }

    const list = node('div', '', 'ap-list');
    const shown = bookings.filter(bookable).sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
    if (!shown.length) {
      list.append(node('div', filter === 'all' ? '还没有顾客预约。顾客在小程序或顾客测试页提交后，这里会立即出现。' : '当前筛选下没有预约。', 'empty-state'));
    }
    let lastDate = '';
    for (const order of shown) {
      if (order.date !== lastDate) {
        const group = node('h3', headingOf(order.date), 'ap-group');
        if (dayDiff(order.date) === 0) group.classList.add('is-today');
        list.append(group);
        lastDate = order.date;
      }
      list.append(card(order));
    }
    root.append(head, tabs, list);
  }

  return { render };
})();
if (typeof window !== 'undefined') window.WorkshopAppointments = WorkshopAppointments;
if (typeof module !== 'undefined' && module.exports) module.exports = WorkshopAppointments;
