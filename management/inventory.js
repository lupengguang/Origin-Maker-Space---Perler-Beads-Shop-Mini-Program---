/* 物料库存：物料档案、出入库登记与最近流水。数量一律为整数，单位跟随物料档案。 */
const WorkshopInventory = (() => {
  const KINDS = { in: '入库', out: '出库', adjust: '盘点调整' };
  const timeCN = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Date(date.getTime() + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
  };
  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined && text !== '') el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function button(text, className) { const el = node('button', text, className); el.type = 'button'; return el; }
  function control(type, value, name) { const el = node('input'); el.type = type; el.name = name || ''; el.value = value === undefined ? '' : value; return el; }
  function field(title, input) { const label = node('label'); label.append(node('span', title), input); return label; }
  function select(name) { const el = node('select'); el.name = name || ''; return el; }

  async function mount(root, { call }) {
    root.replaceChildren();
    let data = null, selectedId = '', busyFlag = false;

    const metrics = node('div', '', 'inv-metrics');
    const alert = node('p', '', 'inv-alert'); alert.hidden = true;
    const status = node('p', '', 'inline-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const refresh = button('刷新库存');
    const head = node('div', '', 'inv-heading');
    head.append(metrics, refresh);

    const tableWrap = node('div', '', 'table-wrap');
    const table = node('table', '', 'order-table inv-table');
    const tbody = node('tbody');
    const thead = node('thead'), headRow = node('tr');
    for (const label of ['物料', '分类', '单位', '库存', '安全库存', '状态', '操作']) { const th = node('th', label); th.scope = 'col'; headRow.append(th); }
    thead.append(headRow);
    table.append(thead, tbody);
    const emptyState = node('div', '还没有物料档案，先在下方新增一项。', 'empty-state'); emptyState.hidden = true;
    tableWrap.append(table, emptyState);

    const moveForm = node('form', '', 'inv-form');
    const moveHeading = node('h3', '登记出入库');
    const materialPick = select('materialId');
    const kindPick = select('kind');
    for (const [id, name] of Object.entries(KINDS)) kindPick.append(new Option(name, id));
    const quantity = control('number', '', 'quantity'); quantity.min = '0'; quantity.step = '1'; quantity.required = true;
    const note = control('text', '', 'note'); note.maxLength = 60; note.placeholder = '可选，如：到货 / 领用 / 月末盘点';
    const moveSubmit = node('button', '保存记录', 'button button-primary'); moveSubmit.type = 'submit';
    moveForm.append(moveHeading, field('物料', materialPick), field('类型', kindPick), field('数量', quantity), field('备注', note), moveSubmit);

    const createForm = node('form', '', 'inv-form');
    const createHeading = node('h3', '新增物料');
    const nameInput = control('text', '', 'name'); nameInput.maxLength = 30; nameInput.required = true; nameInput.placeholder = '例如：拼豆 5mm 白色';
    const categoryPick = select('category');
    const unitPick = select('unit');
    const safeStock = control('number', '', 'safeStock'); safeStock.min = '0'; safeStock.step = '1'; safeStock.value = '0';
    const initialStock = control('number', '', 'stock'); initialStock.min = '0'; initialStock.step = '1'; initialStock.value = '0';
    const createSubmit = node('button', '保存物料', 'button button-soft'); createSubmit.type = 'submit';
    createForm.append(createHeading, field('名称', nameInput), field('分类', categoryPick), field('单位', unitPick),
      field('安全库存', safeStock), field('初始库存', initialStock), createSubmit);

    const forms = node('div', '', 'inv-forms'); forms.append(moveForm, createForm);
    const logsBox = node('section', '', 'inv-logs');
    const logsHeading = node('h3', '最近出入库');
    const logsTable = node('table', '', 'order-table inv-logs-table');
    const logsBody = node('tbody');
    const logsHead = node('thead'), logsHeadRow = node('tr');
    for (const label of ['时间', '物料', '类型', '数量（变动前后）', '经手人', '备注']) { const th = node('th', label); th.scope = 'col'; logsHeadRow.append(th); }
    logsHead.append(logsHeadRow);
    logsTable.append(logsHead, logsBody);
    const logsWrap = node('div', '', 'table-wrap'); logsWrap.append(logsTable);
    logsBox.append(logsHeading, logsWrap);
    const hint = node('p', '数量按物料单位记录；出库不能超过当前库存。低于安全库存的物料会在上方提醒。', 'inv-help');
    root.append(head, alert, status, tableWrap, forms, logsBox, hint);

    function paintHead() {
      const summary = data.summary || { count: 0, lowCount: 0, totalStock: 0 };
      metrics.replaceChildren(
        (() => { const card = node('div', '', 'inv-metric'); card.append(node('span', '物料种类'), node('strong', String(summary.count))); return card; })(),
        (() => { const card = node('div', '', 'inv-metric' + (summary.lowCount ? ' is-low' : '')); card.append(node('span', '低于安全库存'), node('strong', String(summary.lowCount))); return card; })(),
        (() => { const card = node('div', '', 'inv-metric'); card.append(node('span', '库存合计（按单位累计）'), node('strong', String(summary.totalStock))); return card; })()
      );
      if (summary.lowCount) {
        alert.hidden = false;
        alert.textContent = '需要补货：' + (summary.lowNames || []).join('、') + (summary.lowCount > (summary.lowNames || []).length ? ' 等 ' + summary.lowCount + ' 项' : '');
      } else alert.hidden = true;
    }
    function paintTable() {
      tbody.replaceChildren();
      const materials = data.materials || [];
      emptyState.hidden = materials.length > 0;
      table.hidden = materials.length === 0;
      for (const item of materials) {
        const row = node('tr');
        if (item.id === selectedId) row.classList.add('is-selected');
        const nameCell = node('td');
        nameCell.append(node('strong', item.name), node('span', item.category, 'inv-sub'));
        row.append(nameCell,
          node('td', item.category),
          node('td', item.unit),
          node('td', String(item.stock), item.stock <= item.safeStock ? 'inv-low-number' : ''),
          node('td', String(item.safeStock)));
        const state = node('td');
        state.append(node('span', item.stock <= item.safeStock ? '偏低' : '充足', 'badge ' + (item.stock <= item.safeStock ? 'red' : 'green')));
        row.append(state);
        const actions = node('td', '', 'inv-actions');
        for (const kind of ['in', 'out', 'adjust']) {
          const pick = button(KINDS[kind], 'button button-white inv-mini');
          pick.addEventListener('click', () => {
            selectedId = item.id;
            materialPick.value = item.id;
            kindPick.value = kind;
            quantity.value = '';
            note.value = '';
            paintTable();
            quantity.focus();
            status.classList.remove('error');
            status.textContent = '正在为「' + item.name + '」登记' + KINDS[kind] + '，当前库存 ' + item.stock + ' ' + item.unit;
          });
          actions.append(pick);
        }
        row.append(actions);
        tbody.append(row);
      }
      const current = materials.find(item => item.id === materialPick.value) || materials[0];
      materialPick.replaceChildren(...materials.map(item => new Option(item.name + '（' + item.stock + ' ' + item.unit + '）', item.id)));
      if (current) materialPick.value = current.id;
      moveSubmit.disabled = materials.length === 0;
      quantity.disabled = materials.length === 0;
    }
    function paintLogs() {
      logsBody.replaceChildren();
      for (const entry of data.logs || []) {
        const row = node('tr');
        row.append(node('td', timeCN(entry.at)), node('td', entry.materialName),
          node('td', KINDS[entry.kind] || entry.kind),
          node('td', (entry.kind === 'out' ? '-' : entry.kind === 'in' ? '+' : '') + Math.abs(entry.quantity) + '（' + entry.before + ' → ' + entry.after + '）'),
          node('td', entry.actor || '—'), node('td', entry.note || '—'));
        logsBody.append(row);
      }
      if (!(data.logs || []).length) {
        const row = node('tr'), cell = node('td', '还没有出入库记录。', 'muted'); cell.colSpan = 6; row.append(cell); logsBody.append(row);
      }
    }
    function paint() {
      paintHead();
      paintTable();
      paintLogs();
    }
    async function load(message) {
      status.classList.remove('error');
      status.textContent = message || '正在读取库存…';
      try {
        data = await call('materialList', {});
        if (!categoryPick.options.length) categoryPick.append(...(data.categories || []).map(value => new Option(value, value)));
        if (!unitPick.options.length) unitPick.append(...(data.units || []).map(value => new Option(value, value)));
        paint();
        if (!message) status.textContent = '库存保存在本机演示数据中。';
      } catch (error) { status.classList.add('error'); status.textContent = error.message; }
    }

    refresh.addEventListener('click', () => load());
    moveForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (busyFlag) return;
      const target = (data.materials || []).find(item => item.id === materialPick.value);
      if (!target) return;
      if (quantity.value === '' || Number(quantity.value) < 0) { quantity.focus(); return; }
      busyFlag = true; moveSubmit.disabled = true;
      status.classList.remove('error');
      try {
        const result = await call('materialMove', { id: target.id, kind: kindPick.value, quantity: Number(quantity.value), note: note.value.trim() });
        selectedId = target.id;
        quantity.value = ''; note.value = '';
        await load('已登记「' + target.name + '」' + KINDS[kindPick.value] + '，当前库存 ' + result.material.stock + ' ' + target.unit);
      } catch (error) { status.classList.add('error'); status.textContent = error.message; moveSubmit.disabled = false; }
      finally { busyFlag = false; moveSubmit.disabled = !(data && (data.materials || []).length); }
    });
    createForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (busyFlag) return;
      const name = nameInput.value.trim();
      if (!name) { nameInput.focus(); return; }
      busyFlag = true; createSubmit.disabled = true;
      status.classList.remove('error');
      try {
        await call('materialSave', { name, category: categoryPick.value, unit: unitPick.value,
          safeStock: Number(safeStock.value || 0), stock: Number(initialStock.value || 0) });
        nameInput.value = ''; safeStock.value = '0'; initialStock.value = '0';
        await load('已新增物料「' + name + '」');
      } catch (error) { status.classList.add('error'); status.textContent = error.message; }
      finally { busyFlag = false; createSubmit.disabled = false; }
    });

    await load();
  }

  return { mount };
})();
if (typeof window !== 'undefined') window.WorkshopInventory = WorkshopInventory;
if (typeof module !== 'undefined' && module.exports) module.exports = WorkshopInventory;
