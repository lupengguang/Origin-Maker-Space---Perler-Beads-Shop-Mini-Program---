(function () {
  const frame = document.getElementById('phone-screen');
  const routeMap = {
    home: ['pages/home/index', {}], booking: ['pages/booking/index', {}], products: ['pages/products/index', {}],
    print: ['pages/inquiry/index', { type: 'print' }], group: ['pages/inquiry/index', { type: 'group' }],
    me: ['pages/me/index', {}], works: ['pages/works/index', {}], membership: ['pages/membership/index', {}],
    card: ['pages/work-card/index', {}], photo: ['pages/work-photo/index', {}], orders: ['pages/orders/index', {}], admin: ['pages/admin/index', {}], terms: ['pages/terms/index', {}]
  };
  const context = {
    home: ['01 / 顾客端', '空间首页', '从拼豆、3D 打印和激光造物开始，找到想体验的项目。', '点「约个体验」，选择项目、人数与日期，完整走一次预约流程。'],
    booking: ['02 / 顾客端', '预约一段造物时间', '项目、人数与场次放在一起，先看清楚，再确认预约。', '选一个未来日期和时段，输入演示联系方式，勾选须知后提交。'],
    products: ['03 / 顾客端', '拼豆产品怎么玩', '5 种拼豆玩法：新人尝鲜、随时拼 3 小时、畅拼到 21:00、通宵不限量。', '点一张产品卡，点「去选时间」，回到预约页后套餐价格会自动带入合计。'],
    print: ['04 / 顾客端', '让想法进入制作', '3D 打印和激光加工先沟通文件、材料与交期，再由店员报价。', '切换加工类型，填写尺寸与需求。提交后可在店员端试着录入报价。'],
    group: ['04 / 顾客端', '一起完成一件作品', '学校、企业和朋友聚会，把人数、预算与活动想法一次说清楚。', '填一份团体活动需求，再去「店员工作台」看看它怎样被接待。'],
    me: ['个人中心', '我的', '在这里查看订单、作品与会员权益。', '点开「我的作品」，给第一件作品取个名字。'],
    works: ['个人中心', '我的作品', '为作品画封面，记下材料、配色和进度。', '保存作品后，可以继续修改或添加一张实物照片。'],
    card: ['个人中心', '作品卡', '将作品封面、名称和作者排成一张图卡。', '导出 PNG 图片到电脑。'],
    photo: ['个人中心', '作品照片', '保存一张只有本人能够查看的成品或过程照片。', '选图后先预览，再点击保存。'],
    membership: ['个人中心', '会员权益中心', '免费加入即可收藏模板，并从模板开始创作。', '选一张模板，打开作品编辑器，修改后保存。'],
    orders: ['05 / 顾客端', '每个想法都有进度', '预约、报价与制作状态集中查看，也可以进入详情取消未付款订单。', '还没有记录？点下方「载入示例订单」，快速看看有订单时的样式。'],
    admin: ['06 / 店员端', '把安排照顾好', '查看预约、加工和团体需求，录入报价，给线下客人与包场预留座位。', '选择一份加工需求试着报价，或在下方录入并释放一笔线下占位。'],
    terms: ['07 / 服务说明', '把规则说在前面', '体验、制作与隐私说明的草稿。实际价格和取消规则开业前再确认。', '先看看文字量和阅读方式；具体政策将在正式上线前完善。'],
    detail: ['05 / 顾客端', '一笔订单的全过程', '看清联系人、预约时间、报价与当前进度，及时知道下一步。', '可以刷新、取消未付款预约，或查看支付演示说明；不会实际扣款。']
  };
  function app() { return frame.contentWindow && frame.contentWindow.previewApp; }
  function toast(message) {
    const node = document.getElementById('shell-toast'); node.textContent = message; node.classList.add('visible');
    clearTimeout(window._previewToast); window._previewToast = setTimeout(() => node.classList.remove('visible'), 3000);
  }
  function navigate(key) {
    if (!app()) return toast('预览正在打开，请稍等');
    const item = routeMap[key]; if (item) app().navigate(item[0], item[1]);
  }
  window.__onMiniRoute = function (info) {
    const route = info.route || '';
    const key = route.includes('/inquiry/') ? (info.query && info.query.type === 'group' ? 'group' : 'print')
      : route.includes('/payment') ? 'orders' : route.includes('/order-detail/') ? 'detail'
        : Object.keys(routeMap).find(k => routeMap[k][0] === route) || 'home';
    document.querySelectorAll('[data-route]').forEach(node => {
      const selected = node.dataset.route === key;
      node.classList.toggle(node.closest('.phone-tabs') ? 'selected' : 'active', selected);
      if (selected) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
    });
    const item = context[key] || context.home;
    ['context-number', 'context-title', 'context-copy', 'context-try'].forEach((id, i) => { document.getElementById(id).textContent = item[i]; });
    document.getElementById('phone-back').disabled = !info.canGoBack;
    document.getElementById('phone-title').textContent = info.config && info.config.navigationBarTitleText || (key === 'home' ? '原点创客空间' : item[1]);
    document.getElementById('phone-tabs').style.display = ['home', 'booking', 'orders', 'me'].includes(key) ? 'flex' : 'none';
  };
  document.querySelectorAll('[data-route]').forEach(node => node.addEventListener('click', () => navigate(node.dataset.route)));
  document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); navigate('home'); });
  document.getElementById('phone-back').addEventListener('click', () => { if (app()) app().navigateBack(); });
  document.getElementById('top-load-examples').addEventListener('click', () => document.getElementById('load-examples').click());
  document.getElementById('reset-preview').addEventListener('click', () => {
    if (app() && confirm('清空本机演示订单、占位、会员资料、作品和照片，回到首页？')) { app().reset(); toast('演示记录已清空'); }
  });
  document.getElementById('load-examples').addEventListener('click', async event => {
    const button = event.currentTarget; if (!app() || button.disabled) return;
    button.disabled = true;
    try {
      const current = await app().call('listOrders', {});
      if ((current.orders || []).some(order => order.contact && order.contact.name === '演示体验客人')) { navigate('orders'); toast('示例订单已经载入'); return; }
      const shifted = new Date(Date.now() + 8 * 3600000 + 2 * 86400000).toISOString().slice(0, 10);
      const contact = { name: '演示体验客人', phone: '13800000000' };
      const prefix = 'preview-' + Date.now().toString(36);
      await app().call('createBooking', { serviceId: 'bead', date: shifted, slotId: '1300', people: 2, contact, acceptedTerms: true, requestId: prefix + '-booking' });
      const print = await app().call('createInquiry', { type: 'print', contact: { ...contact, name: '演示模型客人' }, requirements: '想制作一套建筑模型用于毕业展。\n尺寸：约 120 × 80 mm；数量：3 件。\n材料：白色 PLA，具体工艺与交期希望店员协助确认。', files: [], acceptedTerms: true, requestId: prefix + '-print' });
      await app().call('adminUpdate', { id: print.order.id, quoteCents: 26800 });
      await app().call('createInquiry', { type: 'group', contact: { ...contact, name: '演示团建联系人' }, requirements: '单位 / 团队：五道口设计小组（演示）\n预计人数：8 人；预算：待方案确认。\n希望周末下午做一场拼豆与激光名牌结合的活动，需开票。', files: [], acceptedTerms: true, requestId: prefix + '-group' });
      navigate('orders'); toast('已载入 3 笔示例订单，可以切换到店员工作台');
    } catch (error) { toast(error.message || '示例载入未完成，请重试'); }
    finally { button.disabled = false; }
  });
  frame.srcdoc = window.PREVIEW_DOCUMENT;
})();
