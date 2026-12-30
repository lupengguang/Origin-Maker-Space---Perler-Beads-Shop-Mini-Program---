(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const STATUS = {
    submitted: ['待审核', 'orange'], pending: ['待确认', 'orange'], pending_review: ['待审核', 'orange'],
    pending_payment: ['待付款', 'orange'], quoted: ['已报价，待确认', 'orange'], confirmed: ['已确认', 'green'], paid: ['已付款', 'green'],
    processing: ['制作中', 'green'], ready: ['待领取 / 交付', 'green'], completed: ['已完成', 'gray'], cancelled: ['已取消', 'gray'],
    expired: ['已过期', 'gray'], refund_requested: ['待人工退款', 'red'], payment_exception: ['付款异常，待核实', 'red'],
    refunded: ['已退款', 'gray'], refund_recorded: ['退款已人工核对', 'gray']
  };
  const TYPES = { booking: '到店体验', print: '3D 打印加工', laser: '激光加工', group: '团建 / 学校活动' };
  // These are the allowed shop transitions. The server validates them again.
  const NEXT = { submitted: ['confirmed', 'cancelled'], quoted: ['confirmed', 'cancelled'], pending_payment: ['cancelled'], confirmed: ['processing', 'completed', 'cancelled'], processing: ['ready', 'completed', 'cancelled'], ready: ['completed', 'cancelled'] };
  const NEXT_LABEL = { confirmed: '确认接单', processing: '开始体验 / 制作', ready: '制作完成，待交付', completed: '完成交付', cancelled: '取消订单' };
  const VIEW_INFO = {
    overview: ['今日总览', '查看今天的到店安排和需要处理的订单。'],
    orders: ['全部订单', '集中处理体验预约、加工询价与团建活动。'],
    appointments: ['客户预约', '顾客提交的到店预约，实时同步，按日期排列。'],
    board: ['制作看板', '从接单到交付，用一张看板跟进每笔订单。'],
    seats: ['座位排期', '按日期查看全店余位，管理线下预约与人工占位。'],
    equipment: ['设备排期', '按物理设备核对任务、工艺和操作员。'],
    staff: ['排班表', '按周安排同事的班次，查看每天在店的人。'],
    inventory: ['物料库存', '记录物料出入库，库存低于安全线时提醒补货。'],
    customers: ['注册客户', '顾客用微信或手机号登录后自动建立档案，登录即同步。']
  };
  const state = { user: null, mode: '', view: 'overview', bootstrap: null, orders: [], blocks: [], slots: [], seatDate: '', selectedOrder: null, detailVersion: 0, generation: 0, seatVersion: 0, orderVersion: 0, pending: new Set(), loadedAt: null, csrfToken: '' };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function chinaDate(value) {
    const date = value === undefined ? new Date() : new Date(value);
    return Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  }
  function timeLabel(value, full) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return '—';
    const text = new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
    return full ? text : text.slice(11);
  }
  function price(value) { return Number.isSafeInteger(value) && value >= 0 ? '¥' + (value / 100).toFixed(value % 100 ? 2 : 0) : '待报价'; }
  function total(order) { return order.type === 'booking' ? order.amountCents : order.quoteCents; }
  function title(order) { return order.serviceName || TYPES[order.type] || '门店订单'; }
  function statusBadge(status) { const info = STATUS[status] || [status || '待处理', 'gray']; return element('span', info[0], 'badge ' + info[1]); }
  function orderDate(order) { return order.type === 'booking' ? order.date || '' : chinaDate(order.createdAt); }
  function orderTime(order) { return order.type === 'booking' ? [order.date, order.start && order.end ? order.start + '–' + order.end : order.start].filter(Boolean).join(' ') : timeLabel(order.createdAt, true); }
  function button(text, className, action) { const node = element('button', text, className || 'button button-white'); node.type = 'button'; if (action) node.addEventListener('click', action); return node; }
  function empty(text) { return element('div', text, 'empty-state'); }
  function setStatus(id, text, error) { const node = $(id); node.textContent = text || ''; node.classList.toggle('error', !!error); node.classList.toggle('success', !!text && !error); }
  function toast(text, error) { const node = element('div', text, 'toast' + (error ? ' error' : '')); $('toast-region').append(node); setTimeout(() => node.remove(), 4500); }
  function showError(error, target) {
    const message = error && error.message || '操作未完成，请稍后重试';
    if (target) setStatus(target, message, true);
    else { $('global-error-text').textContent = message; $('global-error').hidden = false; }
  }
  function clearError() { $('global-error').hidden = true; $('global-error-text').textContent = ''; }

  async function request(path, payload) {
    const options = { method: payload === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', headers: {} };
    if (payload !== undefined) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(payload); if (state.csrfToken) options.headers['X-CSRF-Token'] = state.csrfToken; }
    let response;
    try { response = await fetch(path, options); }
    catch (_) { const error = new Error('无法连接管理服务。若刚提交操作，请先刷新核对结果，避免重复提交。'); error.code = 'NETWORK_ERROR'; throw error; }
    let body;
    try { body = await response.json(); }
    catch (_) { throw new Error('服务返回格式异常，请检查本地管理服务后重试。'); }
    if (!response.ok || body && body.ok === false) {
      const error = new Error(body && body.error && body.error.message || body && body.message || '请求未完成，请稍后重试');
      error.code = body && body.error && body.error.code || String(response.status);
      if (response.status === 401 && state.user) { clearSession(); setStatus('session-status', '登录已失效，请重新登录。', true); }
      throw error;
    }
    return body;
  }
  async function call(action, payload) {
    const result = await request('/api/action', { action, payload: payload || {} });
    if (!result || result.ok !== true) throw new Error('服务未返回操作结果，请刷新核对。');
    return result.data;
  }
  async function busy(key, nodes, operation) {
    if (state.pending.has(key)) return;
    state.pending.add(key);
    const controls = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
    const previous = controls.map(node => ({ node, disabled: node.disabled }));
    controls.forEach(node => { node.disabled = true; node.setAttribute('aria-busy', 'true'); });
    try { return await operation(); }
    finally { state.pending.delete(key); previous.forEach(({ node, disabled }) => { if (node.isConnected) { node.disabled = disabled; node.removeAttribute('aria-busy'); } }); updateBlockEligibility(); }
  }

  let liveSource = null;
  function stopLive() { if (liveSource) { liveSource.close(); liveSource = null; } }
  function startLive() {
    stopLive();
    if (typeof window.EventSource !== 'function') return;
    liveSource = new EventSource('/api/stream');
    liveSource.addEventListener('orders', () => {
      if (!state.user || document.visibilityState !== 'visible' || state.pending.size) return;
      loadData().then(() => { if (state.user) $('last-updated').textContent = '实时同步于 ' + timeLabel(Date.now(), true) + '（北京）'; });
    });
    liveSource.addEventListener('customers', () => {
      if (!state.user || document.visibilityState !== 'visible') return;
      if (state.view === 'customers') loadCustomers();
      else if ($('nav-customer-count')) call('adminCustomers').then(data => { if (state.user) $('nav-customer-count').textContent = String((data.customers || []).length); }).catch(() => {});
    });
  }

  function clearSession() {
    stopLive();
    state.generation++; state.seatVersion++; state.user = null; state.orders = []; state.blocks = []; state.slots = []; state.selectedOrder = null; state.bootstrap = null;
    if ($('order-dialog').open) $('order-dialog').close();
    if ($('confirm-dialog').open) $('confirm-cancel').click();
    if ($('quick-dialog').open) $('quick-dialog').close();
    window.OrderBoard?.destroy($('board-root'));
    $('flow-stages').replaceChildren();
    $('workspace').hidden = true; $('login-screen').hidden = false; $('password').value = '';
    $('login-submit').disabled = !state.mode;
    $('demo-login').hidden = state.mode !== 'demo';
  }
  async function session() {
    $('session-retry').hidden = true; $('login-submit').disabled = true;
    try {
      const data = await request('/api/session');
      state.mode = data.mode === 'demo' ? 'demo' : data.mode === 'cloud' ? 'cloud' : '';
      state.csrfToken = data.csrfToken || '';
      if (!state.mode) throw new Error('运行模式尚未配置，请联系门店运营者。');
      $('demo-login').hidden = state.mode !== 'demo';
      if (!data.user) { clearSession(); setStatus('session-status', state.mode === 'demo' ? '当前为本机演示，可选择演示账号进入。' : '正式管理连接，请使用个人门店账号。', false); return; }
      state.user = data.user;
      $('login-screen').hidden = true; $('workspace').hidden = false;
      $('user-name').textContent = state.user.name || '门店同事';
      $('user-role').textContent = state.user.role === 'owner' ? '店主账号' : '店员账号';
      $('user-avatar').textContent = Array.from(state.user.name || '原')[0];
      $('mode-badge').textContent = state.mode === 'demo' ? '本机演示 · 不收款' : '正式管理连接';
      $('mode-badge').classList.toggle('cloud', state.mode === 'cloud');
      const customerLink = $('customer-test-link');
      if (state.mode === 'demo' && !customerLink) { const link = element('a', '打开顾客测试页', 'customer-test-link'); link.id = 'customer-test-link'; link.href = '/customer'; link.target = '_blank'; link.rel = 'noopener'; $('mode-badge').insertAdjacentElement('afterend', link); }
      else if (customerLink) customerLink.hidden = state.mode !== 'demo';
      setStatus('session-status', '', false);
      await loadData();
      const initialView = location.hash.slice(1);
      setView(VIEW_INFO[initialView] ? initialView : 'overview', false);
      startLive();
    } catch (error) { clearSession(); setStatus('session-status', error.message, true); $('session-retry').hidden = false; }
    finally { if (!state.user) $('login-submit').disabled = !state.mode; }
  }
  async function login(event) {
    event.preventDefault();
    const username = $('username').value.trim(), password = $('password').value;
    if (!username || !password) return setStatus('session-status', '请填写账号和密码。', true);
    await busy('login', $('login-submit'), async () => {
      setStatus('session-status', '正在登录…', false);
      try { await request('/api/login', { username, password }); $('password').value = ''; await session(); }
      catch (error) { setStatus('session-status', error.message, true); }
    });
  }
  async function demoLogin(role, control) {
    await busy('login', Array.from(document.querySelectorAll('[data-demo-role]')).concat($('login-submit')), async () => {
      setStatus('session-status', '正在进入演示工作台…', false);
      try { await request('/api/demo-login', { role }); await session(); }
      catch (error) { setStatus('session-status', error.message, true); }
    });
  }
  async function logout() {
    await busy('logout', $('logout'), async () => {
      try { await request('/api/logout', {}); clearSession(); setStatus('session-status', '已退出，请使用自己的账号登录。', false); }
      catch (error) { showError(error); }
    });
  }

  function updateSnapshot() {
    state.loadedAt = Date.now();
    $('last-updated').textContent = '读取于 ' + timeLabel(state.loadedAt, true) + '（北京）';
    $('nav-order-count').textContent = String(state.orders.length);
    $('orders-count').textContent = String(state.orders.length);
    const dates = state.orders.map(order => chinaDate(order.createdAt)).filter(Boolean).sort();
    const range = dates.length ? dates[0] + (dates[0] === dates[dates.length - 1] ? '' : ' — ' + dates[dates.length - 1]) : '暂无记录';
    $('orders-range').textContent = '提交日期：' + range;
    $('overview-scope').textContent = '已载入最近 ' + state.orders.length + ' 条订单（最多 100 条），提交日期 ' + range + '；不是全部历史营业报表。';
  }
  function acceptOrders(data) {
    if (!data || !Array.isArray(data.orders) || !Array.isArray(data.blocks)) throw new Error('订单或占位数据格式异常，请稍后重试。');
    state.orders = data.orders.slice(0, 100); state.blocks = data.blocks.slice(0, 100);
    updateSnapshot(); renderOverview(); renderOrders(); renderBlocks(); renderBoard(); renderAppointments();
  }
  async function loadData() {
    if (!state.user) return;
    const generation = state.generation, version = ++state.orderVersion;
    clearError();
    try {
      const results = await Promise.all([call('bootstrap'), call('adminList')]);
      if (generation !== state.generation || version !== state.orderVersion || !state.user) return;
      state.bootstrap = results[0]; acceptOrders(results[1]);
    } catch (error) { if (state.user) showError(error); }
  }
  async function refresh() {
    await busy('refresh', $('refresh'), async () => {
      if (state.view === 'equipment') return mountEquipment();
      if (state.view === 'staff') return mountStaff();
      if (state.view === 'inventory') return mountInventory();
      await loadData();
      if (state.view === 'seats') await refreshSeats({ includeList: false });
    });
  }
  function setView(name, updateHash) {
    if (!state.user || !VIEW_INFO[name]) return;
    const changed = name !== state.view;
    state.view = name;
    Object.keys(VIEW_INFO).forEach(view => { $(view + '-view').hidden = view !== name; $(view + '-view').classList.toggle('active', view === name); });
    document.querySelectorAll('.nav-item').forEach(node => { const selected = node.dataset.view === name; node.classList.toggle('active', selected); if (selected) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current'); });
    $('view-title').textContent = VIEW_INFO[name][0]; $('view-description').textContent = VIEW_INFO[name][1];
    document.title = VIEW_INFO[name][0] + ' · 原点创客空间';
    if (updateHash !== false && location.hash !== '#' + name) history.pushState(null, '', '#' + name);
    if (name === 'board') renderBoard();
    if (name === 'appointments') renderAppointments();
    if (changed || updateHash === false) window.AdminMotion.enterView(name);
    if (name === 'seats') refreshSeats({ includeList: true });
    if (name === 'customers') loadCustomers();
    if (name === 'equipment') mountEquipment();
    if (name === 'staff') mountStaff();
    if (name === 'inventory') mountInventory();
  }
  function renderBoard() {
    if (state.user && state.view === 'board') {
      window.OrderBoard.render($('board-root'), { orders: state.orders, openOrder, move: moveOnBoard });
    }
  }
  function renderAppointments() {
    if (!state.user) return;
    const pending = state.orders.filter(order => order.type === 'booking' && ['submitted', 'pending_review', 'pending_payment', 'quoted'].includes(order.status)).length;
    $('nav-appointment-count').textContent = String(pending);
    if (state.view !== 'appointments') return;
    const root = $('appointments-root');
    try {
      if (!window.WorkshopAppointments || typeof window.WorkshopAppointments.render !== 'function') throw new Error('客户预约组件尚未加载，请刷新页面。');
      window.WorkshopAppointments.render(root, { orders: state.orders, updatedAt: state.loadedAt });
    } catch (error) { root.replaceChildren(empty(error.message)); }
  }
  async function moveOnBoard(id, from, to) {
    if (!state.user || $('confirm-dialog').open || state.pending.has('board-' + id)) return false;
    const order = state.orders.find(item => item.id === id);
    if (!order || order.status !== from || !NEXT[from]?.includes(to)) {
      toast('订单进度已变化，请核对最新状态。', true);
      await loadData();
      return false;
    }
    const prompt = title(order) + ' · ' + (order.contact?.name || id) + '\n' +
      STATUS[from][0] + ' → ' + STATUS[to][0] + (to === 'confirmed' ? '\n本次只确认接单，付款仍按支付记录处理。' : '');
    if (!await confirmation('确认' + NEXT_LABEL[to] + '？', prompt, '确认更新')) return false;
    const generation = state.generation;
    return busy('board-' + id, [], async () => {
      try {
        const result = await call('adminUpdate', { id, status: to, expectedStatus: from });
        if (generation !== state.generation || !state.user) return false;
        state.orderVersion++;
        state.orders = state.orders.map(item => item.id === id ? result.order : item);
        renderOverview(); renderOrders(); renderBoard();
        toast('已更新为' + STATUS[to][0]);
        return true;
      } catch (error) {
        toast(error.message, true);
        await loadData();
        return false;
      }
    });
  }
  async function mountEquipment() {
    try {
      if (!window.Equipment || typeof window.Equipment.mount !== 'function') throw new Error('设备排期组件尚未加载，请刷新页面。');
      await window.Equipment.mount($('equipment-root'), { call, user: state.user, mode: state.mode });
    } catch (error) { $('equipment-root').replaceChildren(empty(error.message)); }
  }
  async function mountStaff() {
    try {
      if (!window.WorkshopStaff || typeof window.WorkshopStaff.mount !== 'function') throw new Error('排班组件尚未加载，请刷新页面。');
      await window.WorkshopStaff.mount($('staff-root'), { call, user: state.user });
    } catch (error) { $('staff-root').replaceChildren(empty(error.message)); }
  }
  async function mountInventory() {
    try {
      if (!window.WorkshopInventory || typeof window.WorkshopInventory.mount !== 'function') throw new Error('物料组件尚未加载，请刷新页面。');
      await window.WorkshopInventory.mount($('inventory-root'), { call, user: state.user });
    } catch (error) { $('inventory-root').replaceChildren(empty(error.message)); }
  }

  function renderOverview() {
    const today = chinaDate();
    $('overview-date').textContent = today + ' · 今日安排';
    const bookings = state.orders.filter(order => order.type === 'booking' && order.date === today && !['cancelled', 'expired', 'refund_requested', 'payment_exception', 'refund_recorded', 'refunded'].includes(order.status));
    const confirmed = bookings.filter(order => ['confirmed', 'paid', 'processing', 'ready', 'completed'].includes(order.status));
    $('metric-people').textContent = String(confirmed.reduce((sum, order) => sum + (Number(order.people) || 0), 0));
    $('metric-inquiries').textContent = String(state.orders.filter(order => order.type !== 'booking' && ['submitted', 'pending_review'].includes(order.status)).length);
    $('metric-payment').textContent = String(state.orders.filter(order => ['pending_payment', 'quoted'].includes(order.status)).length);
    $('metric-making').textContent = String(state.orders.filter(order => order.status === 'processing').length);
    window.AdminMotion.renderFlow(state.orders, stage => {
      setView('board');
      window.OrderBoard.focusStage($('board-root'), stage);
    });
    const todayRoot = $('today-bookings'); todayRoot.replaceChildren();
    bookings.sort((a, b) => (a.start || '').localeCompare(b.start || '')).slice(0, 8).forEach(order => todayRoot.append(summary(order, true)));
    if (!bookings.length) todayRoot.append(empty('已载入记录中，今天暂无到店预约。'));
    const attention = state.orders.filter(order => ['submitted', 'pending_review', 'quoted', 'pending_payment', 'refund_requested', 'payment_exception'].includes(order.status));
    const attentionRoot = $('attention-orders'); attentionRoot.replaceChildren();
    attention.slice(0, 8).forEach(order => attentionRoot.append(summary(order, false)));
    if (!attention.length) attentionRoot.append(empty('已载入记录中，暂无待处理订单。'));
  }
  function summary(order, showTime) {
    const row = element('div', '', 'summary-item');
    const mark = element('div', showTime ? order.start || '待定' : order.type === 'booking' ? '预约' : '询价', 'summary-time');
    const main = element('div', '', 'summary-main'); main.append(element('strong', title(order)), element('p', [order.contact && order.contact.name, showTime ? (order.people || 0) + ' 人' : TYPES[order.type], !showTime && orderTime(order)].filter(Boolean).join(' · ')));
    const trailing = element('div', '', 'summary-trailing'); trailing.append(statusBadge(order.status), button('处理 →', 'text-button', () => openOrder(order.id)));
    row.append(mark, main, trailing); return row;
  }
  function renderOrders() {
    const search = $('order-search').value.trim().toLocaleLowerCase(), type = $('order-type').value, status = $('order-status').value, date = $('order-date').value;
    const orders = state.orders.filter(order => {
      if (type !== 'all' && order.type !== type || status !== 'all' && order.status !== status || date && orderDate(order) !== date) return false;
      const searchable = [order.id, order.serviceName, order.requirements, order.contact && order.contact.name, order.contact && order.contact.phone].filter(Boolean).join(' ').toLocaleLowerCase();
      return !search || searchable.includes(search);
    });
    const body = $('orders-body'); body.replaceChildren();
    orders.forEach(order => {
      const row = document.createElement('tr');
      const item = document.createElement('td'); item.append(element('div', title(order), 'cell-title'), element('div', order.id, 'cell-sub'));
      const customer = document.createElement('td'); customer.append(element('div', order.contact && order.contact.name || '—', 'cell-title'), element('div', order.contact && order.contact.phone || '—', 'cell-sub'));
      const when = document.createElement('td'); when.append(element('div', orderTime(order), 'cell-date'), element('div', (TYPES[order.type] || order.type) + (order.type === 'booking' ? ' · ' + (order.people || 0) + ' 人' : ''), 'cell-sub'));
      const amount = element('td', price(total(order)), 'cell-money');
      const progress = document.createElement('td'); progress.append(statusBadge(order.status));
      const action = document.createElement('td'); action.append(button('详情 →', 'text-button', () => openOrder(order.id)));
      row.append(item, customer, when, amount, progress, action); body.append(row);
    });
    $('orders-empty').hidden = orders.length > 0;
    $('orders-result').textContent = '当前 ' + orders.length + ' 条 / 已载入 ' + state.orders.length + ' 条';
  }

  function dialogOpen(node) { if (!node.open) { if (typeof node.showModal === 'function') node.showModal(); else node.setAttribute('open', ''); window.AdminMotion.enterDialog(node); } }
  function confirmation(titleText, content, acceptText, danger) {
    return new Promise(resolve => {
      const dialog = $('confirm-dialog'); $('confirm-title').textContent = titleText; $('confirm-message').textContent = content;
      const accept = $('confirm-accept'), cancel = $('confirm-cancel');
      accept.textContent = acceptText || '确认'; accept.classList.toggle('button-danger', !!danger); accept.classList.toggle('button-primary', !danger);
      let finished = false;
      const finish = result => { if (finished) return; finished = true; dialog.close(); accept.removeEventListener('click', yes); cancel.removeEventListener('click', no); dialog.removeEventListener('cancel', escaped); resolve(result); };
      const yes = () => finish(true), no = () => finish(false), escaped = event => { event.preventDefault(); finish(false); };
      accept.addEventListener('click', yes); cancel.addEventListener('click', no); dialog.addEventListener('cancel', escaped); dialogOpen(dialog);
    });
  }
  async function openOrder(id) {
    const version = ++state.detailVersion;
    state.selectedOrder = null; $('detail-title').textContent = '订单详情'; $('detail-content').replaceChildren(empty('正在读取最新订单状态…')); setStatus('detail-status', '', false); dialogOpen($('order-dialog'));
    try {
      const data = await call('adminFindOrder', { id });
      if (version !== state.detailVersion || !$('order-dialog').open) return;
      if (!data.order) throw new Error('未找到此订单。');
      state.selectedOrder = data.order; renderDetail(data.order);
    } catch (error) { if (version === state.detailVersion) showError(error, 'detail-status'); }
  }
  function detailField(label, value) { const node = element('div', '', 'detail-field'); node.append(element('span', label), document.createTextNode(String(value === undefined || value === null || value === '' ? '—' : value))); return node; }
  function detailNotice(text, tone) { return element('div', text, 'detail-notice' + (tone ? ' ' + tone : '')); }
  function renderDetail(order) {
    const root = $('detail-content'); root.replaceChildren(); $('detail-title').textContent = title(order);
    const topline = element('div', '', 'detail-topline'); topline.append(element('span', order.id, 'detail-id'), statusBadge(order.status)); root.append(topline);
    if (order.paymentCheckPending) root.append(detailNotice('微信付款结果仍在核实中，请勿重复付款或直接认定未付款。', 'danger'));
    if (order.paymentException) root.append(detailNotice('付款异常：' + (typeof order.paymentException === 'string' ? order.paymentException : order.paymentException.message || '请人工核实'), 'danger'));
    if (order.status === 'refund_requested') root.append(detailNotice('此订单待人工退款。尚未核对完成的退款，不等于款项已退回。', 'danger'));
    if (order.status === 'refund_recorded') root.append(detailNotice(order.refundRecordNotice || '已记录人工退款核对结果。本操作未自动转账或核验退款接口。', 'green'));
    const grid = element('div', '', 'detail-grid');
    grid.append(detailField('订单类型', TYPES[order.type] || order.type), detailField('当前金额', price(total(order))), detailField('联系人', order.contact && order.contact.name), detailField('联系电话', order.contact && order.contact.phone));
    if (order.type === 'booking') grid.append(detailField('预约时间', orderTime(order)), detailField('预约人数', String(order.people) + ' 人'));
    grid.append(detailField('提交时间 · 北京', timeLabel(order.createdAt, true)), detailField('历史已确认付款', order.paidCents > 0 ? price(order.paidCents) : '暂无已确认付款'));
    if (order.holdExpiresAt || order.expiresAt) grid.append(detailField('临时占位到期', timeLabel(order.holdExpiresAt || order.expiresAt, true)));
    if (order.manualRefund) grid.append(detailField('人工退款流水', order.manualRefund.reference), detailField('退款记录时间', timeLabel(order.manualRefund.recordedAt, true)));
    root.append(grid);
    if (order.requirements) { const section = element('section', '', 'detail-section'); section.append(element('h3', '需求说明'), element('div', order.requirements, 'requirements')); root.append(section); }
    if (Array.isArray(order.files) && order.files.length) { const section = element('section', '', 'detail-section'); section.append(element('h3', '附件记录')); order.files.forEach(file => section.append(element('p', String(file.name || '未命名文件'), 'cell-sub'))); root.append(section); }
    if (order.type !== 'booking' && ['submitted', 'quoted'].includes(order.status) && !(order.paidCents > 0) && !order.paymentIntent) root.append(quoteForm(order));
    const next = NEXT[order.status] || [];
    if (next.length) {
      const section = element('section', '', 'detail-section'); section.append(element('h3', '推进订单状态'));
      const actions = element('div', '', 'detail-actions');
      next.forEach(status => actions.append(button(NEXT_LABEL[status], 'button ' + (status === 'cancelled' ? 'button-danger' : 'button-soft'), event => changeStatus(order, status, event.currentTarget))));
      section.append(actions, element('p', '“确认接单”只确认履约安排，不会把订单标记为已付款。', 'cell-sub')); root.append(section);
    }
    if (['refund_requested', 'payment_exception'].includes(order.status) && order.paidCents > 0) root.append(refundForm(order));
  }
  function quoteForm(order) {
    const section = element('section', '', 'detail-section'); section.append(element('h3', order.status === 'quoted' ? '调整总报价' : '录入总报价'));
    const form = element('form', '', 'detail-form'), label = element('label'), input = document.createElement('input');
    input.name = 'quote'; input.type = 'text'; input.inputMode = 'decimal'; input.placeholder = '例如 168.50'; input.maxLength = 10; input.required = true;
    if (Number.isSafeInteger(order.quoteCents)) input.value = (order.quoteCents / 100).toFixed(2);
    label.append(element('span', '总金额 · 元'), input); const submit = element('button', '保存报价', 'button button-primary'); submit.type = 'submit'; form.append(label, submit);
    form.addEventListener('submit', async event => {
      event.preventDefault(); const text = input.value.trim();
      const cents = /^\d{1,7}(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : NaN;
      if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 100000000) return setStatus('detail-status', '报价须大于 0，最多保留两位小数，总金额不超过 100 万元。', true);
      const agreed = await confirmation('保存这笔总报价？', '请先核对文件、材料、数量和交期。报价 ' + price(cents) + '，此操作不会确认客户付款。', '确认保存');
      if (!agreed) return;
      await updateOrder(order.id, { quoteCents: cents }, submit, '报价已保存。');
    });
    section.append(form, element('p', '修改报价不等于收款，付款状态由服务端核验。', 'cell-sub')); return section;
  }
  async function changeStatus(order, status, control) {
    let description = '将此订单更新为“' + NEXT_LABEL[status] + '”。确认前请核对实际履约进度。';
    if (status === 'confirmed') description = '确认已沟通好的预约或制作安排。这只更新履约状态，不确认收款；待付款订单不能用此操作绕过支付核验。';
    if (status === 'cancelled') description = order.paidCents > 0 ? '已付款订单会进入人工退款处理，不会即时退钱。实际退款需在商户平台完成后，再登记流水。' : '取消后按服务端交易核对结果释放占位。若已发起微信支付，需先核对交易，不能直接释放名额。';
    if (!await confirmation(NEXT_LABEL[status] + '？', description, status === 'cancelled' ? '确认取消' : '确认更新', status === 'cancelled')) return;
    await updateOrder(order.id, { status, expectedStatus: order.status }, control, '订单状态已更新。');
  }
  function refundForm(order) {
    const section = element('section', '', 'detail-section'); section.append(element('h3', '记录已完成的退款'), detailNotice('请先在微信支付商户平台完成全额原路退款。此操作仅记录人工核对结果，不会转账，也不会自动验证退款。', 'danger'));
    const form = element('form', '', 'detail-form'), label = element('label'), input = document.createElement('input'); input.name = 'reference'; input.required = true; input.minLength = 4; input.maxLength = 120; input.placeholder = '商户平台退款流水号 / 商户退款单号';
    label.append(element('span', '已完成全额退款的流水号'), input); const submit = element('button', '登记退款已核对', 'button button-danger'); submit.type = 'submit'; form.append(label, submit);
    form.addEventListener('submit', async event => {
      event.preventDefault(); const reference = input.value.trim();
      if (reference.length < 4 || reference.length > 120) return setStatus('detail-status', '请填写 4–120 个字符的有效退款流水号。', true);
      if (!await confirmation('确认全额原路退款已办妥？', '历史付款 ' + price(order.paidCents) + '。请先在商户平台核对退款成功，再登记流水：\n' + reference + '\n\n此操作仅记录人工核对，不会转账。', '已退款，记录', true)) return;
      await busy('order-change', submit, async () => { setStatus('detail-status', '正在保存退款记录…', false); try { await call('adminRecordRefund', { id: order.id, reference }); await loadData(); await openOrder(order.id); setStatus('detail-status', '退款已人工核对。实际到账仍以微信支付记录为准。', false); toast('人工退款记录已保存'); } catch (error) { showError(error, 'detail-status'); } });
    });
    section.append(form); return section;
  }
  async function updateOrder(id, changes, control, notice) {
    await busy('order-change', control, async () => {
      setStatus('detail-status', '正在保存，请勿重复提交…', false);
      try { await call('adminUpdate', Object.assign({ id }, changes)); await loadData(); await openOrder(id); setStatus('detail-status', notice, false); toast(notice); }
      catch (error) { showError(error, 'detail-status'); }
    });
  }

  async function refreshSeats(options) {
    options = options || {};
    if (!state.user) return;
    const date = $('seat-date').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setStatus('seat-status', '请选择有效日期。', true);
    const version = ++state.seatVersion, generation = state.generation;
    const orderVersion = options.includeList === false ? null : ++state.orderVersion;
    if (!options.silent) { state.slots = []; renderSlots(); setStatus('seat-status', '正在核对 ' + date + ' 的全店余位…', false); }
    try {
      const results = await Promise.all([call('adminSeatDay', { date }), options.includeList === false ? Promise.resolve(null) : call('adminList')]);
      if (version !== state.seatVersion || generation !== state.generation || !state.user) return;
      if (!results[0] || !Array.isArray(results[0].slots)) throw new Error('座位排期数据格式异常，请刷新重试。');
      state.seatDate = date; state.slots = results[0].slots;
      if (results[1] && orderVersion === state.orderVersion) acceptOrders(results[1]);
      renderSlots(); renderBlocks(); setStatus('seat-status', date + ' · 每场 ' + results[0].capacity + ' 位 · 读取于 ' + timeLabel(Date.now()) + '（北京）', false);
    } catch (error) { if (version === state.seatVersion && state.user) { state.slots = []; renderSlots(); setStatus('seat-status', error.message, true); } }
  }
  function renderSlots() {
    const root = $('seat-slots'), select = $('block-slot'), selected = select.value;
    root.replaceChildren(); select.replaceChildren();
    if (!state.slots.length) { select.append(new Option('暂无可用场次', '')); $('block-save').disabled = true; return; }
    state.slots.forEach(slot => {
      const option = new Option(slot.start + '–' + slot.end + ' · 余 ' + slot.remaining + ' 位' + (!slot.enabled ? ' · 暂不可用' : ''), slot.id); option.disabled = !slot.enabled; select.append(option);
      const card = button('', 'slot-card' + (slot.enabled ? '' : ' closed'), () => { select.value = slot.id; updateBlockEligibility(); }); card.disabled = !slot.enabled;
      card.dataset.slotId = slot.id;
      card.append(element('h3', slot.start + ' — ' + slot.end), element('div', '剩余可用', 'slot-label'));
      const amount = element('div', slot.remaining, 'slot-number'); amount.append(element('span', '/ ' + slot.capacity + ' 位')); card.append(amount);
      const meter = element('div', '', 'slot-meter'), fill = document.createElement('span'); fill.style.width = String(Math.max(0, Math.min(100, Number(slot.remaining) / Math.max(1, Number(slot.capacity)) * 100))) + '%'; meter.append(fill); card.append(meter, element('div', slot.reason || '已占用 ' + Math.max(0, slot.capacity - slot.remaining) + ' 位', 'slot-reason')); root.append(card);
    });
    const keep = state.slots.find(slot => slot.id === selected && slot.enabled);
    const first = keep || state.slots.find(slot => slot.enabled);
    if (first) select.value = first.id; else { select.selectedIndex = -1; }
    updateBlockEligibility();
  }
  function updateBlockEligibility() {
    const slot = state.slots.find(item => item.id === $('block-slot').value);
    const people = Number($('block-people').value);
    $('block-people').max = String(slot ? slot.remaining : 0);
    $('block-save').disabled = !state.user || !slot || !slot.enabled || !Number.isInteger(people) || people < 1 || people > slot.remaining || state.pending.has('block-save') || state.seatDate !== $('seat-date').value;
    document.querySelectorAll('.slot-card').forEach(node => node.classList.toggle('selected', node.dataset.slotId === $('block-slot').value));
  }
  async function saveBlock(event) {
    event.preventDefault();
    const date = $('seat-date').value, slotId = $('block-slot').value, people = Number($('block-people').value), note = $('block-note').value.trim();
    const slot = state.slots.find(item => item.id === slotId);
    if (!slot || !slot.enabled || state.seatDate !== date || !Number.isInteger(people) || people < 1 || people > slot.remaining) return setStatus('block-status', '场次或余位已变化，请刷新后重新确认人数。', true);
    if (!note || note.length > 500) return setStatus('block-status', '请填写 1–500 个字的占位原因。', true);
    await busy('block-save', $('block-save'), async () => {
      setStatus('block-status', '正在保存占位，请勿重复提交…', false);
      try { await call('adminBlock', { date, slotId, people, note }); $('block-note').value = ''; setStatus('block-status', '已录入 ' + date + ' ' + slot.start + ' 的 ' + people + ' 位占位。', false); await refreshSeats({ includeList: true }); toast('人工占位已保存'); }
      catch (error) { showError(error, 'block-status'); }
    });
  }
  function renderBlocks() {
    const root = $('blocks-list'), date = $('seat-date').value;
    const blocks = state.blocks.filter(block => block.date === date && block.status !== 'released').sort((a, b) => String(a.slotId).localeCompare(String(b.slotId)));
    $('block-count').textContent = String(blocks.length); root.replaceChildren();
    blocks.forEach(block => {
      const slot = state.slots.find(item => item.id === block.slotId);
      const row = element('div', '', 'block-item'), main = element('div');
      main.append(element('strong', (slot ? slot.start + '–' + slot.end : '场次 ' + block.slotId) + ' · ' + block.people + ' 位'), element('p', block.note || '人工占位'), element('p', '录入于 ' + timeLabel(block.createdAt, true), 'cell-sub'));
      const release = button('释放占位', 'button button-danger', async () => {
        if (!await confirmation('释放这条人工占位？', block.date + ' · ' + block.people + ' 位\n' + (block.note || '') + '\n\n只释放这条人工占位，不取消其他客户订单。', '确认释放', true)) return;
        await busy('release-' + block.id, release, async () => { try { await call('adminUnblock', { id: block.id }); await refreshSeats({ includeList: true }); toast('人工占位已释放'); } catch (error) { showError(error, 'seat-status'); } });
      });
      row.append(main, release); root.append(row);
    });
    if (!blocks.length) root.append(empty('已载入记录中，当天没有有效人工占位。'));
  }
  function shiftSeatDate(days) { const date = new Date($('seat-date').value + 'T12:00:00+08:00'); if (!Number.isNaN(date.getTime())) { $('seat-date').value = chinaDate(+date + days * 86400000); refreshSeats({ includeList: true }); } }

  window.AdminMotion.setupSearch({
    active: () => Boolean(state.user),
    getItems(query) {
      const items = Object.entries(VIEW_INFO).filter(([, info]) => info.join(' ').includes(query))
        .map(([id, info]) => ({ kind: '页面', name: info[0], hint: info[1], run: () => setView(id) }));
      if (!query) return items;
      for (const order of state.orders) {
        const haystack = [order.id, title(order), order.requirements, order.contact?.name, order.contact?.phone]
          .filter(Boolean).join(' ').toLocaleLowerCase();
        if (!haystack.includes(query)) continue;
        items.push({ kind: '订单', name: title(order),
          hint: [order.contact?.name, order.id, STATUS[order.status]?.[0]].filter(Boolean).join(' · '),
          run: () => openOrder(order.id) });
      }
      if (/^[a-z0-9_-]{10,80}$/i.test(query) && !state.orders.some(order => order.id.toLowerCase() === query)) {
        const exactId = $('quick-input').value.trim();
        items.push({ kind: '单号', name: '按完整单号查询', hint: exactId, run: () => openOrder(exactId) });
      }
      return items;
    }
  });
  Object.entries(STATUS).forEach(([key, value]) => $('order-status').append(new Option(value[0], key)));
  $('seat-date').value = chinaDate();
  $('login-form').addEventListener('submit', login);
  document.querySelectorAll('[data-demo-role]').forEach(node => node.addEventListener('click', () => demoLogin(node.dataset.demoRole, node)));
  $('session-retry').addEventListener('click', session); $('logout').addEventListener('click', logout);
  document.querySelectorAll('[data-view]').forEach(node => node.addEventListener('click', () => setView(node.dataset.view)));
  document.querySelectorAll('[data-open-view]').forEach(node => node.addEventListener('click', () => setView(node.dataset.openView)));
  $('refresh').addEventListener('click', refresh); $('retry-current').addEventListener('click', refresh);
  ['order-search', 'order-type', 'order-status', 'order-date'].forEach(id => $(id).addEventListener(id === 'order-search' ? 'input' : 'change', renderOrders));
  $('clear-filters').addEventListener('click', () => { $('order-search').value = ''; $('order-type').value = 'all'; $('order-status').value = 'all'; $('order-date').value = ''; renderOrders(); });
  $('find-order').addEventListener('click', async () => {
    const id = $('order-search').value.trim();
    if (!id || id.length > 80 || /\s/.test(id)) return toast('请在搜索框中填写完整订单号，再点击查找。', true);
    await busy('find-order', $('find-order'), () => openOrder(id));
  });
  $('detail-close').addEventListener('click', () => { state.detailVersion++; $('order-dialog').close(); });
  $('order-dialog').addEventListener('cancel', () => { state.detailVersion++; });
  $('seat-date').addEventListener('change', () => { setStatus('block-status', '', false); refreshSeats({ includeList: true }); });
  $('seat-prev').addEventListener('click', () => shiftSeatDate(-1)); $('seat-next').addEventListener('click', () => shiftSeatDate(1));
  $('seat-today').addEventListener('click', () => { $('seat-date').value = chinaDate(); refreshSeats({ includeList: true }); });
  $('block-slot').addEventListener('change', updateBlockEligibility); $('block-people').addEventListener('input', updateBlockEligibility); $('block-form').addEventListener('submit', saveBlock);
  function tick() { $('clock').textContent = chinaDate() + '  ' + timeLabel(Date.now()) + '（北京）'; }
  tick(); setInterval(tick, 60000);
  setInterval(() => { if (state.user && state.view === 'seats' && !state.pending.size && document.visibilityState === 'visible' && !$('order-dialog').open) refreshSeats({ includeList: true, silent: true }); }, 30000);
  window.addEventListener('hashchange', () => { const next = location.hash.slice(1) || 'overview'; if (VIEW_INFO[next] && next !== state.view) setView(next, false); });
  async function loadCustomers() {
    if (!state.user) return;
    try {
      const data = await call('adminCustomers');
      state.customers = data.customers || [];
      renderCustomers();
      if ($('nav-customer-count')) $('nav-customer-count').textContent = String(state.customers.length);
      if ($('customers-count')) $('customers-count').textContent = String(state.customers.length);
      if ($('customers-range')) $('customers-range').textContent = state.customers.length ? '最近 ' + state.customers.length + ' 位' : '暂无注册客户';
    } catch (error) { showError(error); }
  }
  function renderCustomers() {
    const root = $('customers-list'); if (!root) return;
    root.replaceChildren();
    (state.customers || []).forEach(item => {
      const row = element('div', '', 'customer-item');
      const main = element('div', '', 'cu-main');
      main.append(
        element('strong', item.name || '未命名顾客'),
        element('p', (item.phone || '未填手机号') + ' · ' + (item.loginType === 'phone' ? '手机号登录' : '微信登录'), 'cell-sub'),
        element('p', '注册 ' + timeLabel(item.createdAt, true) + (item.lastLoginAt ? ' · 最近登录 ' + timeLabel(item.lastLoginAt, true) : '') + (item.loginCount ? ' · 共 ' + item.loginCount + ' 次' : ''), 'cell-sub')
      );
      if ((item.tags || []).length) {
        const tags = element('div', '', 'cu-tags');
        for (const tag of item.tags) tags.append(element('span', tag, 'cu-tag'));
        main.append(tags);
      }
      if (item.note) main.append(element('p', item.note, 'cu-note'));
      const actions = element('div', '', 'cu-row-actions');
      actions.append(button('标注', 'button button-white cu-mini', () => openCustomerEditor(row, item)));
      row.append(main, actions);
      root.append(row);
    });
    if (!(state.customers || []).length) root.append(empty('还没有顾客登录记录。'));
  }
  function openCustomerEditor(row, item) {
    if (row.querySelector('.cu-editor')) return;
    const box = element('div', '', 'cu-editor');
    const noteField = element('label', '', 'cu-field');
    const noteInput = element('input'); noteInput.type = 'text'; noteInput.maxLength = 80;
    noteInput.value = item.note || ''; noteInput.placeholder = '备注，例如：常做拼豆、需要发票';
    noteField.append(element('span', '备注'), noteInput);
    const tagField = element('label', '', 'cu-field');
    const tagInput = element('input'); tagInput.type = 'text'; tagInput.maxLength = 60;
    tagInput.value = (item.tags || []).join('，'); tagInput.placeholder = '标签用逗号分隔，最多 5 个';
    tagField.append(element('span', '标签'), tagInput);
    const status = element('p', '', 'inline-status'); status.setAttribute('role', 'status');
    const save = button('保存', 'button button-primary', async () => {
      save.disabled = true; status.classList.remove('error'); status.textContent = '正在保存…';
      try {
        const tags = tagInput.value.split(/[,，\s]+/).map(tag => tag.trim()).filter(Boolean);
        await call('customerAnnotate', { id: item.id, note: noteInput.value.trim(), tags });
        await loadCustomers();
        toast('已保存 ' + (item.name || '客户') + ' 的标注');
      } catch (error) { status.classList.add('error'); status.textContent = error.message; save.disabled = false; }
    });
    const cancel = button('取消', 'button button-quiet', () => box.remove());
    const buttons = element('div', '', 'cu-editor-actions'); buttons.append(save, cancel);
    box.append(noteField, tagField, buttons, status);
    row.append(box);
    noteInput.focus();
  }

  window.Management = { call, refresh, navigate: setView };
  session();
})();
