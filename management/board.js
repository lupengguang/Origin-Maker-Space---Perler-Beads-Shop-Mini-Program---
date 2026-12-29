(function () {
  'use strict';
  const stages = Object.freeze([
    { id: 'inbox', label: '待受理', hint: '审核需求，确认制作安排' },
    { id: 'confirmed', label: '已确认', hint: '已接单，等待开始' },
    { id: 'processing', label: '制作中', hint: '正在体验或加工' },
    { id: 'ready', label: '待交付', hint: '完成制作，待领取或交付' },
    { id: 'completed', label: '已完成', hint: '已完成体验或交付' }
  ]);
  const types = { booking: '到店体验', print: '3D 打印', laser: '激光加工', group: '团建 / 学校' };
  const statusNames = { submitted: '待审核', pending: '待确认', pending_review: '待审核', quoted: '已报价', confirmed: '已确认', processing: '制作中', ready: '待交付', completed: '已完成' };
  const nextLabels = { confirmed: '确认接单', processing: '开始制作', ready: '转待交付', completed: '完成交付' };
  const controllers = new WeakMap();
  const exceptions = new Set(['refund_requested', 'payment_exception', 'refunded', 'refund_recorded']);
  const closed = new Set(['cancelled', 'expired']);

  function motionEnabled() {
    return document.documentElement.dataset.motion !== 'off' && !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function stageFor(order) {
    if (!order || order.paymentCheckPending || order.paymentException) return null;
    if (['submitted', 'quoted', 'pending', 'pending_review'].includes(order.status)) return 'inbox';
    if (['confirmed', 'processing', 'ready', 'completed'].includes(order.status)) return order.status;
    return null;
  }
  function allowedTargets(order) {
    if (!order || !stageFor(order) || order.paymentCheckPending || order.paymentException) return [];
    if (order.paymentIntent && !(order.paidCents > 0) && !order.paymentClosed) return [];
    const expiresAt = order.holdExpiresAt || order.expiresAt;
    if (order.type === 'booking' && order.status === 'submitted' && expiresAt && Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) <= Date.now() && !(order.paidCents > 0)) return [];
    if (order.status === 'submitted') return order.type === 'booking' ? ['confirmed'] : [];
    if (order.status === 'quoted') return order.type !== 'booking' && Number.isSafeInteger(order.quoteCents) && order.quoteCents > 0 ? ['confirmed'] : [];
    if (order.status === 'confirmed') return ['processing', 'completed'];
    if (order.status === 'processing') return ['ready', 'completed'];
    if (order.status === 'ready') return ['completed'];
    return [];
  }
  function text(value) { return value === undefined || value === null ? '' : String(value); }
  function node(tag, content, className) { const el = document.createElement(tag); if (content !== undefined) el.textContent = text(content); if (className) el.className = className; return el; }
  function title(order) { return text(order.serviceName || order.title || types[order.type] || '门店订单'); }
  function assignee(order) { const value = order.assigneeName || order.assignee || order.operator || order.responsible || order.staffName; return value && typeof value === 'object' ? text(value.name) : text(value); }
  function price(order) { const cents = order.type === 'booking' ? order.amountCents : order.quoteCents; return Number.isSafeInteger(cents) && cents >= 0 ? '¥' + (cents / 100).toFixed(cents % 100 ? 2 : 0) : '未报价'; }
  function dateLabel(order) {
    if (order.type === 'booking') return ['到店', order.date, order.start && order.end ? order.start + '–' + order.end : order.start].filter(Boolean).join(' ');
    const parsed = new Date(order.createdAt || '');
    return Number.isNaN(parsed.getTime()) ? '时间待确认' : '提交 ' + new Date(parsed.getTime() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  }
  function readonlyReason(order) {
    if (order.status === 'submitted' && order.type !== 'booking') return '未报价询价，请先在详情审核报价';
    if (['pending', 'pending_review'].includes(order.status)) return '此状态需进入详情处理';
    if (order.paymentIntent && !(order.paidCents > 0) && !order.paymentClosed) return '支付核对未结束，请进详情核实';
    if (order.status === 'completed') return '';
    return allowedTargets(order).length ? '' : '请在详情核对当前状态';
  }
  function searchText(order) { return [order.id, title(order), order.contact && order.contact.name, order.contact && order.contact.phone, order.requirements, assignee(order)].filter(Boolean).join(' ').toLocaleLowerCase(); }

  class Board {
    constructor(root) {
      this.root = root; this.orders = []; this.options = {}; this.cards = new Map(); this.columns = new Map(); this.animations = new Set(); this.pending = null; this.drag = null; this.initialized = false; this.dataVersion = 0;
      this.build();
      const preference = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      this.preference = preference; this.onMotionChange = () => { if (!motionEnabled()) this.cancelAnimations(); };
      if (preference && preference.addEventListener) preference.addEventListener('change', this.onMotionChange);
      if (typeof MutationObserver === 'function') { this.motionObserver = new MutationObserver(this.onMotionChange); this.motionObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] }); }
    }
    build() {
      this.root.replaceChildren(); this.root.classList.add('order-board');
      const toolbar = node('div', undefined, 'ob-toolbar');
      const heading = node('div', undefined, 'ob-heading'); heading.append(node('h2', '订单制作看板'), node('p', '拖到高亮列，或使用卡片上的推进按钮。所有变更先由服务端确认。'));
      const filters = node('div', undefined, 'ob-filters');
      const searchLabel = node('label'); searchLabel.append(node('span', '搜索订单'));
      this.search = node('input'); this.search.type = 'search'; this.search.placeholder = '订单、客户、项目、负责人'; this.search.autocomplete = 'off'; this.search.maxLength = 160; searchLabel.append(this.search);
      const typeLabel = node('label'); typeLabel.append(node('span', '类型')); this.typeFilter = node('select'); this.typeFilter.append(new Option('全部类型', 'all')); Object.entries(types).forEach(([key, value]) => this.typeFilter.append(new Option(value, key))); typeLabel.append(this.typeFilter);
      const clear = node('button', '清除筛选', 'ob-clear'); clear.type = 'button'; clear.addEventListener('click', () => { this.search.value = ''; this.typeFilter.value = 'all'; this.renderCards(); });
      filters.append(searchLabel, typeLabel, clear); toolbar.append(heading, filters);
      this.scope = node('div', undefined, 'ob-scope'); this.count = node('span'); this.excluded = node('span'); this.scope.append(this.count, this.excluded);
      this.scroll = node('div', undefined, 'ob-scroll'); this.scroll.setAttribute('aria-label', '五列订单看板，可横向滚动');
      this.lanes = node('div', undefined, 'ob-lanes');
      stages.forEach(stage => {
        const lane = node('section', undefined, 'ob-column ob-column-' + stage.id); lane.dataset.stage = stage.id; lane.tabIndex = -1; lane.setAttribute('aria-label', stage.label);
        const header = node('div', undefined, 'ob-column-header'); const name = node('div', undefined, 'ob-column-name'); name.append(node('h3', stage.label)); const count = node('span', '0', 'ob-column-count'); header.append(name, count);
        const hint = node('p', stage.hint, 'ob-column-hint'); const cards = node('div', undefined, 'ob-cards'); cards.setAttribute('role', 'list'); cards.setAttribute('aria-label', stage.label + '订单');
        lane.append(header, hint, cards); this.lanes.append(lane); this.columns.set(stage.id, { lane, cards, count, stage });
        lane.addEventListener('dragover', event => this.dragOver(event, stage.id));
        lane.addEventListener('dragleave', event => { if (!event.relatedTarget || !lane.contains(event.relatedTarget)) lane.classList.remove('is-drop-target'); });
        lane.addEventListener('drop', event => this.drop(event, stage.id));
      });
      this.scroll.append(this.lanes);
      this.live = node('div', '', 'ob-feedback'); this.live.setAttribute('role', 'status'); this.live.setAttribute('aria-live', 'polite'); this.live.setAttribute('aria-atomic', 'true');
      const footnote = node('p', '看板不会确认付款。未报价询价、待付款与售后异常请进入订单详情处理；列表范围沿用工作台已载入的最近订单。', 'ob-footnote');
      this.root.append(toolbar, this.scope, this.live, this.scroll, footnote);
      this.search.addEventListener('input', () => this.renderCards()); this.typeFilter.addEventListener('change', () => this.renderCards());
    }
    update(options) {
      this.dataVersion++;
      this.options = options || {};
      const seen = new Set();
      this.orders = (Array.isArray(this.options.orders) ? this.options.orders : []).filter(order => {
        if (!order || typeof order.id !== 'string' || !order.id || seen.has(order.id)) return false;
        seen.add(order.id); return true;
      });
      this.renderCards();
    }
    visibleOrders() { const term = this.search.value.trim().toLocaleLowerCase(), type = this.typeFilter.value; return this.orders.filter(order => (type === 'all' || order.type === type) && (!term || searchText(order).includes(term))); }
    capture() {
      const positions = new Map();
      this.cards.forEach((card, id) => { if (card.isConnected) { const rect = card.getBoundingClientRect(); if (rect.width && rect.height) positions.set(id, rect); } });
      return positions;
    }
    cancelAnimations() { this.animations.forEach(animation => animation.cancel()); this.animations.clear(); }
    animate(card, frames, timing) {
      if (!motionEnabled() || typeof card.animate !== 'function') return;
      const animation = card.animate(frames, timing); this.animations.add(animation);
      animation.onfinish = animation.oncancel = () => this.animations.delete(animation);
    }
    renderCards() {
      const before = this.capture(); this.cancelAnimations();
      const focused = document.activeElement && this.root.contains(document.activeElement) ? document.activeElement.closest('.ob-card') : null;
      const focusId = focused && focused.dataset.orderId;
      const action = focusId && document.activeElement.dataset.obAction;
      const orders = this.visibleOrders(), included = orders.filter(order => stageFor(order)), activeIds = new Set(included.map(order => order.id));
      this.cards.forEach((card, id) => { if (!activeIds.has(id)) { card.remove(); this.cards.delete(id); } });
      const groups = new Map(stages.map(stage => [stage.id, []])); included.forEach(order => groups.get(stageFor(order)).push(order));
      stages.forEach(stage => {
        const column = this.columns.get(stage.id), group = groups.get(stage.id); column.count.textContent = String(group.length);
        const oldEmpty = column.cards.querySelector('.ob-empty'); if (oldEmpty) oldEmpty.remove();
        group.forEach(order => {
          let card = this.cards.get(order.id); if (!card) { card = this.createCard(order.id); this.cards.set(order.id, card); }
          this.populateCard(card, order); column.cards.append(card);
        });
        if (!group.length) { const placeholder = node('div', undefined, 'ob-empty'); placeholder.append(node('span', '+', 'ob-empty-symbol'), node('p', this.search.value || this.typeFilter.value !== 'all' ? '没有符合筛选的订单' : '暂无' + stage.label + '订单')); column.cards.append(placeholder); }
      });
      const awaiting = orders.filter(order => order.status === 'pending_payment' && !order.paymentCheckPending && !order.paymentException).length;
      const abnormal = orders.filter(order => exceptions.has(order.status) || order.paymentCheckPending || order.paymentException).length;
      const cancelled = orders.filter(order => closed.has(order.status) && !order.paymentCheckPending && !order.paymentException).length;
      const unknown = orders.length - included.length - awaiting - abnormal - cancelled;
      this.count.textContent = included.length + ' 单在制作流程 · 当前载入 ' + this.orders.length + ' 条';
      this.excluded.textContent = ['待付款 ' + awaiting, '售后 / 核对异常 ' + abnormal, '取消 / 过期 ' + cancelled, unknown > 0 ? '其他 ' + unknown : ''].filter(Boolean).join(' · ') + '（不列入制作列）';
      if (this.initialized && motionEnabled()) {
        this.cards.forEach((card, id) => {
          const from = before.get(id), to = card.getBoundingClientRect();
          if (from && to.width && to.height) {
            const x = from.left - to.left, y = from.top - to.top;
            if (Math.abs(x) > 1 || Math.abs(y) > 1) this.animate(card, [{ transform: 'translate(' + x + 'px,' + y + 'px)', opacity: .88 }, { transform: 'translate(0,0)', opacity: 1 }], { duration: this.pending && this.pending.id === id ? 420 : 310, easing: 'cubic-bezier(.2,.75,.25,1)' });
          } else if (!from) this.animate(card, [{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 220, easing: 'ease-out' });
        });
      }
      if (focusId && this.cards.has(focusId)) {
        const card = this.cards.get(focusId); const target = Array.from(card.querySelectorAll('[data-ob-action]')).find(button => button.dataset.obAction === action) || card; target.focus({ preventScroll: true });
      }
      this.initialized = true;
      if (this.drag) this.highlightTargets();
    }
    createCard(id) {
      const card = node('article', undefined, 'ob-card'); card.dataset.orderId = id; card.setAttribute('role', 'listitem'); card.tabIndex = -1;
      card.addEventListener('dragstart', event => this.dragStart(event, id)); card.addEventListener('dragend', () => this.dragEnd());
      return card;
    }
    populateCard(card, order) {
      const targets = allowedTargets(order), locked = !!this.pending;
      card.replaceChildren(); card.classList.toggle('is-pending', !!this.pending && this.pending.id === order.id); card.classList.toggle('is-readonly', !targets.length); card.classList.toggle('is-complete', order.status === 'completed');
      card.draggable = targets.length > 0 && !locked; card.setAttribute('aria-label', title(order) + '，' + (statusNames[order.status] || order.status)); card.setAttribute('aria-busy', String(!!this.pending && this.pending.id === order.id));
      const top = node('div', undefined, 'ob-card-top'); const kind = node('span', types[order.type] || '其他订单', 'ob-kind ob-kind-' + (Object.prototype.hasOwnProperty.call(types, order.type) ? order.type : 'other')); const grip = node('span', targets.length ? '⠿' : '·', 'ob-grip'); grip.setAttribute('aria-hidden', 'true'); top.append(kind, grip);
      const heading = node('h4', title(order), 'ob-card-title'); const meta = node('div', undefined, 'ob-card-meta'); meta.append(node('span', text(order.contact && order.contact.name) || '联系人未填写'), node('span', order.type === 'booking' ? (Number(order.people) || 0) + ' 人' : price(order)));
      card.append(top, heading, meta, node('p', dateLabel(order), 'ob-card-date'));
      const owner = assignee(order); if (owner) card.append(node('p', '负责人：' + owner, 'ob-assignee'));
      if (order.requirements) card.append(node('p', order.requirements, 'ob-card-note'));
      const reference = node('p', text(order.id), 'ob-card-id'); reference.title = text(order.id); card.append(reference);
      const note = readonlyReason(order); if (note) card.append(node('p', note, 'ob-readonly-note'));
      const actions = node('div', undefined, 'ob-card-actions');
      const details = node('button', '详情', 'ob-details'); details.type = 'button'; details.dataset.obAction = 'details'; details.setAttribute('aria-label', '查看 ' + title(order) + ' 详情'); details.addEventListener('click', () => this.openDetails(order.id)); actions.append(details);
      targets.forEach((target, index) => {
        const advance = node('button', nextLabels[target], index === 0 ? 'ob-advance' : 'ob-advance ob-advance-secondary'); advance.type = 'button'; advance.dataset.obAction = target; advance.disabled = locked; advance.setAttribute('aria-label', title(order) + '：' + nextLabels[target]); advance.addEventListener('click', () => this.requestMove(order.id, target)); actions.append(advance);
      });
      card.append(actions);
      if (this.pending && this.pending.id === order.id) card.append(node('div', '正在核对变更…', 'ob-pending-label'));
    }
    async openDetails(id) {
      try { if (typeof this.options.openOrder === 'function') await this.options.openOrder(id); }
      catch (error) { this.announce(error.message || '暂时无法打开订单详情', true); }
    }
    announce(message, error) { this.live.textContent = message; this.live.classList.toggle('is-error', !!error); }
    find(id) { return this.orders.find(order => order.id === id); }
    dragStart(event, id) {
      const order = this.find(id);
      if (this.pending || !order || !allowedTargets(order).length || event.target.closest && event.target.closest('button,input,select,textarea')) { event.preventDefault(); return; }
      const card = this.cards.get(id);
      this.drag = { id, from: order.status, targets: allowedTargets(order), sourceRect: card.getBoundingClientRect() };
      if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); }
      card.classList.add('is-dragging'); this.root.classList.add('is-dragging'); this.highlightTargets();
      this.announce('正在移动“' + title(order) + '”，可放入：' + this.drag.targets.map(target => stages.find(stage => stage.id === target).label).join('、') + '。');
    }
    highlightTargets() { this.columns.forEach((column, id) => { column.lane.classList.toggle('is-allowed', !!this.drag && this.drag.targets.includes(id)); }); }
    dragOver(event, stage) {
      if (!this.drag || this.pending || !this.drag.targets.includes(stage)) { if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'; return; }
      event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.columns.forEach((column, id) => column.lane.classList.toggle('is-drop-target', id === stage));
    }
    drop(event, stage) {
      if (!this.drag || !this.drag.targets.includes(stage)) return;
      event.preventDefault(); event.stopPropagation(); const drag = this.drag; const point = Number.isFinite(event.clientX) && Number.isFinite(event.clientY) ? { x: event.clientX, y: event.clientY } : null;
      this.clearDrag(); this.requestMove(drag.id, stage, point);
    }
    clearDrag() { this.root.classList.remove('is-dragging'); this.cards.forEach(card => card.classList.remove('is-dragging')); this.columns.forEach(column => column.lane.classList.remove('is-allowed', 'is-drop-target')); this.drag = null; }
    dragEnd() { if (!this.drag) return; this.clearDrag(); this.announce('已取消拖动，订单状态没有通过拖动改变。'); }
    async requestMove(id, target, point) {
      if (this.pending) return;
      const order = this.find(id);
      if (!order || !allowedTargets(order).includes(target)) { this.announce('当前订单不能这样推进，请在详情核对最新状态。', true); return; }
      if (typeof this.options.move !== 'function') { this.announce('状态推进尚未连接，请进入订单详情。', true); return; }
      const from = order.status, version = this.dataVersion; this.pending = { id, from, target }; this.renderCards(); this.announce('正在确认“' + title(order) + '”的变更…');
      let confirmed = false, failure = '';
      try { confirmed = await this.options.move(id, from, target) === true; }
      catch (error) { failure = error && error.message || '操作尚未确认，请刷新核对订单。'; }
      const current = this.find(id); this.pending = null;
      // A successful parent reload already ran the FLIP transition. Unlock the
      // controls without cancelling/restarting that flight or changing layout.
      if (this.dataVersion !== version) this.syncPendingControls();
      else this.renderCards();
      const focusedCard = this.cards.get(id);
      if (!point && focusedCard) {
        focusedCard.focus({ preventScroll: true });
        focusedCard.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: motionEnabled() ? 'smooth' : 'auto' });
      }
      if (confirmed && current && current.status === target) this.announce('“' + title(current) + '”已进入' + stages.find(stage => stage.id === target).label + '。');
      else {
        this.announce(failure || (confirmed ? '处理结果尚未更新到看板，请刷新核对，勿重复提交。' : '此次移动未确认，已保留最近读取的订单状态。'), !!failure || confirmed);
        const card = this.cards.get(id);
        if (card && point && current && current.status === from) { const rect = card.getBoundingClientRect(); this.animate(card, [{ transform: 'translate(' + (point.x - rect.left - rect.width / 2) + 'px,' + (point.y - rect.top - 24) + 'px)', opacity: .65 }, { transform: 'translate(0,0)', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.75,.25,1)' }); }
      }
    }
    syncPendingControls() {
      this.cards.forEach((card, id) => {
        const order = this.find(id), targets = allowedTargets(order);
        card.classList.remove('is-pending'); card.setAttribute('aria-busy', 'false'); card.draggable = targets.length > 0;
        const label = card.querySelector('.ob-pending-label'); if (label) label.remove();
        card.querySelectorAll('[data-ob-action]').forEach(control => { if (control.dataset.obAction !== 'details') control.disabled = !targets.includes(control.dataset.obAction); });
      });
    }
    focusStage(id) {
      const column = this.columns.get(id); if (!column) return false;
      column.lane.focus({ preventScroll: true }); column.lane.scrollIntoView({ block: 'nearest', inline: 'center', behavior: motionEnabled() ? 'smooth' : 'auto' }); return true;
    }
    destroy() { this.cancelAnimations(); if (this.preference && this.preference.removeEventListener) this.preference.removeEventListener('change', this.onMotionChange); if (this.motionObserver) this.motionObserver.disconnect(); this.root.replaceChildren(); this.root.classList.remove('order-board', 'is-dragging'); controllers.delete(this.root); }
  }

  window.OrderBoard = Object.freeze({
    stages, stageFor, allowedTargets,
    render(root, options) { if (!root) throw new Error('OrderBoard requires a root element'); let board = controllers.get(root); if (!board) { board = new Board(root); controllers.set(root, board); } board.update(options || {}); return board; },
    focusStage(root, id) { const board = controllers.get(root); return board ? board.focusStage(id) : false; },
    destroy(root) { const board = controllers.get(root); if (board) board.destroy(); }
  });
})();
