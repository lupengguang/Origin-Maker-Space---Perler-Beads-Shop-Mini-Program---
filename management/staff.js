/* Weekly staff roster. Every date is Asia/Shanghai (UTC+8); cells cycle through the four shifts. */
const WorkshopStaff = (() => {
  const CYCLE = ['morning', 'evening', 'full', 'rest', ''];
  const dateCN = ms => new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10);
  const dayStart = date => Date.parse(date + 'T00:00:00+08:00');
  const shiftDay = (date, amount) => dateCN(dayStart(date) + amount * 86400000);
  const mondayOf = date => {
    const weekday = new Date(dayStart(date) + 8 * 3600000).getUTCDay();
    return shiftDay(date, -((weekday + 6) % 7));
  };
  const monthDay = date => date.slice(5);
  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined && text !== '') el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function button(text, className) { const el = node('button', text, className); el.type = 'button'; return el; }
  function control(type, value, name) { const el = node('input'); el.type = type; el.name = name || ''; el.value = value || ''; return el; }
  function field(title, input) { const label = node('label'); label.append(node('span', title), input); return label; }

  async function mount(root, { call, user }) {
    root.replaceChildren();
    let data = null, start = mondayOf(dateCN(Date.now())), plan = {}, people = [], shifts = [], dirty = false, saving = false, totalCells = [];

    const range = node('strong', '—', 'st-range');
    const previous = button('上一周'), next = button('下一周'), current = button('本周'), refresh = button('刷新');
    const header = node('div', '', 'st-heading');
    header.append(previous, range, next, current, refresh);
    const legend = node('div', '', 'st-legend');
    const status = node('p', '', 'inline-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const scroller = node('div', '', 'st-scroll');
    const grid = node('table', '', 'st-grid');
    scroller.append(grid);
    const saveBar = node('div', '', 'st-savebar');
    const saveButton = button('保存整周', 'button button-primary'); saveButton.disabled = true;
    const dirtyNote = node('span', '', 'st-dirty');
    saveBar.append(saveButton, dirtyNote);

    const peopleForm = node('form', '', 'st-add');
    const nameInput = control('text', '', 'name'); nameInput.maxLength = 20; nameInput.placeholder = '例如：小林（兼职）'; nameInput.required = true;
    const noteInput = control('text', '', 'note'); noteInput.maxLength = 40; noteInput.placeholder = '可选，如：周末到店';
    const addButton = node('button', '加入排班', 'button button-soft'); addButton.type = 'submit';
    peopleForm.append(field('新增人员', nameInput), field('备注', noteInput), addButton);
    const roster = node('div', '', 'st-roster');
    const peopleBox = node('section', '', 'st-people');
    peopleBox.append(node('h3', '人员'), peopleForm, roster);

    const hint = node('p', '点格子按 早 → 晚 → 全 → 休 → 未排 循环切换；一周内的改动点「保存整周」一次提交。排班只做记录，不影响登录和设备排期。', 'st-help');
    root.append(header, legend, status, scroller, saveBar, peopleBox, hint);

    function paintLegend() {
      legend.replaceChildren(...shifts.map(shift => {
        const chip = node('span', '', 'st-chip st-' + shift.id);
        chip.append(node('b', shift.short), node('em', shift.name + ' ' + shift.time));
        return chip;
      }), (() => { const chip = node('span', '', 'st-chip st-none'); chip.append(node('b', '—'), node('em', '未排')); return chip; })());
    }
    function shiftOf(date, key) { return plan[date]?.[key] || ''; }
    function setShift(date, key, value) { (plan[date] ||= {}); if (value) plan[date][key] = value; else delete plan[date][key]; }
    function markDirty() {
      dirty = true; saveButton.disabled = saving;
      dirtyNote.textContent = '有未保存的改动';
      dirtyNote.classList.add('is-dirty');
    }
    function paintTotals() {
      if (!data) return;
      for (const entry of totalCells) {
        const working = people.filter(person => { const value = shiftOf(entry.date, person.key); return value && value !== 'rest'; }).length;
        const resting = people.filter(person => shiftOf(entry.date, person.key) === 'rest').length;
        entry.cell.textContent = String(working) + (resting ? ' / 休 ' + resting : '');
      }
    }
    function paintGrid() {
      grid.replaceChildren();
      totalCells = [];
      if (!data) return;
      const head = node('thead'), headRow = node('tr');
      const corner = node('th', '人员', 'st-corner'); corner.scope = 'col'; headRow.append(corner);
      for (const day of data.days) {
        const cell = node('th', '', 'st-day');
        cell.scope = 'col';
        cell.append(node('span', day.weekday, 'st-weekday'), node('span', monthDay(day.date), 'st-date'));
        if (day.date === dateCN(Date.now())) cell.classList.add('is-today');
        headRow.append(cell);
      }
      head.append(headRow); grid.append(head);
      const body = node('tbody');
      if (!people.length) {
        const row = node('tr'), cell = node('td', '还没有可排班的人员，先在下方添加兼职或使用门店账号。', 'st-placeholder');
        cell.colSpan = 8; row.append(cell); body.append(row);
      }
      for (const person of people) {
        const row = node('tr');
        const label = node('td', '', 'st-person');
        label.append(node('strong', person.name), node('span', person.role + (person.note ? ' · ' + person.note : '')));
        row.append(label);
        for (const day of data.days) {
          const cell = node('td', '', 'st-cell');
          const value = shiftOf(day.date, person.key);
          const shift = shifts.find(item => item.id === value);
          const pick = button(shift ? shift.short : '—', 'st-pick' + (shift ? ' st-' + shift.id : ' st-none'));
          pick.dataset.date = day.date; pick.dataset.key = person.key;
          pick.setAttribute('aria-label', person.name + ' ' + day.date + ' ' + (shift ? shift.name : '未排班') + '，点击切换');
          pick.addEventListener('click', () => {
            const current = shiftOf(day.date, person.key);
            const next = CYCLE[(CYCLE.indexOf(current) + 1) % CYCLE.length];
            setShift(day.date, person.key, next);
            const latest = shifts.find(item => item.id === next);
            pick.textContent = latest ? latest.short : '—';
            pick.className = 'st-pick ' + (latest ? 'st-' + latest.id : 'st-none');
            pick.setAttribute('aria-label', person.name + ' ' + day.date + ' ' + (latest ? latest.name : '未排班') + '，点击切换');
            paintTotals();
            markDirty();
          });
          cell.append(pick); row.append(cell);
        }
        body.append(row);
      }
      const total = node('tr', '', 'st-total');
      const totalLabel = node('td', '当班人数');
      total.append(totalLabel);
      for (const day of data.days) {
        const cell = node('td', '0');
        totalCells.push({ date: day.date, cell });
        total.append(cell);
      }
      body.append(total);
      grid.append(body);
      paintTotals();
    }
    function paintRoster() {
      const custom = people.filter(person => person.custom);
      roster.replaceChildren();
      if (!custom.length) { roster.append(node('p', '自定义人员（兼职、实习）可以加在这里，门店账号人员始终可排。', 'st-help')); return; }
      for (const person of custom) {
        const chip = node('span', '', 'st-person-chip');
        chip.append(node('b', person.name), node('em', person.note || '兼职'));
        const remove = button('×', 'st-remove');
        remove.setAttribute('aria-label', '从排班名单移除 ' + person.name);
        remove.addEventListener('click', async () => {
          remove.disabled = true;
          try { await call('staffRemove', { id: person.key.slice('staff:'.length) }); await load(start); status.textContent = '已移除 ' + person.name; }
          catch (error) { remove.disabled = false; status.textContent = error.message; status.classList.add('error'); }
        });
        chip.append(remove);
        roster.append(chip);
      }
    }
    function paint() {
      shifts = data.shifts || [];
      people = data.people || [];
      plan = {};
      for (const [date, entries] of Object.entries(data.plan || {})) plan[date] = { ...entries };
      range.textContent = monthDay(data.start) + ' — ' + monthDay(data.end) + '（周一起算）';
      dirty = false; dirtyNote.textContent = ''; dirtyNote.classList.remove('is-dirty');
      saveButton.disabled = true;
      paintLegend(); paintGrid(); paintRoster();
    }
    async function load(target) {
      status.classList.remove('error');
      status.textContent = '正在读取排班…';
      try {
        data = await call('staffWeek', { start: target });
        start = data.start;
        paint();
        status.textContent = '本机演示数据；改动只在保存后生效。';
      } catch (error) { status.classList.add('error'); status.textContent = error.message; }
    }

    previous.addEventListener('click', () => load(shiftDay(start, -7)));
    next.addEventListener('click', () => load(shiftDay(start, 7)));
    current.addEventListener('click', () => load(mondayOf(dateCN(Date.now()))));
    refresh.addEventListener('click', () => {
      if (dirty && !globalThis.confirm('有未保存的改动，刷新会丢弃它们，继续吗？')) return;
      load(start);
    });
    saveButton.addEventListener('click', async () => {
      if (!dirty || saving) return;
      saving = true; saveButton.disabled = true; saveButton.setAttribute('aria-busy', 'true');
      status.classList.remove('error');
      status.textContent = '正在保存…';
      const days = data.days.map(day => ({ date: day.date,
        entries: people.map(person => ({ key: person.key, name: person.name, shift: shiftOf(day.date, person.key) })).filter(entry => entry.shift) }));
      try {
        data = await call('staffSaveWeek', { start, days });
        paint();
        status.textContent = '已保存 ' + data.start + ' 起一周的排班';
      } catch (error) { status.classList.add('error'); status.textContent = error.message; saveButton.disabled = false; }
      finally { saving = false; saveButton.removeAttribute('aria-busy'); }
    });
    peopleForm.addEventListener('submit', async event => {
      event.preventDefault();
      const name = nameInput.value.trim();
      if (!name) { nameInput.focus(); return; }
      addButton.disabled = true;
      status.classList.remove('error');
      try {
        await call('staffAdd', { name, note: noteInput.value.trim() });
        nameInput.value = ''; noteInput.value = '';
        await load(start);
        status.textContent = '已加入 ' + name;
      } catch (error) { status.classList.add('error'); status.textContent = error.message; }
      finally { addButton.disabled = false; }
    });

    await load(start);
  }

  return { mount };
})();
if (typeof window !== 'undefined') window.WorkshopStaff = WorkshopStaff;
if (typeof module !== 'undefined' && module.exports) module.exports = WorkshopStaff;
