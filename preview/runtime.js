(function (global) {
  'use strict';

  // A development bridge for this repository's trusted WXML / CommonJS sources.
  // It deliberately does not provide cloud execution or browser payment support.
  const STORAGE_PREFIX = 'origin-maker-preview:v1:';
  const TAGS = { image: 'img', view: 'wx-view', text: 'wx-text', button: 'wx-button', 'scroll-view': 'wx-scroll-view', picker: 'wx-picker' };
  const HTML_VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const expressionCache = new Map();
  const cleanRoute = route => String(route || '').replace(/^\//, '').replace(/\.wxml$/, '');
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

  function normalizePath(path) {
    const result = [];
    String(path).split('/').forEach(part => { if (part === '..') result.pop(); else if (part && part !== '.') result.push(part); });
    return '/' + result.join('/');
  }

  function parseURL(url) {
    const [pathname, search = ''] = String(url || '').split('?');
    return { route: cleanRoute(pathname), query: Object.fromEntries(new URLSearchParams(search)) };
  }

  function expression(source, scope) {
    let fn = expressionCache.get(source);
    if (!fn) {
      // These expressions come exclusively from the checked-in local templates.
      fn = new Function('scope', 'with (scope) { return (' + source + '); }');
      expressionCache.set(source, fn);
    }
    return fn(scope);
  }

  function value(source, scope) {
    if (source === null || source === undefined) return '';
    const trimmed = String(source).trim();
    const pure = trimmed.startsWith('{{') && trimmed.endsWith('}}') && trimmed.indexOf('}}') === trimmed.length - 2;
    if (pure) return expression(trimmed.slice(2, -2), scope);
    return String(source).replace(/\{\{([\s\S]*?)\}\}/g, (_, code) => {
      const evaluated = expression(code, scope);
      return evaluated === null || evaluated === undefined ? '' : String(evaluated);
    });
  }

  function expandSelfClosing(source) {
    // WXML permits <textarea /> and custom self-closing components. HTML only
    // honors the slash for void elements; expand the others before HTML parsing.
    return String(source).replace(/<([a-z][\w:-]*)((?:[^"'<>]|"[^"]*"|'[^']*')*)\/>/gi, (tagSource, tag, attributes) => HTML_VOID_TAGS.has(tag.toLowerCase()) ? tagSource : '<' + tag + attributes + '></' + tag + '>');
  }

  function parseTemplate(source) {
    const template = document.createElement('template');
    template.innerHTML = expandSelfClosing(source);
    function describe(node) {
      if (node.nodeType === Node.TEXT_NODE) return { text: node.textContent };
      if (node.nodeType !== Node.ELEMENT_NODE) return null;
      return { tag: node.tagName.toLowerCase(), attrs: Object.fromEntries(Array.from(node.attributes, a => [a.name, a.value])), children: Array.from(node.childNodes, describe).filter(Boolean) };
    }
    return Array.from(template.content.childNodes, describe).filter(Boolean);
  }

  class Runtime {
    constructor(manifest, options) {
      this.manifest = manifest;
      this.options = options || {};
      this.mount = typeof this.options.mount === 'string' ? document.querySelector(this.options.mount) : this.options.mount;
      if (!this.mount) throw new Error('MiniPreview requires a mount element');
      this.mount.classList.add('mini-page');
      this.cache = new Map();
      this.tabs = new Map();
      this.stack = [];
      this.layers = new Set();
      this.errors = new Set();
      this.memoryStorage = new Map();
      this.storageUnavailable = false;
      this.storageWarningShown = false;
      this.wx = this.createWx();
      this.app = { globalData: {} };
      this.app.globalData.config = this.require('/app.config.js', '/');
      this.appStyle = document.createElement('style');
      this.appStyle.dataset.miniPreview = 'app';
      this.appStyle.textContent = manifest.appWXSS || '';
      this.pageStyle = document.createElement('style');
      this.pageStyle.dataset.miniPreview = 'page';
      document.head.append(this.appStyle, this.pageStyle);
      const appConfig = manifest.appConfig || {};
      this.tabRoutes = (appConfig.tabBar && appConfig.tabBar.list || []).map(tab => cleanRoute(tab.pagePath));
      if (!this.tabRoutes.length) this.tabRoutes = ['pages/home/index', 'pages/booking/index', 'pages/orders/index'];
      const first = appConfig.pages && appConfig.pages[0] || 'pages/home/index';
      this.go(first, {}, 'switchTab');
    }

    require(request, parent) {
      let path = request.startsWith('/') ? normalizePath(request) : normalizePath((parent || '/').slice(0, (parent || '/').lastIndexOf('/') + 1) + request);
      if (!/\.js$/.test(path)) path += '.js';
      if (this.cache.has(path)) return this.cache.get(path).exports;
      const source = this.manifest.modules && this.manifest.modules[path];
      if (typeof source !== 'string') throw new Error('Preview module is missing: ' + path);
      const module = { exports: {} };
      this.cache.set(path, module);
      try { this.execute(source, path, module); }
      catch (error) { this.cache.delete(path); throw error; }
      return module.exports;
    }

    execute(source, path, module, capture) {
      const run = new Function('require', 'module', 'exports', 'Page', 'App', 'getApp', 'wx', source + '\n//# sourceURL=mini-preview' + path);
      run(request => this.require(request, path), module, module.exports, definition => { if (capture) capture(definition); }, definition => Object.assign(this.app, definition), () => this.app, this.wx);
    }

    createPage(route, query) {
      const source = this.manifest.pages && this.manifest.pages[route];
      if (!source) throw new Error('Preview page is missing: ' + route);
      let definition;
      this.execute(source.js, '/' + route + '.js', { exports: {} }, captured => { definition = captured; });
      if (!definition) throw new Error('Page() was not called by ' + route);
      const page = Object.assign({}, definition);
      page.data = clone(definition.data || {});
      page.__route = route;
      page.__query = Object.assign({}, query);
      page.__source = source;
      page.__template = parseTemplate(source.wxml || '');
      page.__loaded = false;
      page.setData = (patch, callback) => {
        Object.entries(patch || {}).forEach(([key, next]) => {
          if (!key.includes('.') && !key.includes('[')) page.data[key] = next;
          else {
            const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
            let cursor = page.data;
            parts.slice(0, -1).forEach((part, index) => { if (!cursor[part]) cursor[part] = /^\d+$/.test(parts[index + 1]) ? [] : {}; cursor = cursor[part]; });
            cursor[parts[parts.length - 1]] = next;
          }
        });
        if (callback) (page.__renderCallbacks || (page.__renderCallbacks = [])).push(callback);
        if (this.current() === page) this.scheduleRender();
        else if (callback) Promise.resolve().then(() => callback.call(page));
      };
      return page;
    }

    current() { return this.stack[this.stack.length - 1]; }

    lifecycle(page, name, argument) {
      if (!page || typeof page[name] !== 'function') return;
      try {
        const result = page[name].call(page, argument);
        if (result && typeof result.catch === 'function') result.catch(error => this.report(error));
      } catch (error) { this.report(error); }
    }

    go(route, query, mode) {
      route = cleanRoute(route);
      if (!this.manifest.pages[route]) { this.report(new Error('找不到预览页面：' + route)); return; }
      const previous = this.current();
      this.lifecycle(previous, 'onHide');
      let page;
      if (mode === 'switchTab') {
        this.stack.forEach(old => { if (!this.tabRoutes.includes(old.__route)) this.lifecycle(old, 'onUnload'); });
        page = this.tabs.get(route);
        if (!page) { page = this.createPage(route, query || {}); if (this.tabRoutes.includes(route)) this.tabs.set(route, page); }
        this.stack = [page];
      } else {
        page = this.createPage(route, query || {});
        if (mode === 'redirectTo' && this.stack.length) this.lifecycle(this.stack.pop(), 'onUnload');
        this.stack.push(page);
      }
      this.pageStyle.textContent = page.__source.wxss || '';
      this.__fresh = true;
      this.render();
      if (!page.__loaded) { page.__loaded = true; this.lifecycle(page, 'onLoad', page.__query); }
      this.lifecycle(page, 'onShow');
      this.scheduleRender();
      global.scrollTo(0, 0);
      this.emitRoute();
      return page;
    }

    navigate(route, query) {
      const parsed = parseURL(route);
      return this.go(parsed.route, query || parsed.query, this.tabRoutes.includes(parsed.route) ? 'switchTab' : 'navigateTo');
    }

    navigateBack(delta) {
      const count = Math.max(1, Number(delta) || 1);
      if (this.stack.length <= 1) return this.go('pages/home/index', {}, 'switchTab');
      this.lifecycle(this.current(), 'onHide');
      for (let i = 0; i < count && this.stack.length > 1; i++) this.lifecycle(this.stack.pop(), 'onUnload');
      const page = this.current();
      this.pageStyle.textContent = page.__source.wxss || '';
      this.__fresh = true;
      this.render();
      this.lifecycle(page, 'onShow');
      this.scheduleRender();
      global.scrollTo(0, 0);
      this.emitRoute();
      return page;
    }

    emitRoute() {
      const page = this.current();
      if (page && typeof this.options.onRouteChange === 'function') this.options.onRouteChange({ route: page.__route, query: clone(page.__query), config: Object.assign({}, page.__source.config || {}, page.__title ? { navigationBarTitleText: page.__title } : {}), canGoBack: this.stack.length > 1 });
    }

    scheduleRender() {
      if (this.renderFrame) return;
      this.renderFrame = requestAnimationFrame(() => { this.renderFrame = null; this.render(); });
    }

    report(error) {
      console.error('[MiniPreview]', error);
      this.toast({ title: error && (error.message || error.errMsg) || '预览操作未完成', duration: 3500 });
    }

    render() {
      const page = this.current();
      if (!page) return;
      const active = document.activeElement;
      const focused = active && this.mount.contains(active) ? { key: active.dataset.mpFocusKey, start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection } : null;
      try {
        const tree = this.renderChildren(page.__template, page.data, page, 'root');
        if (this.__fresh) { this.mount.replaceChildren(tree); this.__fresh = false; }
        else this.patchChildren(this.mount, tree);
        if (focused && focused.key) {
          const input = Array.from(this.mount.querySelectorAll('[data-mp-focus-key]')).find(node => node.dataset.mpFocusKey === focused.key);
          if (input) {
            input.focus({ preventScroll: true });
            if (focused.start !== null && typeof input.setSelectionRange === 'function') { try { input.setSelectionRange(focused.start, focused.end, focused.direction || 'none'); } catch (_) {} }
          }
        }
        const callbacks = page.__renderCallbacks || [];
        page.__renderCallbacks = [];
        callbacks.forEach(callback => callback.call(page));
      } catch (error) {
        const key = page.__route + ':' + error.message;
        if (!this.errors.has(key)) { this.errors.add(key); this.report(error); }
        const box = document.createElement('div');
        box.className = 'mini-runtime-error';
        box.textContent = '此页面暂时无法预览：' + error.message;
        this.mount.replaceChildren(box);
      }
    }

    patchChildren(container, source) {
      const oldNodes = Array.from(container.childNodes);
      const newNodes = Array.from(source.childNodes);
      newNodes.forEach((node, index) => {
        const previous = oldNodes[index];
        if (previous) this.patchNode(previous, node);
        else container.append(node);
      });
      for (let index = newNodes.length; index < oldNodes.length; index++) oldNodes[index].remove();
    }

    patchNode(previous, next) {
      if (next.nodeType === 3) {
        if (previous.nodeType !== 3) previous.replaceWith(next);
        else if (previous.nodeValue !== next.nodeValue) previous.nodeValue = next.nodeValue;
        return;
      }
      if (previous.nodeType !== 1 || previous.tagName !== next.tagName) { previous.replaceWith(next); return; }
      Array.from(previous.attributes).forEach(attribute => { if (!next.hasAttribute(attribute.name)) previous.removeAttribute(attribute.name); });
      Array.from(next.attributes).forEach(attribute => { if (previous.getAttribute(attribute.name) !== attribute.value) previous.setAttribute(attribute.name, attribute.value); });
      if ('disabled' in previous && previous.disabled !== next.disabled) previous.disabled = next.disabled;
      if (['INPUT', 'TEXTAREA'].includes(previous.tagName) && previous.value !== next.value) previous.value = next.value;
      previous.__miniDataset = next.__miniDataset;
      const scrollTarget = next.getAttribute('scroll-into-view');
      if (scrollTarget && previous.getAttribute('scroll-into-view') !== scrollTarget) {
        setTimeout(() => {
          const targetNode = previous.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape(scrollTarget) : scrollTarget));
          if (targetNode) previous.scrollTo({ left: Math.max(0, targetNode.offsetLeft - 12), behavior: 'smooth' });
        }, 30);
      }
      this.patchChildren(previous, next);
    }

    renderChildren(children, scope, page, path) {
      const fragment = document.createDocumentFragment();
      let chain = null;
      children.forEach((node, index) => {
        const at = path + '/' + index;
        if (node.text !== undefined) {
          if (node.text.trim()) { fragment.append(document.createTextNode(value(node.text, scope))); chain = null; }
          return;
        }
        const attrs = node.attrs;
        if (Object.prototype.hasOwnProperty.call(attrs, 'wx:if')) {
          const pass = Boolean(value(attrs['wx:if'], scope));
          chain = { matched: pass };
          if (pass) fragment.append(this.renderNode(node, scope, page, at, true));
        } else if (Object.prototype.hasOwnProperty.call(attrs, 'wx:elif')) {
          const pass = !!chain && !chain.matched && Boolean(value(attrs['wx:elif'], scope));
          if (pass) { chain.matched = true; fragment.append(this.renderNode(node, scope, page, at, true)); }
        } else if (Object.prototype.hasOwnProperty.call(attrs, 'wx:else')) {
          if (chain && !chain.matched) { chain.matched = true; fragment.append(this.renderNode(node, scope, page, at, true)); }
        } else { chain = null; fragment.append(this.renderNode(node, scope, page, at, true)); }
      });
      return fragment;
    }

    renderNode(node, scope, page, path, skipCondition, skipLoop) {
      if (node.text !== undefined) return document.createTextNode(value(node.text, scope));
      const attrs = node.attrs;
      if (!skipLoop && Object.prototype.hasOwnProperty.call(attrs, 'wx:for')) {
        const fragment = document.createDocumentFragment();
        const collection = value(attrs['wx:for'], scope) || [];
        const entries = Array.isArray(collection) ? collection.map((item, index) => [index, item]) : Object.entries(collection);
        entries.forEach(([index, item]) => {
          const local = Object.create(scope);
          local[attrs['wx:for-item'] || 'item'] = item;
          local[attrs['wx:for-index'] || 'index'] = index;
          const key = attrs['wx:key'] === '*this' ? item : attrs['wx:key'] && item && item[attrs['wx:key']];
          fragment.append(this.renderNode(node, local, page, path + '/item-' + (key === undefined ? index : key), false, true));
        });
        return fragment;
      }
      if (!skipCondition && Object.prototype.hasOwnProperty.call(attrs, 'wx:if') && !value(attrs['wx:if'], scope)) return document.createDocumentFragment();
      if (node.tag === 'block') return this.renderChildren(node.children, scope, page, path);
      const element = document.createElement(TAGS[node.tag] || node.tag);
      const dataset = {};
      Object.entries(attrs).forEach(([name, source]) => {
        if (name.startsWith('wx:') || /^(bind|catch)/.test(name)) return;
        const evaluated = value(source, scope);
        if (name.startsWith('data-')) {
          const key = name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
          dataset[key] = evaluated;
          element.setAttribute(name, String(evaluated === undefined || evaluated === null ? '' : evaluated));
        } else if (name === 'disabled') {
          if (source === '' || Boolean(evaluated) && evaluated !== 'false') { element.setAttribute('disabled', ''); if ('disabled' in element) element.disabled = true; }
        } else if (name === 'value' && ['input', 'textarea'].includes(node.tag)) {
          element.value = evaluated === undefined || evaluated === null ? '' : String(evaluated);
        } else if (evaluated !== false && evaluated !== undefined && evaluated !== null) {
          if (name === 'type' && node.tag === 'input' && evaluated === 'number') { element.type = 'text'; element.inputMode = 'numeric'; }
          else element.setAttribute(name, String(evaluated));
        }
      });
      element.__miniDataset = dataset;
      if (['input', 'textarea'].includes(node.tag)) {
        element.dataset.mpFocusKey = path + ':' + (dataset.field || '');
        if (node.tag === 'textarea') element.rows = 5;
        element.autocomplete = 'off';
      }
      if (node.tag === 'button') {
        element.setAttribute('role', 'button');
        element.tabIndex = element.hasAttribute('disabled') ? -1 : 0;
        element.setAttribute('aria-disabled', String(element.hasAttribute('disabled')));
        element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); element.click(); } });
      }
      element.append(this.renderChildren(node.children, scope, page, path));
      const events = Object.entries(attrs).filter(([name]) => /^(bind|catch)(:?tap|:?input|:?change)$/.test(name));
      const dispatch = (kind, event, detail) => {
        events.filter(([name]) => name.replace(/^(bind|catch):?/, '') === kind).forEach(([name, handler]) => {
          if (element.hasAttribute('disabled')) { event.preventDefault(); return; }
          if (name.startsWith('catch')) event.stopPropagation();
          const fn = page[handler];
          if (typeof fn !== 'function') return this.report(new Error('Missing page handler: ' + handler));
          const target = event.target.closest && event.target.closest('[data-field]') || event.target;
          const wxEvent = { type: kind, currentTarget: { dataset: element.__miniDataset || dataset }, target: { dataset: target.__miniDataset || {} }, detail: detail || {}, timeStamp: event.timeStamp };
          try { const result = fn.call(page, wxEvent); if (result && typeof result.catch === 'function') result.catch(error => this.report(error)); }
          catch (error) { this.report(error); }
        });
      };
      if (events.some(([name]) => /tap$/.test(name))) element.addEventListener('click', event => dispatch('tap', event));
      if (events.some(([name]) => /input$/.test(name))) element.addEventListener('input', event => dispatch('input', event, { value: element.value, cursor: element.selectionStart }));
      if (node.tag === 'picker') this.setupPicker(element, attrs, scope, (event, detail) => dispatch('change', event, detail));
      else if (events.some(([name]) => /change$/.test(name))) element.addEventListener('change', event => dispatch('change', event, { value: element.value }));
      const hoverClass = (attrs['hover-class'] && value(attrs['hover-class'], scope)) || (node.tag === 'button' && !element.hasAttribute('disabled') ? 'button-hover' : '');
      if (hoverClass && hoverClass !== 'none') {
        const hoverClasses = String(hoverClass).split(/\s+/).filter(Boolean);
        const startTime = Math.max(0, Number(value(attrs['hover-start-time'] || '0', scope)) || 0);
        const stayTime = Math.max(0, Number(value(attrs['hover-stay-time'] || '70', scope)) || 0);
        let hoverTimer = 0;
        element.addEventListener('pointerdown', event => {
          try { element.setPointerCapture(event.pointerId); } catch (_) {}
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => element.classList.add(...hoverClasses), startTime);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => element.addEventListener(type, () => {
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => element.classList.remove(...hoverClasses), stayTime);
        }));
      }
      if (node.tag === 'scroll-view' && Object.prototype.hasOwnProperty.call(attrs, 'scroll-x')) {
        element.classList.add('mini-scroll-x');
        this.enableDragScroll(element);
      }
      const scrollTarget = attrs['scroll-into-view'] && value(attrs['scroll-into-view'], scope);
      if (scrollTarget) {
        setTimeout(() => {
          const targetNode = element.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape(String(scrollTarget)) : String(scrollTarget)));
          if (targetNode) element.scrollTo({ left: Math.max(0, targetNode.offsetLeft - 12), behavior: 'smooth' });
        }, 40);
      }
      return element;
    }

    enableDragScroll(element) {
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startLeft = 0;
      let suppressClick = false;
      let suppressTimer = 0;
      element.addEventListener('pointerdown', event => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        dragging = true;
        moved = false;
        startX = event.clientX;
        startLeft = element.scrollLeft;
        element.classList.add('is-dragging');
      });
      element.addEventListener('pointermove', event => {
        if (!dragging) return;
        const delta = event.clientX - startX;
        if (Math.abs(delta) > 8) moved = true;
        if (moved) { element.scrollLeft = startLeft - delta; event.preventDefault(); }
      });
      const release = () => {
        if (!dragging) return;
        dragging = false;
        element.classList.remove('is-dragging');
        if (!moved) return;
        suppressClick = true;
        clearTimeout(suppressTimer);
        suppressTimer = setTimeout(() => { suppressClick = false; }, 320);
      };
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => element.addEventListener(type, release));
      element.addEventListener('click', event => {
        if (!suppressClick) return;
        suppressClick = false;
        event.stopPropagation();
        event.preventDefault();
      }, true);
    }

    setupPicker(element, attrs, scope, changed) {
      const mode = value(attrs.mode || 'selector', scope);
      let control;
      if (mode === 'date') {
        control = document.createElement('input'); control.type = 'date';
        control.value = value(attrs.value || '', scope) || '';
        if (attrs.start) control.min = value(attrs.start, scope);
        if (attrs.end) control.max = value(attrs.end, scope);
      } else {
        control = document.createElement('select');
        const range = value(attrs.range || '', scope) || [];
        range.forEach((item, index) => { const option = document.createElement('option'); option.value = String(index); option.textContent = attrs['range-key'] ? item[attrs['range-key']] : String(item); control.append(option); });
        control.value = String(value(attrs.value || '0', scope) || 0);
      }
      control.className = 'mini-picker-control';
      control.dataset.mpFocusKey = element.getAttribute('data-mp-focus-key') || '';
      control.disabled = element.hasAttribute('disabled');
      control.setAttribute('aria-label', mode === 'date' ? '选择日期' : '选择时段');
      control.addEventListener('change', event => { event.stopPropagation(); changed(event, { value: control.value }); });
      element.append(control);
    }

    toast(options) {
      const toast = document.createElement('div');
      toast.className = 'mini-native-toast';
      toast.setAttribute('role', 'status');
      toast.textContent = options.title || '';
      document.body.append(toast);
      this.layers.add(toast);
      setTimeout(() => { toast.remove(); this.layers.delete(toast); if (options.success) options.success({ errMsg: 'showToast:ok' }); if (options.complete) options.complete({ errMsg: 'showToast:ok' }); }, options.duration || 1800);
    }

    modal(options) {
      return new Promise(resolve => {
        const overlay = document.createElement('div'); overlay.className = 'mini-native-overlay';
        const panel = document.createElement('section'); panel.className = 'mini-native-modal'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true');
        const title = document.createElement('h3'); title.textContent = options.title || '提示';
        const content = document.createElement('div'); content.className = 'mini-modal-content'; content.textContent = options.content || '';
        panel.append(title, content);
        let input;
        if (options.editable) { input = document.createElement('input'); input.className = 'mini-modal-input'; input.type = 'text'; input.placeholder = options.placeholderText || ''; input.value = options.value || ''; panel.append(input); }
        const actions = document.createElement('div'); actions.className = 'mini-modal-actions';
        const finish = confirm => {
          overlay.remove(); this.layers.delete(overlay);
          const result = { confirm, cancel: !confirm, content: input ? input.value : '', errMsg: 'showModal:ok' };
          try { if (options.success) options.success(result); if (options.complete) options.complete(result); } catch (error) { this.report(error); }
          resolve(result);
        };
        if (options.showCancel !== false) { const cancel = document.createElement('button'); cancel.textContent = options.cancelText || '取消'; cancel.onclick = () => finish(false); actions.append(cancel); }
        const confirm = document.createElement('button'); confirm.textContent = options.confirmText || '知道了'; confirm.className = 'mini-modal-confirm'; if (options.confirmColor) confirm.style.color = options.confirmColor; confirm.onclick = () => finish(true); actions.append(confirm);
        panel.append(actions); overlay.append(panel); document.body.append(overlay); this.layers.add(overlay);
        overlay.addEventListener('keydown', event => { if (event.key === 'Escape' && options.showCancel !== false) finish(false); });
        setTimeout(() => (input || confirm).focus(), 0);
      });
    }

    actionSheet(options) {
      const overlay = document.createElement('div'); overlay.className = 'mini-native-overlay mini-sheet-overlay';
      const sheet = document.createElement('div'); sheet.className = 'mini-action-sheet';
      const finish = (tapIndex, cancelled) => {
        overlay.remove(); this.layers.delete(overlay);
        const result = cancelled ? { errMsg: 'showActionSheet:fail cancel' } : { tapIndex, errMsg: 'showActionSheet:ok' };
        try { if (cancelled && options.fail) options.fail(result); if (!cancelled && options.success) options.success(result); if (options.complete) options.complete(result); } catch (error) { this.report(error); }
      };
      (options.itemList || []).forEach((item, index) => { const button = document.createElement('button'); button.textContent = item; button.onclick = () => finish(index, false); sheet.append(button); });
      const cancel = document.createElement('button'); cancel.textContent = '取消'; cancel.className = 'mini-sheet-cancel'; cancel.onclick = () => finish(-1, true); sheet.append(cancel);
      overlay.onclick = event => { if (event.target === overlay) finish(-1, true); };
      overlay.append(sheet); document.body.append(overlay); this.layers.add(overlay);
    }

    chooseFiles(options) {
      const input = document.createElement('input'); input.type = 'file'; input.multiple = (options.count || 1) > 1; input.style.display = 'none';
      let settled = false;
      const finish = cancelled => {
        if (settled) return; settled = true;
        const selected = Array.from(input.files || []).slice(0, options.count || 1);
        input.remove(); global.removeEventListener('focus', focused);
        if (cancelled || !selected.length) { const error = { errMsg: 'chooseMessageFile:fail cancel' }; if (options.fail) options.fail(error); if (options.complete) options.complete(error); return; }
        const result = { errMsg: 'chooseMessageFile:ok', tempFiles: selected.map((file, index) => ({ name: file.name, size: file.size, type: 'file', path: 'preview-metadata-only://' + Date.now() + '-' + index })) };
        if (options.success) options.success(result); if (options.complete) options.complete(result);
      };
      const focused = () => setTimeout(() => { if (!settled) finish(!input.files.length); }, 400);
      input.onchange = () => finish(false); input.oncancel = () => finish(true);
      document.body.append(input); global.addEventListener('focus', focused); input.click();
    }

    createWx() {
      const success = (options, name) => { const result = { errMsg: name + ':ok' }; if (options && options.success) options.success(result); if (options && options.complete) options.complete(result); return result; };
      const navigate = (options, mode) => { const parsed = parseURL(options.url); this.go(parsed.route, parsed.query, mode); return success(options, mode); };
      return {
        getStorageSync: key => this.getStorage(key),
        setStorageSync: (key, data) => this.setStorage(key, data),
        removeStorageSync: key => this.removeStorage(key),
        clearStorageSync: () => this.clearStorage(),
        navigateTo: options => navigate(options, 'navigateTo'),
        redirectTo: options => navigate(options, 'redirectTo'),
        switchTab: options => navigate(options, 'switchTab'),
        navigateBack: options => { this.navigateBack(options && options.delta); return success(options, 'navigateBack'); },
        showToast: options => this.toast(options || {}),
        showModal: options => this.modal(options || {}),
        showActionSheet: options => this.actionSheet(options || {}),
        createSelectorQuery: () => {
          let selector;
          const query = {
            in() { return query; },
            select(value) { selector = value; return query; },
            fields() { return query; },
            exec: callback => {
              const node = this.mount.querySelector(selector);
              if (node instanceof HTMLCanvasElement) node.createImage = () => new Image();
              callback([node ? { node } : null]);
            }
          };
          return query;
        },
        canvasToTempFilePath: options => {
          try { options.success({ tempFilePath: options.canvas.toDataURL('image/png') }); }
          catch (error) { options.fail({ errMsg: '图片生成失败：' + error.message }); }
        },
        saveImageToPhotosAlbum: options => {
          const link = document.createElement('a');
          link.href = options.filePath; link.download = '原点创客空间-我的作品卡.png';
          document.body.append(link); link.click(); link.remove(); options.success({});
        },
        chooseMedia: options => {
          const input = document.createElement('input');
          input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'; input.hidden = true;
          const cancel = () => { input.remove(); options.fail({ errMsg: 'chooseMedia:fail cancel' }); };
          input.oncancel = cancel;
          input.onchange = () => {
            const file = input.files[0];
            if (!file) return cancel();
            input.remove();
            if (file.size > 32 * 1024 * 1024) return options.fail({ errMsg: '请选择小于 32 MB 的照片。' });
            const reader = new FileReader();
            reader.onerror = () => options.fail({ errMsg: '无法读取所选照片' });
            reader.onload = () => options.success({ tempFiles: [{ tempFilePath: reader.result }] });
            reader.readAsDataURL(file);
          };
          document.body.append(input); input.click();
        },
        chooseMessageFile: options => this.chooseFiles(options || {}),
        setNavigationBarTitle: options => { const page = this.current(); if (page) page.__title = options.title; this.emitRoute(); return success(options, 'setNavigationBarTitle'); },
        setClipboardData: async options => { try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(String(options.data)); else { const input = document.createElement('textarea'); input.value = String(options.data); document.body.append(input); input.select(); document.execCommand('copy'); input.remove(); } this.toast({ title: '订单编号已复制', duration: 1200 }); return success(options, 'setClipboardData'); } catch (error) { const result = { errMsg: 'setClipboardData:fail ' + error.message }; if (options.fail) options.fail(result); if (options.complete) options.complete(result); return result; } },
        requestPayment: options => { this.modal({ title: '浏览器预览不会收款', content: '当前仅预览界面和本地演示流程，不能发起真实微信支付，也不会标记订单已支付。', showCancel: false }).then(() => { const result = { errMsg: 'requestPayment:fail 浏览器预览不支持真实支付' }; if (options.fail) options.fail(result); if (options.complete) options.complete(result); }); },
        cloud: { init() {}, callFunction: async () => { throw new Error('浏览器预览无法调用微信云端，请使用本机演示模式'); } }
      };
    }

    call(action, payload) {
      const config = this.require('/app.config.js', '/');
      if (config.mode !== 'demo') return Promise.reject(new Error('浏览器预览仅允许本地演示 API'));
      return this.require('/utils/api.js', '/').call(action, payload || {});
    }

    storageFallback() {
      this.storageUnavailable = true;
      if (this.storageWarningShown) return;
      this.storageWarningShown = true;
      // Defer so a reset's synchronous cleanup cannot immediately remove this notice.
      Promise.resolve().then(() => this.toast({ title: '浏览器未允许本地保存，当前记录仅本次打开有效', duration: 4000 }));
    }

    getStorage(key) {
      key = String(key);
      let stored = this.memoryStorage.get(key);
      if (!this.storageUnavailable) {
        try {
          stored = global.localStorage.getItem(STORAGE_PREFIX + key);
          if (stored === null) this.memoryStorage.delete(key);
          else this.memoryStorage.set(key, stored);
        } catch (_) { this.storageFallback(); }
      }
      return stored === null || stored === undefined ? '' : JSON.parse(stored);
    }

    setStorage(key, data) {
      key = String(key);
      const stored = JSON.stringify(data);
      this.memoryStorage.set(key, stored);
      if (!this.storageUnavailable) {
        try { global.localStorage.setItem(STORAGE_PREFIX + key, stored); }
        catch (_) { this.storageFallback(); }
      }
    }

    removeStorage(key) {
      key = String(key);
      this.memoryStorage.delete(key);
      if (!this.storageUnavailable) {
        try { global.localStorage.removeItem(STORAGE_PREFIX + key); }
        catch (_) { this.storageFallback(); }
      }
    }

    clearStorage() {
      this.memoryStorage.clear();
      if (!this.storageUnavailable) {
        try {
          const storage = global.localStorage;
          const keys = [];
          for (let index = 0; index < storage.length; index++) { const key = storage.key(index); if (key && key.startsWith(STORAGE_PREFIX)) keys.push(key); }
          keys.forEach(key => storage.removeItem(key));
        } catch (_) { this.storageFallback(); }
      }
    }

    reset() {
      this.clearStorage(); this.tabs.clear();
      this.layers.forEach(layer => layer.remove()); this.layers.clear();
      this.stack.forEach(page => this.lifecycle(page, 'onUnload')); this.stack = [];
      this.app.globalData.selectedServiceId = '';
      this.go('pages/home/index', {}, 'switchTab');
    }

    destroy() {
      if (this.renderFrame) cancelAnimationFrame(this.renderFrame);
      this.layers.forEach(layer => layer.remove()); this.layers.clear();
      this.appStyle.remove(); this.pageStyle.remove(); this.mount.replaceChildren();
    }
  }

  let instance;
  global.MiniPreview = {
    start(manifest, options) { if (instance) instance.destroy(); instance = new Runtime(manifest, options); return instance; },
    navigate(route, query) { if (!instance) throw new Error('MiniPreview has not started'); return instance.navigate(route, query); },
    navigateBack(delta) { if (!instance) throw new Error('MiniPreview has not started'); return instance.navigateBack(delta); },
    reset() { if (instance) return instance.reset(); },
    call(action, payload) { if (!instance) return Promise.reject(new Error('MiniPreview has not started')); return instance.call(action, payload); }
  };
})(window);
