const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Runtime data lives beside the backend source, is gitignored, and never in the repo.
// ORDER_STORE_FILE lets tests point the store at a temporary directory.
const dataDirectory = path.join(__dirname, '..', 'data');
const storeFile = process.env.ORDER_STORE_FILE ? path.resolve(process.env.ORDER_STORE_FILE) : path.join(dataDirectory, 'orders.json');
const archiveFile = path.join(dataDirectory, 'orders_archive.json');
const tempFile = `${storeFile}.tmp`;
const storeVersion = 1;
// Fresh-store baseline: the numbering convention behind order 1001 / queue A1001.
// Applied ONLY when no store file exists, never on top of an existing store.
const freshStoreOrderNumber = 1000;

let restoring = false;        // suppresses writes while the store file is being restored
let storageFailed = false;    // latched on a failed write; every later mutation then fails
let storageError = null;
let nextOrderNumber = freshStoreOrderNumber;
// Additive marker recording that the ERPNext order-number seed has already run, so a
// later restart never re-queries ERPNext. null means "never seeded".
let seedMarker = null;

// Every mutation funnels through set/delete, so persistence also covers the direct
// store.orders / store.payments / store.idempotency writes made inside server.js.
class PersistedMap extends Map {
  set(key, value) { const result = super.set(key, value); persist(); return result; }
  delete(key) { const result = super.delete(key); persist(); return result; }
  clear() { const result = super.clear(); persist(); return result; }
}

const orders = new PersistedMap();
const payments = new PersistedMap();
const idempotency = new PersistedMap();
const archive = new Map();    // orders moved to orders_archive.json (test/ghost)
const events = new Set();     // runtime-only: SSE clients are never persisted

function now() { return new Date().toISOString(); }
function internalId(prefix) { return `${prefix}-${now().slice(0, 10).replaceAll('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`; }
function queueNumber() { return `A${String(nextOrderNumber).padStart(3, '0')}`; }
function emit(event) { const data = `data: ${JSON.stringify(event)}\n\n`; events.forEach((response) => response.write(data)); }
function addEventClient(response) { events.add(response); response.on('close', () => events.delete(response)); }
function findOrder(id) { return [...orders.values()].find((order) => order.id === id || order.order_number === id); }

// Get an existing persistent payment record for an order, or create one.
// Used by payment-confirmation flows so that an order always has a corresponding
// PAY-... record in store.payments, even when the payment was confirmed locally
// (test mode) without going through an external gateway. The record is created
// with status UNPAID and is updated to PAID by the confirmation flow.
function getOrCreatePayment(orderId, options = {}) {
  const mode = options.mode ?? 'TEST';
  const existing = [...payments.values()].find((p) => p.order_id === orderId);
  if (existing) return existing;
  const payment = {
    id: internalId('PAY'),
    order_id: orderId,
    amount: options.amount ?? null,
    method: options.method ?? null,
    status: options.status ?? 'UNPAID',
    transaction_id: options.transaction_id ?? null,
    mode,
    idempotency_key: options.idempotency_key ?? null,
    created_at: options.created_at ?? now(),
    updated_at: options.updated_at ?? now(),
  };
  payments.set(payment.id, payment);
  return payment;
}

// Look up an order-level payment object (embedded in archived orders or in
// orders that were confirmed locally without a separate PAY record). Returns
// the payment object if present, else null. Never fabricates records.
function getOrderPayment(order) {
  if (!order || !order.payment) return null;
  return order.payment;
}

// Events are deliberately excluded from the snapshot: SSE connections are runtime-only.
// seeded_from_erpnext is additive: absent until seeding actually runs.
function snapshot() {
  const data = {
    version: storeVersion,
    next_order_number: nextOrderNumber,
    orders: [...orders.values()],
    payments: [...payments.values()],
    idempotency: [...idempotency.entries()],
  };
  if (seedMarker) data.seeded_from_erpnext = seedMarker;
  return data;
}

function storageUnavailable(message, code) {
  return Object.assign(new Error(message), { code: code || 'ORDER_STORE_UNAVAILABLE' });
}

// Atomic write: full payload -> temporary file in the same directory -> fsync -> rename.
// A crash may leave the temporary file behind but can never truncate the live store.
function persist() {
  if (restoring) return;
  if (storageFailed) throw storageError;
  let handle = null;
  try {
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
    handle = fs.openSync(tempFile, 'w');
    fs.writeFileSync(handle, JSON.stringify(snapshot(), null, 2));
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = null;
    fs.renameSync(tempFile, storeFile);
  } catch (caught) {
    if (handle !== null) { try { fs.closeSync(handle); } catch { /* already closed */ } }
    storageFailed = true;
    storageError = storageUnavailable(`Order store could not be persisted to ${storeFile}: ${caught.message}. New orders are refused until this is fixed.`);
    console.error('Order store persistence failed: %s', storageError.message);
    throw storageError;
  }
}

function orderNumber() { nextOrderNumber += 1; persist(); return String(nextOrderNumber); }
function saveOrder(order) { order.updated_at = now(); orders.set(order.id, order); emit({ type: 'ORDER_UPDATED', order }); return order; }
function assertStorageReady() { if (storageFailed) throw storageError; }

