/* Equipment day timeline. Display and form times are always Asia/Shanghai (UTC+8). */
const WorkshopEquipment = (() => {
  const WINDOWS = [
    { id: 'business', name: '营业时段 · 10:00–22:00', from: 10, to: 22 },
    { id: 'all', name: '全天 · 00:00–24:00', from: 0, to: 24 },
    { id: 'night', name: '夜间 · 00:00–08:00', from: 0, to: 8 },
    { id: 'day', name: '白天 · 08:00–16:00', from: 8, to: 16 },
    { id: 'evening', name: '晚间 · 16:00–24:00', from: 16, to: 24 }
  ];
  const dateCN = ms => new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10);
  const timeCN = ms => new Date(Number(ms) + 8 * 3600000).toISOString().slice(11, 16);
  const dayStart = date => Date.parse(date + 'T00:00:00+08:00');
  const shiftDay = (date, amount) => dateCN(dayStart(date) + amount * 86400000);
  const fullTime = ms => dateCN(ms) + ' ' + timeCN(ms);
  function clipTask(task, date, from = 0, to = 24) {
    const start = dayStart(date) + from * 3600000, end = dayStart(date) + to * 3600000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(task.start) || !Number.isFinite(task.end) || task.end <= task.start || task.start >= end || task.end <= start) return null;
    const left = Math.max(task.start, start), right = Math.min(task.end, end);
    return { left: (left - start) / (end - start) * 100, width: (right - left) / (end - start) * 100,
      clippedBefore: task.start < start, clippedAfter: task.end > end,
      fromPreviousDay: task.start < dayStart(date), intoNextDay: task.end > dayStart(date) + 86400000,
      visibleStart: left, visibleEnd: right };
  }
  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined && text !== '') el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function control(type, name, value) { const input = node('input'); input.type = type; input.name = name; input.value = value || ''; return input; }
  function field(title, input) { const label = node('label'); label.append(node('span', title), input); return label; }
  function button(text, className) { const value = node('button', text, className); value.type = 'button'; return value; }
  function motionAllowed() { return document.documentElement.dataset.motion !== 'off' && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
  function requestId() { return 'job-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)); }
  function rangeText(task) { return fullTime(task.start) + ' → ' + fullTime(task.end); }
  async function mount(root, { call, user, mode: environment }) {
    root.replaceChildren();
    let generation = 0, machines = [], tasks = [], loadedDate = '', dataReady = false, submitting = false, mutationId = '', selection = null, draftActive = false, pendingSavedTaskId = '';
    const day = control('date', 'viewDate', dateCN(Date.now()));
    const windowSelect = node('select'); windowSelect.setAttribute('aria-label', '时间轴显示时段');
    windowSelect.append(...WINDOWS.map(item => new Option(item.name, item.id)));
    const previousDay = button('前一天'), nextDay = button('后一天'), refresh = button('刷新排期');
    const header = node('div', '', 'eq-heading');
    header.append(previousDay, field('查看日期 · 北京时间', day), nextDay, field('显示时段', windowSelect), refresh);
    const status = node('p', '', 'eq-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const hint = node('p', '每行是一台物理设备。点击空白时间预填新排期；点任务查看或改期。也可用下方表单完整操作。', 'eq-help');
    const chart = node('div', '', 'eq-timeline'); chart.setAttribute('aria-label', '按设备与时间排列的日排期');
    const detail = node('section', '', 'eq-detail'); detail.hidden = true;
    const detailTitle = node('h3'), detailMeta = node('p', '', 'eq-detail-meta'), detailRange = node('p', '', 'eq-detail-range');
    const cancel = button('取消整个排期', 'eq-danger'), addNew = button('切换为新增', 'eq-secondary');
    const detailActions = node('div', '', 'eq-detail-actions'); detailActions.append(addNew, cancel);
    detail.append(detailTitle, detailRange, detailMeta, detailActions);
    const form = node('form', '', 'eq-form');
    const formHeading = node('h3', '添加设备排期');
    const machine = node('select'), processMode = node('select'); machine.name = 'machineId'; processMode.name = 'mode';
    const startDate = control('date', 'startDate', day.value), endDate = control('date', 'endDate', day.value);
    const start = control('time', 'startTime', '10:00'), end = control('time', 'endTime', '12:00'); start.step = end.step = '60';
    const title = control('text', 'title'); title.maxLength = 80; title.placeholder = '例如：建筑模型打样';
    const operator = control('text', 'operator', user.name); operator.maxLength = 30;
    const orderId = control('text', 'orderId'); orderId.maxLength = 80; orderId.placeholder = '可选，粘贴完整订单号';
    for (const el of [machine, processMode, startDate, endDate, start, end, title]) el.required = true;
    const fields = node('fieldset', '', 'eq-fields');
    fields.append(field('物理设备', machine), field('工艺', processMode), field('开始日期', startDate), field('开始时间', start),
      field('结束日期', endDate), field('结束时间', end), field('任务名称', title), field('操作员', operator), field('关联订单', orderId));
    const preview = node('p', '', 'eq-change-preview'); preview.hidden = true; preview.setAttribute('aria-live', 'polite');
    const formStatus = node('p', '', 'eq-status'); formStatus.setAttribute('role', 'status'); formStatus.setAttribute('aria-live', 'polite');
    const save = node('button', '保存排期', 'eq-save'); save.type = 'submit'; save.disabled = true;
    const note = node('p', '改期会一次性校验并搬移整个任务，冲突时原排期保留。虚线是拟排时段，尚未保存。H2D 打印与激光共用一台机器；同一操作员不能同时监管两台激光机。', 'eq-help');
    form.append(formHeading, fields, preview, formStatus, save, note);
    root.append(header, status, hint, chart, detail, form);
    const currentWindow = () => WINDOWS.find(item => item.id === windowSelect.value) || WINDOWS[0];
    function modes(preferred) {
      const found = machines.find(item => item.id === machine.value);
      processMode.replaceChildren(...(found?.modes || []).map(value => new Option(value, value)));
      if (found?.modes.includes(preferred)) processMode.value = preferred;
      operator.required = processMode.value === '激光加工';
    }
    function draft() {
      const first = Date.parse(startDate.value + 'T' + start.value + ':00+08:00');
      const last = Date.parse(endDate.value + 'T' + end.value + ':00+08:00');
      if (!draftActive || !Number.isFinite(first) || !Number.isFinite(last) || last <= first) return null;
      const item = { id: selection?.task.id || 'draft-only', start: first, end: last, machineId: machine.value, mode: processMode.value,
        title: title.value.trim() || '待命名任务', operator: operator.value.trim(), orderId: orderId.value.trim() };
      if (selection && ['start', 'end', 'machineId', 'mode', 'title', 'operator', 'orderId'].every(key => item[key] === (selection.task[key] || ''))) return null;
      return item;
    }
    function knownConflict(candidate) {
      return tasks.find(other => other.id !== candidate.id && candidate.start < other.end && other.start < candidate.end &&
        (other.machineId === candidate.machineId || candidate.mode === '激光加工' && other.mode === candidate.mode && other.operator === candidate.operator));
    }
    function styleBar(el, projection) {
      el.style.left = projection.left + '%'; el.style.width = projection.width + '%';
      el.classList.toggle('eq-continues-before', projection.clippedBefore); el.classList.toggle('eq-continues-after', projection.clippedAfter);
    }
    function highlightSelected() {
      for (const el of chart.querySelectorAll('.eq-task')) {
        const active = el.dataset.taskId === selection?.task.id;
        el.classList.toggle('is-selected', active); el.setAttribute('aria-pressed', String(active));
      }
    }
    function updatePreview() {
      for (const ghost of chart.querySelectorAll('.eq-proposed')) ghost.remove();
      const candidate = draft();
      preview.hidden = !candidate;
      if (!candidate) return;
      const conflict = knownConflict(candidate);
      preview.classList.toggle('is-conflict', Boolean(conflict));
      preview.textContent = (selection ? '原：' + rangeText(selection.task) + '　→　拟改到：' : '拟添加：') + rangeText(candidate) +
        (conflict ? '。与“' + conflict.title + '”可能冲突，保存时还会由服务端核对。' : '。保存前请核对设备、工艺和操作员。');
      const projection = clipTask(candidate, day.value, currentWindow().from, currentWindow().to);
      const track = [...chart.querySelectorAll('.eq-track')].find(el => el.dataset.machineId === candidate.machineId);
      if (projection && track) {
        const ghost = node('div', selection ? '拟改时段' : '拟添加时段', 'eq-proposed' + (conflict ? ' is-conflict' : ''));
        ghost.setAttribute('aria-hidden', 'true'); styleBar(ghost, projection); track.append(ghost);
      }
    }
    function resetEditor() {
      selection = null; mutationId = ''; draftActive = false; detail.hidden = true; formHeading.textContent = '添加设备排期'; save.textContent = '保存排期';
      startDate.value = endDate.value = day.value; start.value = '10:00'; end.value = '12:00'; title.value = ''; orderId.value = ''; operator.value = user.name;
      formStatus.textContent = ''; highlightSelected(); updatePreview();
    }
    function selectTask(task) {
      if (submitting || !dataReady) return;
      selection = { task: { ...task }, sourceDate: loadedDate }; mutationId = ''; draftActive = true;
      machine.value = task.machineId; modes(task.mode); startDate.value = dateCN(task.start); start.value = timeCN(task.start);
      endDate.value = dateCN(task.end); end.value = timeCN(task.end); title.value = task.title; operator.value = task.operator || ''; orderId.value = task.orderId || '';
      detail.hidden = false; detailTitle.textContent = task.title; detailRange.textContent = rangeText(task);
      detailMeta.textContent = [machines.find(item => item.id === task.machineId)?.name, task.mode, '操作员：' + (task.operator || '未填写'),
        '版本 ' + (task.version || 1), task.orderId ? '订单：' + task.orderId : '', task.updatedBy ? '最近调整：' + task.updatedBy : task.createdBy ? '创建：' + task.createdBy : ''].filter(Boolean).join(' · ');
      formHeading.textContent = '调整已选任务 · 保留原编号'; save.textContent = '确认改期'; formStatus.textContent = '修改下方时间、设备或工艺后确认；未保存前原任务保持不变。';
      highlightSelected(); updatePreview();
    }
    function prefill(machineId, timestamp) {
      if (submitting || !dataReady) return;
      resetEditor(); machine.value = machineId; modes();
      startDate.value = dateCN(timestamp); start.value = timeCN(timestamp); endDate.value = dateCN(timestamp + 2 * 3600000); end.value = timeCN(timestamp + 2 * 3600000);
      draftActive = true; updatePreview(); formStatus.textContent = '已预填所选设备和时间，填写任务名称后保存。'; title.focus({ preventScroll: true });
      form.scrollIntoView?.({ behavior: motionAllowed() ? 'smooth' : 'auto', block: 'nearest' });
    }
    function renderTimeline(animate = false) {
      chart.replaceChildren();
      const scope = currentWindow(), width = scope.to - scope.from;
      const viewport = node('div', '', 'eq-viewport'); viewport.tabIndex = 0; viewport.setAttribute('aria-label', '设备时间轴，可横向滚动');
      const table = node('div', '', 'eq-timeline-table'), axis = node('div', '', 'eq-axis-row');
      axis.append(node('span', '物理设备 / 工艺', 'eq-axis-label'));
      const ruler = node('div', '', 'eq-ruler');
      for (let hour = scope.from; hour <= scope.to; hour += width > 12 ? 4 : 2) {
        const tick = node('span', String(hour).padStart(2, '0') + ':00', 'eq-tick'); tick.style.left = (hour - scope.from) / width * 100 + '%'; ruler.append(tick);
      }
      axis.append(ruler); table.append(axis);
      let sequence = 0;
      for (const item of machines) {
        const row = node('section', '', 'eq-row'), label = node('div', '', 'eq-machine');
        const allJobs = tasks.filter(task => task.machineId === item.id), visible = allJobs.filter(task => clipTask(task, day.value, scope.from, scope.to));
        const add = button('为此设备新增', 'eq-row-add'); add.onclick = () => prefill(item.id, dayStart(day.value) + scope.from * 3600000);
        label.append(node('strong', item.name), node('small', item.id === 'h2d' ? '打印 / 激光共用此机' : item.modes.join(' / ')), add);
        const track = node('div', '', 'eq-track'); track.dataset.machineId = item.id; track.setAttribute('role', 'group'); track.setAttribute('aria-label', item.name + '排期，空轨可点选；也可使用新增按钮与表单');
        track.style.setProperty('--eq-hours', width);
        if (!visible.length) track.append(node('span', allJobs.length ? allJobs.length + ' 个任务在当前视窗外，切换全天查看' : '空闲 · 点击时间安排任务', 'eq-track-empty'));
        for (const task of visible) {
          const projection = clipTask(task, day.value, scope.from, scope.to);
          const job = button('', 'eq-task eq-mode-' + (task.mode === '激光加工' ? 'laser' : task.mode === '维护' ? 'maintenance' : 'print'));
          job.dataset.taskId = task.id; styleBar(job, projection);
          job.setAttribute('aria-label', item.name + '，' + task.title + '，' + rangeText(task) + '，' + task.mode + (projection.fromPreviousDay ? '，接前一日任务' : '') + (projection.intoNextDay ? '，延续至次日' : '') + '；选择查看详情并改期');
          job.title = task.title + '\n' + rangeText(task) + '\n' + [task.mode, task.operator, task.orderId].filter(Boolean).join(' · ');
          job.append(node('strong', (projection.clippedBefore ? '↤ ' : '') + task.title + (projection.clippedAfter ? ' ↦' : '')),
            node('small', timeCN(task.start) + '–' + timeCN(task.end) + ' · ' + task.mode));
          if (animate && motionAllowed()) { job.classList.add('eq-enter'); job.style.animationDelay = Math.min(sequence++ * 25, 200) + 'ms'; }
          job.onclick = event => { event.stopPropagation(); selectTask(task); };
          track.append(job);
        }
        track.onclick = event => {
          if (event.target.closest('.eq-task') || submitting) return;
          const bounds = track.getBoundingClientRect(), ratio = Math.max(0, Math.min(.999, (event.clientX - bounds.left) / bounds.width));
          const minutes = Math.min(scope.to * 60 - 15, Math.floor((scope.from * 60 + ratio * width * 60) / 15) * 15);
          prefill(item.id, dayStart(day.value) + minutes * 60000);
        };
        row.append(label, track); table.append(row);
      }
      viewport.append(table); chart.append(viewport); highlightSelected(); updatePreview();
    }
    function taskElement(id) { return [...chart.querySelectorAll('.eq-task')].find(el => el.dataset.taskId === id); }
    async function load(animate = true) {
      const serial = ++generation; status.textContent = '正在读取排期…'; dataReady = false; loadedDate = ''; tasks = [];
      save.disabled = true; fields.disabled = true; cancel.disabled = true; chart.replaceChildren(node('p', '正在读取当前日期的排期…', 'eq-status'));
      try {
        const result = await call('equipmentDay', { date: day.value });
        if (serial !== generation || !root.contains(chart)) return false;
        loadedDate = result.date; machines = result.machines; tasks = result.tasks; dataReady = true;
        const chosen = machine.value; machine.replaceChildren(...machines.map(item => new Option(item.name, item.id)));
        if (machines.some(item => item.id === chosen)) machine.value = chosen;
        modes(processMode.value); renderTimeline(animate);
        status.textContent = result.date + ' · ' + tasks.length + ' 个任务 · ' + machines.length + ' 台物理设备' + (environment === 'demo' ? ' · 本机演示' : '');
        save.disabled = submitting; fields.disabled = submitting; cancel.disabled = submitting;
        if (pendingSavedTaskId && !submitting) {
          const saved = tasks.find(task => task.id === pendingSavedTaskId);
          if (saved) selectTask(saved); else resetEditor();
          pendingSavedTaskId = '';
        }
        return true;
      } catch (failure) {
        if (serial === generation) {
          status.textContent = failure.message || '排期读取失败，请刷新';
          chart.replaceChildren(node('p', '当前日期排期未读回。请点击“刷新排期”后再操作。', 'eq-status'));
        }
        return false;
      }
    }
    function busy(value) {
      submitting = value; fields.disabled = value || !dataReady; save.disabled = value || !dataReady; cancel.disabled = value || !dataReady; addNew.disabled = value;
      for (const el of [day, windowSelect, previousDay, nextDay, refresh]) el.disabled = value;
      save.textContent = value ? '正在保存…' : selection ? '确认改期' : '保存排期';
    }
    function flashConflict() {
      if (!motionAllowed()) return;
      form.classList.remove('eq-conflict-feedback'); void form.offsetWidth; form.classList.add('eq-conflict-feedback');
      setTimeout(() => form.classList.remove('eq-conflict-feedback'), 500);
    }
    form.addEventListener('input', () => { mutationId = ''; draftActive = true; formStatus.textContent = ''; updatePreview(); });
    machine.onchange = () => { modes(processMode.value); updatePreview(); };
    processMode.onchange = () => { operator.required = processMode.value === '激光加工'; updatePreview(); };
    startDate.onchange = () => { if (endDate.value < startDate.value) endDate.value = startDate.value; updatePreview(); };
    addNew.onclick = resetEditor;
    windowSelect.onchange = () => renderTimeline(false);
    async function changeDay(value) { day.value = value; resetEditor(); await load(); }
    day.onchange = () => changeDay(day.value);
    previousDay.onclick = () => changeDay(shiftDay(day.value, -1)); nextDay.onclick = () => changeDay(shiftDay(day.value, 1));
    refresh.onclick = () => load(false);
    cancel.onclick = async () => {
      if (!selection || submitting || !dataReady || !confirm('取消“' + selection.task.title + '”的整个排期？跨日任务也会一并取消。')) return;
      const chosen = selection; busy(true);
      try { await call('cancelEquipment', { date: chosen.sourceDate, id: chosen.task.id, expectedVersion: chosen.task.version || 1 }); resetEditor(); await load(false); formStatus.textContent = '已取消整个排期。'; }
      catch (failure) { formStatus.textContent = failure.message; flashConflict(); }
      finally { busy(false); }
    };
    form.onsubmit = async event => {
      event.preventDefault(); if (submitting || !dataReady) return;
      const values = Object.fromEntries(new FormData(form));
      mutationId ||= requestId();
      const editing = selection, oldRect = editing && taskElement(editing.task.id)?.getBoundingClientRect();
      const payload = editing ? { ...values, id: editing.task.id, date: editing.sourceDate, expectedVersion: editing.task.version || 1, requestId: mutationId } : { ...values, date: values.startDate, id: mutationId };
      busy(true);
      try {
        const result = await call(editing ? 'rescheduleEquipment' : 'scheduleEquipment', payload);
        const saved = result.task; mutationId = ''; day.value = dateCN(saved.start); pendingSavedTaskId = saved.id;
        const readBack = await load(false); busy(false);
        if (!readBack) {
          selection = null; draftActive = false; detail.hidden = true; preview.hidden = true;
          formStatus.textContent = '已保存，但时间轴读取失败。请点击“刷新排期”，确认最新排期后继续；请勿重复提交。';
          return;
        }
        pendingSavedTaskId = '';
        const latest = tasks.find(task => task.id === saved.id);
        if (latest) selectTask(latest); else resetEditor();
        formStatus.textContent = result.cancelled ? '该请求已处理，但任务后来已取消。请以当前时间轴为准。' : editing ? '改期已保存：' + rangeText(editing.task) + ' → ' + rangeText(saved) : '已保存排期：' + rangeText(saved);
        const moved = taskElement(saved.id), newRect = moved?.getBoundingClientRect();
        if (editing && oldRect && newRect && newRect.width && motionAllowed() && moved.animate) {
          moved.animate([{ transform: 'translate(' + (oldRect.left - newRect.left) + 'px,' + (oldRect.top - newRect.top) + 'px) scaleX(' + oldRect.width / newRect.width + ')' }, { transform: 'none' }],
            { duration: 380, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'none' });
        }
      } catch (failure) {
        formStatus.textContent = failure.message || '保存失败，原排期未改变'; flashConflict();
        if (failure.code === 'VERSION_CONFLICT') { await load(false); formStatus.textContent = '任务已有新版本，已刷新时间轴。请重新点选任务后改期；当前表单尚未覆盖任何排期。'; }
      } finally { busy(false); }
    };
    await load();
  }
  return { mount, clipTask, WINDOWS, dateCN, timeCN, shiftDay };
})();
if (typeof window !== 'undefined') window.Equipment = WorkshopEquipment;
if (typeof module !== 'undefined' && module.exports) module.exports = WorkshopEquipment;
