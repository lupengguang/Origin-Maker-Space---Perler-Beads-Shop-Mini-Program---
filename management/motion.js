(function () {
  'use strict';
  const byId = id => document.getElementById(id);
  const system = window.matchMedia('(prefers-reduced-motion: reduce)');
  const key = 'origin.management.reduceMotion';
  let reduce = false;
  try { reduce = localStorage.getItem(key) === 'true'; } catch (_) { /* Preference stays in memory. */ }
  const easing = 'cubic-bezier(.2,.75,.22,1)';
  const running = new Set();

  function syncPreference() {
    const reduced = system.matches || reduce;
    document.documentElement.dataset.motion = reduced ? 'off' : 'on';
    const toggle = byId('motion-toggle');
    toggle.setAttribute('aria-pressed', String(reduced));
    toggle.textContent = system.matches ? '已跟随系统减弱动效' : reduced ? '动效已减少' : '减少动效';
    toggle.disabled = system.matches;
    if (reduced) for (const anim of document.getAnimations?.() || []) anim.cancel();
  }
  byId('motion-toggle').addEventListener('click', () => {
    reduce = !reduce;
    try { localStorage.setItem(key, String(reduce)); } catch (_) { /* Browser storage is optional. */ }
    syncPreference();
  });
  system.addEventListener('change', syncPreference);
  syncPreference();

  function play(target, frames, duration, delay = 0) {
    if (!target?.animate || document.documentElement.dataset.motion === 'off') return;
    const animation = target.animate(frames, { duration, delay, easing, fill: 'backwards' });
    running.add(animation);
    animation.finished.catch(() => {}).finally(() => running.delete(animation));
    return animation;
  }
  function enterView(name) {
    for (const a of running) a.cancel();
    const view = byId(name + '-view');
    play(view, [{ opacity: .45, transform: 'translateY(9px)' }, { opacity: 1, transform: 'none' }], 260);
    if (name === 'overview') {
      const stages = Array.from(byId('flow-stages').children);
      stages.forEach((stage, index) => {
        play(stage.querySelector('.flow-line'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 260, 50 + index * 60);
        play(stage.querySelector('.flow-node'), [{ transform: 'scale(.55)' }, { transform: 'scale(1.18)', offset: .65 }, { transform: 'scale(1)' }], 310, 60 + index * 60);
        play(stage.querySelector('.flow-numbers'), [{ opacity: .3, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], 260, 75 + index * 60);
      });
    }
  }
  function enterDialog(dialog) {
    play(dialog, [{ opacity: .4, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], 200);
  }
  function renderFlow(orders, openStage) {
    const root = byId('flow-stages');
    const counts = new Map();
    orders.forEach(order => {
      const stage = window.OrderBoard.stageFor(order);
      counts.set(stage, (counts.get(stage) || 0) + 1);
    });
    for (const { id, label } of window.OrderBoard.stages) {
      let stage = root.querySelector('[data-stage="' + id + '"]');
      if (!stage) {
        stage = document.createElement('button');
        stage.type = 'button';
        stage.className = 'flow-stage';
        stage.dataset.stage = id;
        const node = document.createElement('i'), line = document.createElement('i');
        node.className = 'flow-node'; line.className = 'flow-line';
        node.setAttribute('aria-hidden', 'true'); line.setAttribute('aria-hidden', 'true');
        const numbers = document.createElement('div'), count = document.createElement('b'), text = document.createElement('span');
        numbers.className = 'flow-numbers'; text.textContent = label;
        numbers.append(count, text); stage.append(line, node, numbers); root.append(stage);
        stage.addEventListener('click', () => openStage(id));
      }
      const count = counts.get(id) || 0;
      stage.querySelector('b').textContent = String(count);
      stage.classList.toggle('has-orders', count > 0);
      stage.setAttribute('aria-label', label + '，' + count + ' 笔，前往看板');
    }
  }

  function setupSearch({ getItems, active }) {
    const dialog = byId('quick-dialog'), input = byId('quick-input'), list = byId('quick-results');
    let matches = [], selected = -1;
    function select(index, scroll) {
      selected = index;
      Array.from(list.children).forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
      if (index < 0) { input.removeAttribute('aria-activedescendant'); return; }
      const row = list.children[index];
      input.setAttribute('aria-activedescendant', row.id);
      if (scroll) row.scrollIntoView({ block: 'nearest' });
    }
    function choose(index) {
      const match = matches[index];
      if (!match) return;
      dialog.close();
      match.run();
    }
    function search() {
      const query = input.value.trim().toLocaleLowerCase();
      const all = getItems(query);
      matches = all.slice(0, 14);
      list.replaceChildren();
      matches.forEach((item, index) => {
        const row = document.createElement('div'), summary = document.createElement('div');
        const name = document.createElement('strong'), hint = document.createElement('span'), type = document.createElement('span');
        row.id = 'quick-hit-' + index; row.className = 'quick-hit'; row.setAttribute('role', 'option');
        type.className = 'quick-type'; type.textContent = item.kind;
        name.textContent = item.name; hint.textContent = item.hint; summary.append(name, hint);
        row.append(type, summary); list.append(row);
        row.addEventListener('pointerdown', e => e.preventDefault());
        row.addEventListener('click', () => choose(index));
      });
      if (matches.length) byId('quick-status').textContent = (all.length > matches.length ? '显示前 ' + matches.length + ' 项，继续输入可缩小范围。' : matches.length + ' 项结果。') + ' 使用上下键选择，回车打开。';
      else byId('quick-status').textContent = '没有找到匹配项。可试项目名、客户姓名或完整订单号。';
      select(matches.length ? 0 : -1, false);
    }
    function open() {
      if (!active() || document.querySelector('dialog[open]')) return;
      input.value = ''; search(); dialog.showModal(); input.focus(); enterDialog(dialog);
    }
    byId('quick-open').addEventListener('click', open);
    byId('quick-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { matches = []; input.value = ''; list.replaceChildren(); });
    input.addEventListener('input', search);
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229 || !matches.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        select((selected + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length, true);
      } else if (e.key === 'Enter') { e.preventDefault(); choose(selected); }
    });
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k' && active()) {
        e.preventDefault();
        if (dialog.open) dialog.close(); else open();
      }
    });
  }
  window.AdminMotion = { enterView, enterDialog, renderFlow, setupSearch };
})();