// Read-only view for the bootstrap layer. Exposes derived flags only - never a setter.
function getOrderNumberState() {
  return {
    next_order_number: nextOrderNumber,
    fresh_baseline: freshStoreOrderNumber,
    has_local_orders: orders.size > 0,
    has_local_payments: payments.size > 0,
    has_local_idempotency: idempotency.size > 0,
    has_local_records: orders.size > 0 || payments.size > 0 || idempotency.size > 0,
    seeded: Boolean(seedMarker),
    seed_marker: seedMarker,
    storage_ready: !storageFailed,
    store_file: storeFile,
  };
}

// Raises the counter to max(current, erpNextMax) and records the seed marker.
// Strictly one-way: it never lowers the counter and never runs when real local records
// exist, when the counter already advanced, or when seeding already happened.
// erpNextOrderNumber may be null/undefined when ERPNext holds no usable numeric prefix,
// in which case the fresh baseline is kept. persist() throws on failure, so a seed that
// cannot be written durably fails closed instead of silently pretending to succeed.
function seedOrderNumberIfNeeded(erpNextOrderNumber) {
  if (storageFailed) throw storageError;
  if (orders.size > 0 || payments.size > 0 || idempotency.size > 0) return { applied: false, reason: 'LOCAL_RECORDS_PRESENT', state: getOrderNumberState() };
  if (seedMarker) return { applied: false, reason: 'ALREADY_SEEDED', state: getOrderNumberState() };
  if (nextOrderNumber > freshStoreOrderNumber) return { applied: false, reason: 'COUNTER_ALREADY_ADVANCED', state: getOrderNumberState() };
  const candidate = Number.isSafeInteger(erpNextOrderNumber) && erpNextOrderNumber > 0 ? erpNextOrderNumber : freshStoreOrderNumber;
  if (candidate < nextOrderNumber) return { applied: false, reason: 'REFUSING_TO_LOWER_COUNTER', state: getOrderNumberState() };
  nextOrderNumber = candidate;
  seedMarker = { max_erp_order_number: Number.isSafeInteger(erpNextOrderNumber) && erpNextOrderNumber > 0 ? erpNextOrderNumber : null, seeded_at: now() };
  persist();
  console.info('Order number seeded from ERPNext store_file=%s next_order_number=%d max_erp_order_number=%s', storeFile, nextOrderNumber, seedMarker.max_erp_order_number);
  return { applied: true, reason: 'SEEDED', state: getOrderNumberState() };
}

// Runs once when the backend starts. Throws on unreadable or corrupt storage so the
// process fails loudly instead of starting empty and silently losing orders.
function load() {
  if (!fs.existsSync(storeFile)) {
    nextOrderNumber = freshStoreOrderNumber;
    persist();
    console.info('Order store initialised at %s (fresh store, next order number %d)', storeFile, nextOrderNumber + 1);
    return;
  }
  let raw;
  try { raw = fs.readFileSync(storeFile, 'utf8'); }
  catch (caught) { throw storageUnavailable(`Order store file ${storeFile} could not be read: ${caught.message}`); }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (caught) {
    throw storageUnavailable(`Order store file ${storeFile} contains invalid JSON and was left untouched for investigation: ${caught.message}`, 'ORDER_STORE_CORRUPT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw storageUnavailable(`Order store file ${storeFile} is not a valid order store and was left untouched for investigation.`, 'ORDER_STORE_CORRUPT');
  }
  restoring = true;
  try {
    const stored = Number(parsed.next_order_number);
    nextOrderNumber = Number.isFinite(stored) && stored > 0 ? stored : freshStoreOrderNumber;
    (Array.isArray(parsed.orders) ? parsed.orders : []).forEach((order) => {
      if (order && order.id && !isArchivedOrder(order)) {
        orders.set(order.id, order);
      } else {
        archive.set(order ? order.id : 'unknown', order || null);
      }
    });
    (Array.isArray(parsed.payments) ? parsed.payments : []).forEach((payment) => { if (payment && payment.id) payments.set(payment.id, payment); });
    (Array.isArray(parsed.idempotency) ? parsed.idempotency : []).forEach((entry) => { if (Array.isArray(entry) && entry.length === 2) idempotency.set(entry[0], entry[1]); });
    if (parsed.seeded_from_erpnext && typeof parsed.seeded_from_erpnext === 'object' && !Array.isArray(parsed.seeded_from_erpnext)) seedMarker = parsed.seeded_from_erpnext;
  } finally { restoring = false; }
  console.info('Order store loaded from %s (orders=%d payments=%d idempotency=%d archived=%d next order number %d)', storeFile, orders.size, payments.size, idempotency.size, archive.size, nextOrderNumber + 1);
}

function isArchivedOrder(order) {
  if (!order || !order.order_number) return false;
  try {
    const raw = fs.readFileSync(archiveFile, 'utf8');
    const parsed = JSON.parse(raw);
    const archived = Array.isArray(parsed.orders) ? parsed.orders : [];
    return archived.some((a) => a && a.order_number === order.order_number);
  } catch { return false; }
}

load();

module.exports = {
  orders,
  payments,
  idempotency,
  events,
  now,
  internalId,
  orderNumber,
  queueNumber,
  emit,
  addEventClient,
  findOrder,
  saveOrder,
  persist,
  assertStorageReady,
  getOrderNumberState,
  seedOrderNumberIfNeeded,
  storeFile,
  freshStoreOrderNumber,
  getOrCreatePayment,
  getOrderPayment,
};
