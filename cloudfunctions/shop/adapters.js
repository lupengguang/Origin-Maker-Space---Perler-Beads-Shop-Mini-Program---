'use strict';

const { clone } = require('./domain');
const COLLECTIONS = Object.freeze({ config: 'shop_config', orders: 'shop_orders', inventory: 'shop_inventory', blocks: 'shop_blocks', makers: 'shop_makers', photos: 'shop_work_photos' });
function notFound(error) {
  return error?.errCode === -502005 || /DOCUMENT_NOT_EXIST|document.*not.*exist|document.*not.*found/i.test(String(error?.message || error?.errMsg || ''));
}
function cloudAdapter(db) {
  function reader(context) {
    return {
      async get(collection, id) {
        try {
          const result = await context.collection(collection).doc(id).get();
          return result.data || null;
        } catch (error) { if (notFound(error)) return null; throw error; }
      },
      async set(collection, id, value) {
        const data = clone(value); delete data._id;
        await context.collection(collection).doc(id).set({ data });
      },
      async remove(collection, id) {
        try { await context.collection(collection).doc(id).remove(); }
        catch (error) { if (!notFound(error)) throw error; }
      }
    };
  }
  return {
    ...reader(db),
    transaction(fn) { return db.runTransaction(tx => fn(reader(tx)), 5); },
    async listOrders(ownerOpenid, limit = 100) {
      let query = db.collection(COLLECTIONS.orders);
      if (ownerOpenid) query = query.where({ ownerOpenid });
      const result = await query.orderBy('createdAt', 'desc').limit(limit).get();
      return result.data || [];
    },
    async listBlocks(limit = 100) {
      const result = await db.collection(COLLECTIONS.blocks).where({ status: 'active' }).orderBy('createdAt', 'desc').limit(limit).get();
      return result.data || [];
    },
    async listPendingPayments(limit = 100) {
      const result = await db.collection(COLLECTIONS.orders).where({ paymentIntent: true, paidCents: 0, paymentClosed: false })
        .orderBy('paymentAttemptedAt', 'asc').limit(limit).get();
      return result.data || [];
    }
  };
}

// Serial, atomic snapshot transactions for deterministic local tests only; never used by index.js.
function memoryAdapter(initial = {}) {
  let data = clone(initial);
  let pending = Promise.resolve();
  function reader(snapshot) {
    return {
      async get(collection, id) { return snapshot[collection]?.[id] ? clone(snapshot[collection][id]) : null; },
      async set(collection, id, value) { (snapshot[collection] ||= {})[id] = clone(value); },
      async remove(collection, id) { if (snapshot[collection]) delete snapshot[collection][id]; }
    };
  }
  return {
    async get(collection, id) { return reader(data).get(collection, id); },
    async set(collection, id, value) { return this.transaction(tx => tx.set(collection, id, value)); },
    async remove(collection, id) { return this.transaction(tx => tx.remove(collection, id)); },
    transaction(fn) {
      const task = pending.then(async () => {
        const snapshot = clone(data);
        const result = await fn(reader(snapshot));
        data = snapshot;
        return result;
      });
      pending = task.catch(() => {});
      return task;
    },
    async listOrders(ownerOpenid, limit = 100) {
      return Object.values(data[COLLECTIONS.orders] || {}).filter(order => !ownerOpenid || order.ownerOpenid === ownerOpenid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(clone);
    },
    async listBlocks(limit = 100) {
      return Object.values(data[COLLECTIONS.blocks] || {}).filter(block => block.status === 'active')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(clone);
    },
    async listPendingPayments(limit = 100) {
      return Object.values(data[COLLECTIONS.orders] || {}).filter(order => order.paymentIntent === true && order.paidCents === 0 && order.paymentClosed === false)
        .sort((a, b) => a.paymentAttemptedAt.localeCompare(b.paymentAttemptedAt)).slice(0, limit).map(clone);
    },
    snapshot() { return clone(data); }
  };
}

module.exports = { COLLECTIONS, cloudAdapter, memoryAdapter };
