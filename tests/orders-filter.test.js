'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
test('个人中心订单入口清理旧条件，并支持交叉筛选和重置', () => {
  const app = { globalData: { orderStatusFilter: 'pay' } };
  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/orders/index.js'), 'utf8'), {
    require: name => name.endsWith('order-status') ? require('../miniprogram/utils/order-status') : {}, Page: value => { definition = value; }, getApp: () => app
  });
  const page = { ...definition, load() {}, setData(patch) { Object.assign(this.data, patch); } };
  page.data.filter = 'booking';
  page.data.orders = [{ type: 'booking', status: 'completed' }, { type: 'laser', status: 'quoted' }, { type: 'booking', status: 'pending_payment' }];
  page.onShow(); page.filterOrders();
  assert.equal(page.data.visible.length, 2);
  assert.equal(app.globalData.orderStatusFilter, undefined);
  page.chooseFilter({ currentTarget: { dataset: { id: 'inquiry' } } });
  assert.equal(page.data.visible[0].status, 'quoted');
  page.resetFilters(); assert.equal(page.data.visible.length, 3);
});
