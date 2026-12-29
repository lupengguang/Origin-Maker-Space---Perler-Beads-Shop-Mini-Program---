'use strict';

const crypto = require('node:crypto');
const D = require('./domain');
const { COLLECTIONS: C } = require('./adapters');
const { ACTIONS: MAKER_ACTIONS, createMakerService } = require('./maker');
const TRANSITIONS = Object.freeze({
  submitted: ['confirmed', 'cancelled'],
  pending_payment: ['cancelled'],
  quoted: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'completed', 'cancelled'],
  processing: ['ready', 'completed', 'cancelled'],
  ready: ['completed', 'cancelled'],
  completed: [], cancelled: [], expired: [], refund_requested: [], payment_exception: [], refund_recorded: []
});

function createShopService({ adapter, now = () => new Date(), adminOpenids = [], payment = {}, paymentIdentity = {} }) {
  const admins = new Set(adminOpenids.filter(Boolean));
  const isAdmin = openid => admins.has(openid);
  const clock = () => new Date(now());
  const maker = createMakerService({ adapter, now: clock });
  const cfg = async tx => D.configFromDocument(await (tx || adapter).get(C.config, 'main'));
  function owner(identity) {
    const openid = identity?.openid;
    if (typeof openid !== 'string' || !openid.trim() || openid.length > 128) D.fail('UNAUTHENTICATED', '请通过微信小程序登录后操作');
    return openid;
  }
  function admin(identity) { const id = owner(identity); if (!isAdmin(id)) D.fail('FORBIDDEN', '该操作仅限已配置的门店管理员'); return id; }
  function canRead(order, openid) {
    if (!order || (order.ownerOpenid !== openid && !isAdmin(openid))) D.fail('ORDER_NOT_FOUND', '订单不存在');
  }
  function orderId(payload) { return D.text(payload.id, '订单编号', 10, 80); }
  function requireIdempotent(existing, hash) {
    if (existing.fingerprint !== hash) D.fail('IDEMPOTENCY_CONFLICT', '同一请求标识不能用于不同内容，请刷新后重试');
  }
  async function expireInTransaction(tx, order, config, time) {
    if (!D.isExpiredHold(order, time)) return order;
    const inv = D.cleanInventory(await tx.get(C.inventory, order.reservation.inventoryId), order.date, order.slotId, config.capacity, time);
    delete inv.reservations[order.id];
    order = { ...order, status: 'expired', updatedAt: time.toISOString() };
    await tx.set(C.inventory, order.reservation.inventoryId, inv);
    await tx.set(C.orders, order.id, order);
    return order;
  }
  async function availability(payload) {
    const time = clock(), config = await cfg(), date = D.dateString(payload.date);
    const service = D.serviceById(config, payload.serviceId);
    const people = D.integer(payload.people ?? 1, '预约人数', 1, service.capacity);
    const slots = [];
    // Availability is advisory and read only. Creation rechecks the same deterministic document in a transaction.
    const snapshots = await Promise.all(config.slots.map(slot => adapter.get(C.inventory, D.inventoryId(date, slot.id))));
    for (const [index, slot] of config.slots.entries()) {
      const inv = D.cleanInventory(snapshots[index], date, slot.id, config.capacity, time);
      const remaining = Math.max(0, config.capacity - D.usedCapacity(inv));
      const reason = D.slotReason(config, date, slot, time) || (remaining < people ? '该场次余位不足' : '');
      slots.push({ id: slot.id, date, start: slot.start, end: slot.end, capacity: config.capacity, remaining, enabled: !reason, reason });
    }
    return { slots };
  }
  async function createBooking(payload, identity) {
    const openid = owner(identity), time = clock();
    D.accepted(payload.acceptedTerms);
    const data = { serviceId: D.text(payload.serviceId, '体验项目', 1, 40), date: D.dateString(payload.date),
      slotId: D.text(payload.slotId, '预约场次', 1, 40), people: D.integer(payload.people, '人数', 1, 100), contact: D.contact(payload.contact) };
    const id = D.orderIdentity(openid, 'booking', D.requestId(payload.requestId)), hash = D.fingerprint(data);
    return adapter.transaction(async tx => {
      const config = await cfg(tx), previous = await tx.get(C.orders, id);
      if (previous) { requireIdempotent(previous, hash); return { order: D.publicOrder(previous, time) }; }
      const service = D.serviceById(config, data.serviceId), slot = D.slotById(config, data.slotId);
      D.integer(data.people, '人数', 1, service.capacity);
      const reason = D.slotReason(config, data.date, slot, time);
      if (reason) D.fail('SLOT_UNAVAILABLE', reason);
      const invId = D.inventoryId(data.date, data.slotId);
      const inventory = D.cleanInventory(await tx.get(C.inventory, invId), data.date, data.slotId, config.capacity, time);
      D.ensureSpace(inventory, data.people);
      const expiresAt = new Date(+time + config.holdMinutes * 60000).toISOString();
      const unitPrice = service.priceCents;
      const amountCents = Number.isSafeInteger(unitPrice) && unitPrice > 0 ? unitPrice * data.people : null;
      const order = { id, type: 'booking', status: amountCents && config.paymentsEnabled === true && payment.enabled === true ? 'pending_payment' : 'submitted',
        ...data, serviceName: service.name, start: slot.start, end: slot.end, files: [], amountCents, paidCents: 0,
        createdAt: time.toISOString(), updatedAt: time.toISOString(), ownerOpenid: openid, fingerprint: hash,
        holdExpiresAt: expiresAt, reservation: { inventoryId: invId, expiresAt, kind: 'hold' }, termsAcceptedAt: time.toISOString() };
      inventory.reservations[id] = { kind: 'hold', people: data.people, expiresAt };
      await tx.set(C.inventory, invId, inventory);
      await tx.set(C.orders, id, order);
      return { order: D.publicOrder(order, time) };
    });
  }
  async function createInquiry(payload, identity) {
    const openid = owner(identity), time = clock();
    D.accepted(payload.acceptedTerms);
    if (!['print', 'laser', 'group'].includes(payload.type)) D.fail('INVALID_INPUT', '询价类型不正确');
    // No unverified cloud file IDs or metadata are accepted before a secure upload pipeline exists.
    if (payload.files !== undefined && (!Array.isArray(payload.files) || payload.files.length)) D.fail('UPLOAD_DISABLED', '文件上传暂未开放，请先提交需求，店员联系后通过核验渠道传图');
    const data = { type: payload.type, contact: D.contact(payload.contact), requirements: D.multilineText(payload.requirements, '需求说明', 5, 3000), files: [] };
    const id = D.orderIdentity(openid, 'inquiry', D.requestId(payload.requestId)), hash = D.fingerprint(data);
    return adapter.transaction(async tx => {
      const config = await cfg(tx), previous = await tx.get(C.orders, id);
      if (previous) { requireIdempotent(previous, hash); return { order: D.publicOrder(previous, time) }; }
      if (!config.inquiryEnabled) D.fail('INQUIRY_DISABLED', '暂未开放线上询价');
      const order = { id, ...data, status: 'submitted', amountCents: null, quoteCents: null, paidCents: 0,
        createdAt: time.toISOString(), updatedAt: time.toISOString(), ownerOpenid: openid, fingerprint: hash, termsAcceptedAt: time.toISOString() };
      await tx.set(C.orders, id, order);
      return { order: D.publicOrder(order, time) };
    });
  }
  async function releaseOrder(tx, order, config, time, status) {
    if (order.reservation) {
      const inv = D.cleanInventory(await tx.get(C.inventory, order.reservation.inventoryId), order.date, order.slotId, config.capacity, time);
      delete inv.reservations[order.id];
      await tx.set(C.inventory, order.reservation.inventoryId, inv);
    }
    const updated = { ...order, status, updatedAt: time.toISOString() };
    await tx.set(C.orders, order.id, updated);
    return updated;
  }
  async function settlePaid(id, result) {
    const time = clock();
    return adapter.transaction(async tx => {
      const config = await cfg(tx), order = await tx.get(C.orders, id);
      if (!order) D.fail('ORDER_NOT_FOUND', '订单不存在');
      const amount = D.paymentAmount(order);
      if (!result.paid || !Number.isSafeInteger(amount) || amount <= 0 || result.paidCents !== amount || !result.transactionId) D.fail('PAYMENT_MISMATCH', '支付核对信息不匹配，需要人工核对');
      if (order.paidCents > 0) {
        if (order.paymentTransactionId !== result.transactionId) D.fail('PAYMENT_MISMATCH', '同一订单出现不同支付流水，需要人工核对');
        return order;
      }
      let inv;
      let validReservation = true;
      if (order.type === 'booking') {
        inv = D.cleanInventory(await tx.get(C.inventory, order.reservation.inventoryId), order.date, order.slotId, config.capacity, time);
        const entry = inv.reservations[id];
        // An initiated payment stays locked beyond its nominal expiry until WeChat is reconciled/closed.
        validReservation = Boolean(entry && ['hold', 'payment_hold', 'confirmed'].includes(entry.kind));
        if (validReservation && !['cancelled', 'expired', 'refund_requested'].includes(order.status)) {
          inv.reservations[id] = { kind: 'confirmed', people: order.people };
        } else if (entry) { delete inv.reservations[id]; }
      }
      const mustRefund = !validReservation || ['cancelled', 'expired', 'refund_requested'].includes(order.status);
      const paidStatus = ['confirmed', 'processing', 'ready', 'completed'].includes(order.status) ? order.status : 'confirmed';
      const updated = { ...order, status: mustRefund ? 'refund_requested' : paidStatus, paidCents: amount,
        paymentTransactionId: result.transactionId, paidAt: result.paidAt || time.toISOString(), updatedAt: time.toISOString(),
        paymentCheckPending: false,
        ...(mustRefund ? { paymentException: '已支付，但预约已失效或取消；需人工核对并原路退款。未自动退款。' } : {}) };
      if (updated.reservation) updated.reservation = { ...updated.reservation, kind: mustRefund ? 'released' : 'confirmed' };
      if (inv) await tx.set(C.inventory, order.reservation.inventoryId, inv);
      await tx.set(C.orders, id, updated);
      return updated;
    });
  }
  async function reconcile(order) {
    if (order.paidCents > 0 || !order.paymentIntent || payment.enabled !== true || typeof payment.queryPayment !== 'function') return order;
    const time = clock();
    let result;
    try { result = await payment.queryPayment({ order }); }
    catch (_) { return { ...order, paymentCheckPending: true }; }
    if (result?.paid) return settlePaid(order.id, result);
    const expiresAt = order.reservation?.expiresAt || order.paymentExpiresAt || order.expiresAt;
    const expired = expiresAt && +new Date(expiresAt) <= +time;
    const needsClose = expired || order.status === 'cancelled';
    let closed = result?.tradeState === 'CLOSED';
    if (needsClose && !closed && typeof payment.closePayment === 'function') {
      try { closed = (await payment.closePayment({ order }))?.closed === true; } catch (_) { /* Retain inventory until verified closed. */ }
    }
    if (closed && needsClose) return adapter.transaction(async tx => {
      const config = await cfg(tx), current = await tx.get(C.orders, order.id);
      if (current.paidCents > 0) return current;
      const updated = await releaseOrder(tx, current, config, clock(), current.status === 'cancelled' ? 'cancelled' : 'expired');
      updated.paymentClosed = true;
      updated.paymentCheckPending = false;
      if (updated.reservation) updated.reservation = { ...updated.reservation, kind: 'released' };
      await tx.set(C.orders, updated.id, updated);
      return updated;
    });
    return { ...order, ...(needsClose ? { paymentCheckPending: true } : {}) };
  }
  async function getOrder(payload, identity) {
    const openid = owner(identity), id = orderId(payload);
    let order = await adapter.get(C.orders, id); canRead(order, openid);
    order = await reconcile(order);
    const paymentCheckPending = order.paymentCheckPending === true;
    order = await adapter.transaction(async tx => {
      const config = await cfg(tx), current = await tx.get(C.orders, id);
      canRead(current, openid);
      return expireInTransaction(tx, current, config, clock());
    });
    const stillUnsettled = !(order.paidCents > 0) && !order.paymentClosed;
    return { order: D.publicOrder({ ...order, paymentCheckPending: paymentCheckPending && stillUnsettled }, clock()) };
  }
  async function cancelOrder(payload, identity) {
    const openid = owner(identity), id = orderId(payload), time = clock();
    let order = await adapter.get(C.orders, id); canRead(order, openid);
    order = await reconcile(order);
    return adapter.transaction(async tx => {
      const config = await cfg(tx), current = await tx.get(C.orders, id); canRead(current, openid);
      if (['cancelled', 'expired', 'refund_requested', 'refund_recorded'].includes(current.status)) return { order: D.publicOrder(current, time) };
      if (current.status === 'completed') D.fail('INVALID_TRANSITION', '已完成订单请联系门店处理售后');
      if (current.paidCents > 0) {
        // Paid cancellation is only an application; the occupied capacity remains locked for review.
        const updated = { ...current, status: 'refund_requested', updatedAt: time.toISOString(), refundRequestedAt: time.toISOString() };
        await tx.set(C.orders, id, updated);
        return { order: D.publicOrder(updated, time) };
      }
      if (current.paymentIntent && !current.paymentClosed) {
        const updated = { ...current, status: 'cancelled', updatedAt: time.toISOString(), paymentCheckPending: true };
        await tx.set(C.orders, id, updated); // Keep the payment_hold until a subsequent verified close/query.
        return { order: D.publicOrder(updated, time) };
      }
      return { order: D.publicOrder(await releaseOrder(tx, current, config, time, 'cancelled'), time) };
    });
  }
  async function getPayment(payload, identity) {
    const openid = owner(identity), id = orderId(payload), time = clock();
    if (payment.enabled !== true || typeof payment.getPayment !== 'function') return { enabled: false, reason: '微信支付尚未开通；价格和商户资料确认后再启用。' };
    const prepared = await adapter.transaction(async tx => {
      const config = await cfg(tx), order = await tx.get(C.orders, id); canRead(order, openid);
      if (order.ownerOpenid !== openid) D.fail('FORBIDDEN', '管理员不能替客户发起支付');
      if (!config.paymentsEnabled) return { enabled: false, reason: '门店尚未开放线上支付' };
      const amount = D.paymentAmount(order);
      if (!Number.isSafeInteger(amount) || amount <= 0) return { enabled: false, reason: '尚未配置真实价格或确认报价，不能付款' };
      if (!['pending_payment', 'quoted'].includes(order.status) || order.paidCents > 0) return { enabled: false, reason: '当前订单状态不可付款' };
      const inquiryExpiry = order.paymentExpiresAt || order.expiresAt || order.quoteExpiresAt;
      if (inquiryExpiry && +new Date(inquiryExpiry) <= +time) return { enabled: false, reason: '该支付单或报价已过期，请联系门店重新确认' };
      if (order.type === 'booking') {
        if (+new Date(order.reservation.expiresAt) <= +time) return { enabled: false, reason: '预约占位已到期，请重新预约' };
        const inv = D.cleanInventory(await tx.get(C.inventory, order.reservation.inventoryId), order.date, order.slotId, config.capacity, time);
        if (!inv.reservations[id]) return { enabled: false, reason: '预约占位不存在，请重新预约' };
        inv.reservations[id].kind = 'payment_hold';
        order.reservation.kind = 'payment_hold';
        await tx.set(C.inventory, order.reservation.inventoryId, inv);
      }
      order.paymentIntent = true;
      order.paymentClosed = false;
      if (!order.reservation && !order.paymentExpiresAt) {
        order.paymentExpiresAt = new Date(Math.min(+time + config.holdMinutes * 60000, order.quoteExpiresAt ? +new Date(order.quoteExpiresAt) : Infinity)).toISOString();
        order.expiresAt = order.paymentExpiresAt;
      }
      order.paymentAttemptedAt = time.toISOString();
      order.updatedAt = time.toISOString();
      if (typeof payment.outTradeNo === 'function') order.paymentOutTradeNo = payment.outTradeNo(order);
      await tx.set(C.orders, id, order);
      return { enabled: true, order, config };
    });
    if (!prepared.enabled) return prepared;
    let result;
    try { result = await payment.getPayment({ order: prepared.order, config: prepared.config, openid, now: time }); }
    catch (_) { return { enabled: false, reason: '支付暂时无法发起，正在核对订单；请稍后查看订单或联系门店。' }; }
    // Recheck after external request: cancellation / expiry / settlement may have happened meanwhile.
    const current = await adapter.get(C.orders, id);
    const currentExpiry = current?.reservation?.expiresAt || current?.paymentExpiresAt || current?.expiresAt;
    if (!current || !['pending_payment', 'quoted'].includes(current.status) || current.paidCents > 0 ||
      (currentExpiry && +new Date(currentExpiry) <= +clock())) return { enabled: false, reason: '订单已变化或占位到期，请返回订单查看处理结果' };
    return result?.enabled === true && result.payment ? { enabled: true, reason: '', payment: result.payment } : { enabled: false, reason: result?.reason || '支付尚未开通' };
  }
  async function adminUpdate(payload, identity) {
    admin(identity); const id = orderId(payload), time = clock();
    if (payload.paidCents !== undefined || payload.status === 'paid' || payload.paymentTransactionId !== undefined) D.fail('FORBIDDEN', '支付状态只能由微信支付核验结果更新');
    if (payload.quoteCents === undefined && payload.status === undefined) D.fail('INVALID_INPUT', '请提供报价或目标状态');
    return adapter.transaction(async tx => {
      const config = await cfg(tx), stored = await tx.get(C.orders, id);
      if (!stored) D.fail('ORDER_NOT_FOUND', '订单不存在');
      if (payload.expectedStatus !== undefined && stored.status !== payload.expectedStatus) {
        D.fail('ORDER_CHANGED', '这笔订单的状态已经变化，请核对最新进度后再操作。');
      }
      const order = D.clone(stored);
      if (D.isExpiredHold(order, time)) D.fail('ORDER_EXPIRED', '该预约占位已过期，不能直接确认，请重新预约');
      if (payload.quoteCents !== undefined) {
        if (order.type === 'booking' || !['submitted', 'quoted'].includes(order.status) || order.paidCents > 0 || order.paymentIntent) D.fail('INVALID_TRANSITION', '当前订单不可修改报价');
        order.quoteCents = D.integer(payload.quoteCents, '报价金额（分）', 1, 100000000);
        order.status = 'quoted'; order.quotedAt = time.toISOString();
        order.quoteExpiresAt = new Date(+time + 24 * 3600000).toISOString();
      }
      if (payload.status !== undefined && payload.status !== order.status) {
        if (typeof payload.status !== 'string' || !TRANSITIONS[order.status]?.includes(payload.status)) D.fail('INVALID_TRANSITION', '不允许该状态变更');
        if (payload.status === 'cancelled' && order.paidCents > 0) {
          order.status = 'refund_requested'; order.refundRequestedAt = time.toISOString();
        } else if (payload.status === 'cancelled') {
          if (order.paymentIntent && !order.paymentClosed) D.fail('PAYMENT_PENDING', '支付订单需先核对并关闭，不能直接释放占位');
          return { order: D.publicOrder(await releaseOrder(tx, order, config, time, 'cancelled'), time) };
        } else {
          if (payload.status === 'confirmed' && order.paymentIntent && !(order.paidCents > 0) && !order.paymentClosed) D.fail('PAYMENT_PENDING', '支付核对尚未结束，不能手动确认');
          if (payload.status === 'confirmed' && order.type === 'booking') {
            if (order.status === 'pending_payment' && !(order.paidCents > 0)) D.fail('PAYMENT_REQUIRED', '待支付预约只能由服务端支付核验确认');
            const inv = D.cleanInventory(await tx.get(C.inventory, order.reservation.inventoryId), order.date, order.slotId, config.capacity, time);
            if (!inv.reservations[id]) D.fail('ORDER_EXPIRED', '预约占位已释放，不能确认');
            inv.reservations[id] = { kind: 'confirmed', people: order.people };
            order.reservation.kind = 'confirmed';
            await tx.set(C.inventory, order.reservation.inventoryId, inv);
          }
          order.status = payload.status;
        }
      }
      order.updatedAt = time.toISOString();
      await tx.set(C.orders, id, order);
      return { order: D.publicOrder(order, time) };
    });
  }
  async function adminBlock(payload, identity) {
    const openid = admin(identity), time = clock(), date = D.dateString(payload.date);
    const slotId = D.text(payload.slotId, '场次', 1, 40), people = D.integer(payload.people, '占位人数', 1, 100);
    const note = D.text(payload.note, '占位原因', 1, 500);
    const id = `b_${crypto.randomBytes(16).toString('hex')}`;
    return adapter.transaction(async tx => {
      const config = await cfg(tx); D.slotById(config, slotId);
      const dayReason = D.bookingDayReason(config, date, time); if (dayReason) D.fail('SLOT_UNAVAILABLE', dayReason);
      const invId = D.inventoryId(date, slotId);
      const inv = D.cleanInventory(await tx.get(C.inventory, invId), date, slotId, config.capacity, time);
      D.ensureSpace(inv, people);
      inv.reservations[id] = { kind: 'block', people };
      const block = { id, date, slotId, people, note, status: 'active', createdAt: time.toISOString(), createdBy: openid };
      await tx.set(C.inventory, invId, inv);
      await tx.set(C.blocks, id, block);
      const result = D.clone(block); delete result.createdBy;
      return { block: result };
    });
  }
  async function adminUnblock(payload, identity) {
    const openid = admin(identity), time = clock();
    const id = D.text(payload.id, '占位编号', 10, 80);
    return adapter.transaction(async tx => {
      const config = await cfg(tx), block = await tx.get(C.blocks, id);
      if (!block) D.fail('BLOCK_NOT_FOUND', '后台占位不存在');
      if (block.status !== 'released') {
        const invId = D.inventoryId(block.date, block.slotId);
        const inv = D.cleanInventory(await tx.get(C.inventory, invId), block.date, block.slotId, config.capacity, time);
        const entry = inv.reservations[id];
        if (entry && entry.kind !== 'block') D.fail('INVENTORY_INVALID', '库存记录类型不一致，请人工核对');
        delete inv.reservations[id];
        block.status = 'released'; block.releasedAt = time.toISOString(); block.releasedBy = openid;
        await tx.set(C.inventory, invId, inv);
        await tx.set(C.blocks, id, block);
      }
      const result = D.clone(block); delete result.createdBy; delete result.releasedBy;
      return { block: result };
    });
  }
  async function adminRecordRefund(payload, identity) {
    const openid = admin(identity), time = clock(), id = orderId(payload);
    const reference = D.text(payload.reference, '商户平台全额原路退款流水号', 4, 120);
    return adapter.transaction(async tx => {
      const config = await cfg(tx), order = await tx.get(C.orders, id);
      if (!order) D.fail('ORDER_NOT_FOUND', '订单不存在');
      if (order.status === 'refund_recorded') {
        if (order.manualRefund?.reference !== reference) D.fail('IDEMPOTENCY_CONFLICT', '该订单已记录其他退款流水，请人工核对');
        return { order: D.publicOrder(order, time) };
      }
      if (!['refund_requested', 'payment_exception'].includes(order.status) || !(order.paidCents > 0)) D.fail('INVALID_TRANSITION', '只有已付款且待处理退款的订单可记录退款核对');
      const updated = { ...order, manualRefund: { reference, recordedBy: openid, recordedAt: time.toISOString(), amountCents: order.paidCents },
        paymentCheckPending: false,
        refundRecordNotice: '店员已录入全额原路退款的人工核对记录；此操作不会转账，未通过微信退款接口自动核验。' };
      const released = await releaseOrder(tx, updated, config, time, 'refund_recorded');
      if (released.reservation) {
        released.reservation.kind = 'released';
        await tx.set(C.orders, id, released);
      }
      return { order: D.publicOrder(released, time) };
    });
  }
  async function listOrders(identity, all = false) {
    const openid = all ? admin(identity) : owner(identity), time = clock();
    const orders = await adapter.listOrders(all ? null : openid, 100);
    const data = { orders: orders.map(order => D.publicOrder(order, time)) };
    if (all) data.blocks = (await adapter.listBlocks(100)).map(block => {
      const item = D.clone(block); delete item.createdBy; delete item.releasedBy; delete item._id; return item;
    });
    return data;
  }
  async function applyPaymentNotification(transaction) {
    // Internal entry point only: index.js calls this after verified WeChat HTTP signature + decryption.
    if (!transaction || transaction.trade_state !== 'SUCCESS') return { ignored: true };
    if (!paymentIdentity.appid || !paymentIdentity.mchid || transaction.appid !== paymentIdentity.appid || transaction.mchid !== paymentIdentity.mchid) D.fail('PAYMENT_MISMATCH', '支付商户信息不匹配');
    const order = typeof transaction.attach === 'string' ? await adapter.get(C.orders, transaction.attach) : null;
    if (!order || typeof payment.outTradeNo !== 'function' || payment.outTradeNo(order) !== transaction.out_trade_no ||
      transaction.payer?.openid !== order.ownerOpenid || transaction.amount?.total !== D.paymentAmount(order) || transaction.amount?.currency !== 'CNY') D.fail('PAYMENT_MISMATCH', '支付交易信息不匹配');
    const verified = typeof payment.validateTransaction === 'function' ? payment.validateTransaction(transaction, order) :
      { paid: true, paidCents: transaction.amount.total, transactionId: transaction.transaction_id, paidAt: transaction.success_time };
    await settlePaid(order.id, verified);
    return { accepted: true };
  }
  async function dispatch(event, identity = {}) {
    try {
      D.object(event); const payload = event.payload === undefined ? {} : D.object(event.payload);
      if (MAKER_ACTIONS.includes(event.action)) {
        return { ok: true, data: await maker.dispatch(event.action, payload, owner(identity)) };
      }
      let data;
      switch (event.action) {
        case 'bootstrap': data = D.publicBootstrap(await cfg()); break;
        case 'availability': data = await availability(payload); break;
        case 'createBooking': data = await createBooking(payload, identity); break;
        case 'createInquiry': data = await createInquiry(payload, identity); break;
        case 'getOrder': case 'refreshPayment': data = await getOrder(payload, identity); break;
        case 'cancelOrder': data = await cancelOrder(payload, identity); break;
        case 'getPayment': data = await getPayment(payload, identity); break;
        case 'listOrders': data = await listOrders(identity); break;
        case 'adminList': data = await listOrders(identity, true); break;
        case 'adminUpdate': data = await adminUpdate(payload, identity); break;
        case 'adminBlock': data = await adminBlock(payload, identity); break;
        case 'adminUnblock': data = await adminUnblock(payload, identity); break;
        case 'adminRecordRefund': data = await adminRecordRefund(payload, identity); break;
        case 'profile': { const openid = owner(identity); data = { openid, isAdmin: isAdmin(openid) }; break; }
        default: D.fail('UNKNOWN_ACTION', '不支持的操作');
      }
      return { ok: true, data };
    } catch (error) {
      if (!(error instanceof D.DomainError)) console.error('shop action failed', { action: event?.action, name: error?.name, code: error?.code });
      return { ok: false, error: { code: error instanceof D.DomainError ? error.code : 'INTERNAL_ERROR', message: error instanceof D.DomainError ? error.message : '服务暂时不可用，请稍后重试' } };
    }
  }
  async function reconcilePayments() {
    const pending = await adapter.listPendingPayments(100);
    const result = { scanned: pending.length, settled: 0, closed: 0, pending: 0, failed: 0, hasMore: pending.length === 100 };
    // Bounded batches; oldest attempts first. This method is intentionally absent from client dispatch.
    for (const order of pending) {
      try {
        const updated = await reconcile(order);
        if (updated.paidCents > 0) result.settled++;
        else if (updated.paymentClosed) result.closed++;
        else result.pending++;
      } catch (_) { result.failed++; }
    }
    return result;
  }
  return { dispatch, applyPaymentNotification, reconcilePayments };
}

module.exports = { createShopService, TRANSITIONS };
