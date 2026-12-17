const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { menuItems } = require('./menu');
const store = require('./store');
const inventoryClient = require('./inventoryClient');
const erpnextPos = require('./erpnextPos');

const envFile = path.join(__dirname, '..', '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'TEST';
const allowedOrigins = new Set((process.env.CORS_ORIGINS || 'http://localhost:3000').split(',').map((value) => value.trim()).filter(Boolean));
const orderStates = ['NEW', 'CONFIRMED', 'PREPARING', 'READY', 'RECEIVED', 'COMPLETED', 'CANCELLED'];
const paymentStates = ['UNPAID', 'PAYMENT_PENDING', 'PAID', 'PAYMENT_FAILED', 'PAYMENT_CANCELLED', 'PAYMENT_EXPIRED', 'REFUNDED'];
const transitions = { NEW: ['CONFIRMED', 'PREPARING', 'CANCELLED'], CONFIRMED: ['PREPARING', 'CANCELLED'], PREPARING: ['READY', 'CANCELLED'], READY: ['RECEIVED', 'COMPLETED'], RECEIVED: ['COMPLETED'], COMPLETED: [], CANCELLED: [] };
function erpNextConfiguration() {
  const baseUrl = (process.env.ERPNEXT_API_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.ERPNEXT_API_KEY || '').trim();
  const apiSecret = (process.env.ERPNEXT_API_SECRET || '').trim();
  return { baseUrl, apiKey, apiSecret, complete: Boolean(baseUrl && apiKey && apiSecret) };
}

function responseJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}
function error(response, status, code, message) { responseJson(response, status, { success: false, error: { code, message } }); }
function ok(response, body) { responseJson(response, 200, { success: true, ...body }); }
function cors(response, request) {
  const origin = request.headers.origin;
  if (origin && allowedOrigins.has(origin)) response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, X-Webhook-Signature');
}
function readBody(request) {
  return new Promise((resolve, reject) => {
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; if (raw.length > 1_000_000) reject(new Error('Request too large')); });
    request.on('end', () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON')); } });
    request.on('error', reject);
  });
}
function requestIdempotency(request, body) { return request.headers['idempotency-key'] || body.idempotencyKey || null; }

// Staff authorization middleware
function requireStaffAuth(request, response, next) {
  const token = request.headers['x-staff-token'];
  const expected = process.env.STAFF_TOKEN;
  if (!expected) {
    console.warn('STAFF_TOKEN not set in environment');
    return error(response, 500, 'STAFF_AUTH_NOT_CONFIGURED', 'Staff authentication not configured on server');
  }
  if (!token || token !== expected) {
    return error(response, 403, 'FORBIDDEN', 'Invalid or missing staff token');
  }
  next();
}
// Serializes order/payment intake on this backend instance so concurrent
// kiosk checkouts cannot both pass the same remaining-stock check. ERPNext
// remains decisive for the absolute stock number; this only prevents local
// check-then-act races. ERPNext's submitted POS Sales Invoice stock validation
// is the final guard against oversell across systems.
let orderIntakeQueue = Promise.resolve();
function withOrderIntake(task) {
  const next = orderIntakeQueue.then(task, task);
  orderIntakeQueue = next.catch(() => {});
  return next;
}
function serveStatic(response, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(__dirname, '..', '..', 'frontend', requested.slice(1));
  const rootPath = path.resolve(__dirname, '..', '..', 'frontend');
  if (!filePath.startsWith(rootPath) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
  const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  response.writeHead(200, { 'Content-Type': contentTypes[path.extname(filePath)] || 'application/octet-stream' });
  response.end(fs.readFileSync(filePath));
  return true;
}
function itemFromRequest(item) { return menuItems.find((candidate) => candidate.id === (item.item_id || item.itemId || item.id)); }
async function currentStockMapForOrder() {
  // Authoritative check source for order intake. Inventory Service live stock is
  // decisive; when Inventory Service is unreachable the stock is UNKNOWN and order
  // intake must fail closed rather than trusting browser-supplied values.
  return inventoryClient.getStockMap();
}
async function normalizeItems(input) {
  if (!Array.isArray(input) || input.length === 0) throw Object.assign(new Error('At least one item is required.'), { code: 'INVALID_ITEMS' });
  const stockMap = await currentStockMapForOrder();
  const totals = new Map();
  for (const requested of input) {
    const menuItem = itemFromRequest(requested);
    const quantity = Number(requested.quantity);
    if (!menuItem) throw Object.assign(new Error('One or more items are invalid.'), { code: 'INVALID_ITEM' });
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw Object.assign(new Error('Quantity must be a whole number from 1 to 99.'), { code: 'INVALID_QUANTITY' });
    totals.set(menuItem.id, (totals.get(menuItem.id) || 0) + quantity);
  }
  return [...totals.entries()].map(([id, quantity]) => {
    const menuItem = menuItems.find((candidate) => candidate.id === id);
    const authoritative = stockMap.get(id);
    if (!menuItem) throw Object.assign(new Error('One or more items are invalid.'), { code: 'INVALID_ITEM' });
    if (!authoritative) throw Object.assign(new Error(`Stock for ${menuItem.name} could not be verified. Please try again.`), { code: 'STOCK_UNVERIFIED' });
    if (authoritative.available === false) throw Object.assign(new Error(`${menuItem.name} is unavailable.`), { code: 'ITEM_UNAVAILABLE' });
    const rawStock = authoritative.current_stock;
    const stock = rawStock === undefined || rawStock === null || rawStock === '' ? null : Number(rawStock);
    if (stock === null || !Number.isFinite(stock)) throw Object.assign(new Error(`Stock for ${menuItem.name} could not be verified. Please try again.`), { code: 'STOCK_UNVERIFIED' });
    if (quantity > stock) throw Object.assign(new Error(`Only ${Math.max(0, stock)} ${menuItem.name} available.`), { code: 'INSUFFICIENT_STOCK' });
    return { item_id: menuItem.id, name: menuItem.name, category: menuItem.category, quantity, unit_price: menuItem.price, subtotal: menuItem.price * quantity };
  });
}
async function createOrder(body, payment) {
  const lineItems = await normalizeItems(body.items);
  const subtotal = lineItems.reduce((sum, item) => sum + item.subtotal, 0);
  const requestedPaymentMethod = payment?.method || body.paymentMethod || null;
  const normalizedPaymentMethod = ['CASH', 'CASH COUNTER'].includes(String(requestedPaymentMethod || '').toUpperCase()) ? 'CASH' : requestedPaymentMethod;
  const orderPayment = payment ? { ...payment, method: normalizedPaymentMethod } : { method: normalizedPaymentMethod, status: 'UNPAID', transaction_id: null };
  const initialStatus = orderPayment.status === 'PAID' ? 'CONFIRMED' : 'NEW';
  const order = {
    id: store.internalId('ORD'), order_number: store.orderNumber(), queue_number: store.queueNumber(), source: body.source || 'KIOSK', items: lineItems,
    subtotal, discount: 0, tax: 0, total: subtotal, payment: orderPayment,
    order_type: body.orderType || body.order_type || null, status: initialStatus, created_at: store.now(), updated_at: store.now(), status_history: [{ status: initialStatus, changed_at: store.now(), changed_by: body.source || 'KIOSK' }]
  };
  return store.saveOrder(order);
}
function publicPayment(payment) { return { id: payment.id, paymentStatus: payment.status, payment_id: payment.id, paymentUrl: payment.payment_url || null, mode: payment.mode }; }
function updatePayment(payment, status, transactionId = payment.transaction_id) {
  if (!paymentStates.includes(status)) throw new Error('Invalid payment state.');
  payment.status = status; payment.transaction_id = transactionId; payment.updated_at = store.now();
  const order = payment.order_id && store.findOrder(payment.order_id);
  if (order) {
    order.payment.status = status;
    order.payment.transaction_id = transactionId;
    if (status === 'PAID' && order.status === 'NEW') {
      order.status = 'CONFIRMED';
      order.status_history.push({ status: 'CONFIRMED', changed_at: store.now(), changed_by: 'PAYMENT' });
    }
    store.saveOrder(order);
  }
  return payment;
}
async function route(request, response) {
  cors(response, request);
  if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (request.method === 'GET' && url.pathname === '/') {
      const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Byte Bistro Backend</title><style>body{font-family:sans-serif;margin:2rem;}h1{font-size:1.5rem;}ul{line-height:1.6;} .ok{color:#0a7a0a;} .unconfigured{color:#b35900;}</style></head>
<body><h1>Byte Bistro Backend</h1>
<p><strong>Service:</strong> backend</p>
<p><strong>Environment:</strong> ${NODE_ENV}</p>
<p><strong>Port:</strong> ${PORT}</p>
<h2>Health</h2>
<ul><li class="${erpNextConfiguration().complete ? 'ok' : 'unconfigured'}">ERPNext: ${erpNextConfiguration().complete ? 'configured' : 'unconfigured'}</li><li class="${process.env.PAYMENT_PROVIDER_URL ? 'ok' : 'unconfigured'}">Payment: ${process.env.PAYMENT_PROVIDER_URL ? 'configured' : 'unconfigured'}</li></ul>
<h2>API Endpoints</h2>
<ul><li>GET /api/health</li><li>GET /api/health/database</li><li>GET /api/health/erpnext</li><li>GET /api/health/payment</li><li>GET /api/menu</li><li>GET /api/inventory</li><li>GET /api/orders</li><li>GET /api/kitchen/orders</li></ul>
<p><em>Use GET /api/health for the authoritative backend health status.</em></p>
</body></html>`;
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(html);
      return;
    }
    if (request.method === 'GET' && !url.pathname.startsWith('/api/') && serveStatic(response, url.pathname)) return;
    if (request.method === 'GET' && url.pathname === '/api/health') return ok(response, { status: 'ok', service: 'backend', timestamp: store.now(), environment: NODE_ENV });
    if (request.method === 'GET' && url.pathname === '/api/health/database') return ok(response, { status: 'unconfigured', dependency: 'database', message: 'DATABASE_URL is not configured; development store is in memory.' });
    if (request.method === 'GET' && url.pathname === '/api/health/erpnext') return ok(response, { status: erpNextConfiguration().complete ? 'configured' : 'unconfigured', dependency: 'erpnext' });
    if (request.method === 'GET' && url.pathname === '/api/health/payment') return ok(response, { status: process.env.PAYMENT_PROVIDER_URL ? 'configured' : 'unconfigured', dependency: 'payment', mode: PAYMENT_MODE });
    if (request.method === 'GET' && url.pathname === '/api/menu') {
      try {
        const data = await inventoryClient.getMenuStock();
        return ok(response, data);
      } catch { /* Inventory Service unavailable: keep the menu loadable with static availability */ }
      const categories = [...new Set(menuItems.map((item) => item.category))];
      const items = menuItems.map((item) => ({ ...item, available: true }));
      return ok(response, { categories, items });
    }
    if (request.method === 'GET' && url.pathname === '/api/inventory') {
      try {
        const data = await inventoryClient.getInventory();
        return ok(response, data);
      } catch (caught) {
        const status = caught.httpStatus || 502;
        const code = caught.code || 'INVENTORY_SERVICE_ERROR';
        return error(response, status, code, caught.message);
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/inventory/lookup') {
      // Read-only diagnostic for exactly the five allowlisted Item codes.
      // Proxied to Inventory Service.
      try {
        const data = await inventoryClient.lookupItem(url.searchParams.get('item_code'));
        return ok(response, data);
      } catch (caught) {
        const status = caught.httpStatus || 502;
        const code = caught.code || 'INVENTORY_SERVICE_ERROR';
        return error(response, status, code, caught.message);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/inventory/receive/validate') {
      // Proxied to Inventory Service.
      try {
        const body = await readBody(request);
        const data = await inventoryClient.validateReceive(body);
        return ok(response, data);
      } catch (caught) {
        const status = caught.httpStatus || 502;
        const code = caught.code || 'INVENTORY_SERVICE_ERROR';
        return error(response, status, code, caught.message);
      }
    }

    if (request.method === 'GET' && url.pathname === '/api/orders/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); response.write(`data: ${JSON.stringify({ type: 'CONNECTED' })}\n\n`); store.addEventClient(response); return;
    }
    if (request.method === 'GET' && (url.pathname === '/api/orders' || url.pathname === '/api/kitchen/orders')) {
      let results = [...store.orders.values()]; const status = url.searchParams.get('status');
      if (status) results = results.filter((order) => order.status === status || order.payment.status === status);
      if (url.pathname === '/api/kitchen/orders') results = results.filter((order) => order.payment.status === 'PAID' && !['RECEIVED', 'COMPLETED', 'CANCELLED'].includes(order.status));
      return ok(response, { orders: results });
    }
    if (request.method === 'GET' && parts[0] === 'api' && parts[1] === 'orders' && parts[2] === 'by-number') {
      const order = store.findOrder(parts[3]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.'); return ok(response, { order });
    }
    if (request.method === 'GET' && parts[0] === 'api' && parts[1] === 'customer-display' && parts[2] === 'orders') {
      const order = store.findOrder(parts[3]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.'); return ok(response, { order: { order_number: order.order_number, status: order.status, payment_status: order.payment.status, updated_at: order.updated_at } });
    }
    if (request.method === 'GET' && parts[0] === 'api' && parts[1] === 'orders' && parts.length === 3) {
      const order = store.findOrder(parts[2]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.'); return ok(response, { order });
    }
    if (request.method === 'POST' && url.pathname === '/api/payments') {
      const body = await readBody(request); const key = requestIdempotency(request, body);
      if (!key) return error(response, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'An idempotency key is required.');
      return withOrderIntake(async () => {
      if (store.idempotency.has(key)) return ok(response, { payment: publicPayment(store.idempotency.get(key)) });
      const lineItems = await normalizeItems(body.items); const amount = lineItems.reduce((sum, item) => sum + item.subtotal, 0);
      if (Number(body.total) !== amount) return error(response, 400, 'TOTAL_MISMATCH', 'The submitted total does not match authoritative menu prices.');
      const payment = { id: store.internalId('PAY'), order_id: null, amount, method: body.paymentProvider || body.paymentCategory, status: 'PAYMENT_PENDING', transaction_id: null, mode: PAYMENT_MODE, idempotency_key: key, created_at: store.now(), updated_at: store.now() };
      store.payments.set(payment.id, payment); store.idempotency.set(key, payment); store.emit({ type: 'PAYMENT_UPDATED', payment: publicPayment(payment) });
      return responseJson(response, 201, { success: true, payment: publicPayment(payment) });
      });
    }
    if (request.method === 'GET' && parts[0] === 'api' && parts[1] === 'payments' && parts[3] === 'status') {
      const payment = store.payments.get(parts[2]); if (!payment) return error(response, 404, 'PAYMENT_NOT_FOUND', 'Payment not found.'); return ok(response, { payment: publicPayment(payment) });
    }
    // Order-level payment status lookup. Supports archived orders that were
    // confirmed locally (test mode) without a separate PAY-... record.
    // Returns the embedded order-level payment object if present; otherwise
    // returns 404. Never fabricates records.
    if (request.method === 'GET' && parts[0] === 'api' && parts[1] === 'orders' && parts[2] === 'payment' && parts[3] === 'status') {
      const order = store.findOrder(parts[2]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.');
      const payment = store.getOrderPayment(order); if (!payment) return error(response, 404, 'PAYMENT_NOT_FOUND', 'No payment recorded for this order.');
      return ok(response, { payment: publicPayment(payment), source: 'order-level' });
    }
    if (request.method === 'POST' && parts[0] === 'api' && parts[1] === 'payments' && parts[3] === 'cancel') {
      const payment = store.payments.get(parts[2]); if (!payment) return error(response, 404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
      if (['PAID', 'REFUNDED'].includes(payment.status)) return error(response, 409, 'PAYMENT_ALREADY_SETTLED', 'A settled payment cannot be cancelled.');
      updatePayment(payment, 'PAYMENT_CANCELLED'); return ok(response, { payment: publicPayment(payment) });
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/webhook') {
      const expected = process.env.PAYMENT_WEBHOOK_SECRET; if (!expected) return error(response, 503, 'PAYMENT_NOT_CONFIGURED', 'Payment webhook secret is not configured.');
      if (request.headers['x-webhook-signature'] !== expected) return error(response, 401, 'INVALID_WEBHOOK_SIGNATURE', 'Payment webhook signature could not be verified.');
      const body = await readBody(request); const payment = store.payments.get(body.payment_id); if (!payment) return error(response, 404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
      if (body.status === 'PAID') return error(response, 503, 'ERP_NONCASH_PAYMENT_NOT_READY', 'A provider payment cannot be marked paid until its settlement is posted to ERPNext. Non-cash ERPNext payment posting is not yet integrated.');
      updatePayment(payment, body.status, body.transaction_id); return ok(response, { payment: publicPayment(payment) });
    }
    if (request.method === 'POST' && url.pathname === '/api/orders') {
      const body = await readBody(request); const key = requestIdempotency(request, body);
      return withOrderIntake(async () => {
      try {
        if (key && store.idempotency.has(key) && store.idempotency.get(key).order_id) return ok(response, { order: store.findOrder(store.idempotency.get(key).order_id) });
        const payment = body.paymentId ? store.payments.get(body.paymentId) : null;
        if (body.paymentId && (!payment || payment.status !== 'PAID')) return error(response, 409, 'PAYMENT_NOT_VERIFIED', 'Payment must be verified as PAID before the order is created.');
        const source = body.source || 'KIOSK';
        if (!['KIOSK', 'CASHIER'].includes(source)) return error(response, 400, 'INVALID_ORDER_SOURCE', 'Order source must be KIOSK or CASHIER.');
        const order = await createOrder({ ...body, source }, payment ? { method: payment.method, status: 'PAID', transaction_id: payment.transaction_id } : null);
        if (payment) { payment.order_id = order.id; store.payments.set(payment.id, payment); }
        if (key) { store.idempotency.set(key, { order_id: order.id }); }
        return responseJson(response, 201, { success: true, order });
      } catch (caught) {
        const status = caught.httpStatus || (caught.code ? 409 : 500);
        return error(response, status, caught.code || 'INTERNAL_ERROR', caught.message);
      }
      });
    }
    if (request.method === 'POST' && url.pathname === '/api/orders/cash-intent') {
      const body = await readBody(request); const key = requestIdempotency(request, body);
      if (!key) return error(response, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'An idempotency key is required.');
      return withOrderIntake(async () => {
      if (store.idempotency.has(key)) {
        const existing = store.idempotency.get(key);
        return ok(response, { order: store.findOrder(existing.order_id), payment: publicPayment(store.payments.get(existing.payment_id)) });
      }
      const lineItems = await normalizeItems(body.items); const amount = lineItems.reduce((sum, item) => sum + item.subtotal, 0);
      if (Number(body.total) !== amount) return error(response, 400, 'TOTAL_MISMATCH', 'The submitted total does not match authoritative menu prices.');
      const payment = { id: store.internalId('PAY'), order_id: null, amount, method: body.paymentProvider || body.paymentCategory, status: 'PAYMENT_PENDING', transaction_id: null, mode: PAYMENT_MODE, idempotency_key: key, created_at: store.now(), updated_at: store.now() };
      store.payments.set(payment.id, payment);
      const order = await createOrder(body, { method: payment.method, status: 'PAYMENT_PENDING', transaction_id: null });
      payment.order_id = order.id;
      store.payments.set(payment.id, payment);
      store.idempotency.set(key, { order_id: order.id, payment_id: payment.id });
      return responseJson(response, 201, { success: true, order, payment: publicPayment(payment) });
      });
    }
    if (request.method === 'PATCH' && parts[0] === 'api' && parts[1] === 'orders' && parts[3] === 'status') {
      const body = await readBody(request); const order = store.findOrder(parts[2]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (!orderStates.includes(body.status) || !transitions[order.status].includes(body.status)) return error(response, 409, 'INVALID_STATUS_TRANSITION', `Cannot move ${order.status} to ${body.status}.`);
      if (body.status === 'CANCELLED' && (order.erpnext_sales_invoice || order.payment?.status === 'PAID')) {
        return error(response, 503, 'ERP_SALE_REVERSAL_NOT_READY', 'This paid order has an ERPNext sale. Cancellation is disabled until the ERPNext Credit Note and stock-return workflow is integrated.');
      }
      if (body.status === 'CONFIRMED' && (!order.payment || order.payment.status !== 'PAID')) {
        return error(response, 409, 'PAYMENT_REQUIRED', 'An order cannot be confirmed unless payment has been recorded as PAID.');
      }
      order.status = body.status; order.status_history.push({ status: body.status, changed_at: store.now(), changed_by: body.changed_by || 'API' }); store.saveOrder(order); return ok(response, { order });
    }
    if (request.method === 'PATCH' && parts[0] === 'api' && parts[1] === 'kitchen' && parts[2] === 'orders' && parts[4] === 'status') {
      const order = store.findOrder(parts[3]); const body = await readBody(request); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (!['PREPARING', 'READY', 'RECEIVED'].includes(body.status) || !transitions[order.status].includes(body.status)) return error(response, 409, 'INVALID_KITCHEN_TRANSITION', 'Invalid kitchen status transition.');
      // Require payment PAID for PREPARING or READY
      if (['PREPARING', 'READY'].includes(body.status)) {
        if (!order.payment || order.payment.status !== 'PAID') {
          return error(response, 409, 'PAYMENT_REQUIRED', 'Order must have payment status PAID before moving to PREPARING or READY.');
        }
      }
      // RECEIVED should only be set via staff receive endpoint
      if (body.status === 'RECEIVED') {
        return error(response, 409, 'INVALID_KITCHEN_TRANSITION', 'RECEIVED status can only be set via staff release endpoint.');
      }
      order.status = body.status; order.status_history.push({ status: body.status, changed_at: store.now(), changed_by: 'KDS' }); store.saveOrder(order); return ok(response, { order });
    }
    if (request.method === 'POST' && parts[0] === 'api' && parts[1] === 'orders' && parts[3] === 'cancel') {
      const order = store.findOrder(parts[2]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.'); if (!transitions[order.status].includes('CANCELLED')) return error(response, 409, 'CANNOT_CANCEL_ORDER', 'This order cannot be cancelled.');
      if (order.erpnext_sales_invoice || order.payment?.status === 'PAID') {
        return error(response, 503, 'ERP_SALE_REVERSAL_NOT_READY', 'This paid order has an ERPNext sale. Cancellation is disabled until the ERPNext Credit Note and stock-return workflow is integrated.');
      }
      order.status = 'CANCELLED'; order.status_history.push({ status: 'CANCELLED', changed_at: store.now(), changed_by: 'POS' }); store.saveOrder(order); return ok(response, { order });
    }
    if (request.method === 'POST' && parts[0] === 'api' && parts[1] === 'orders' && parts[3] === 'payment' && parts[4] === 'cash') {
      const body = await readBody(request); const key = requestIdempotency(request, body);
      return withOrderIntake(async () => {
      const order = store.findOrder(parts[2]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.');
      const received = Number(body.cashReceived);
      if (!Number.isFinite(received) || received < order.total) return error(response, 400, 'INSUFFICIENT_CASH', 'Cash received is less than the authoritative amount due.');
      if (order.payment && order.payment.status === 'PAID') {
        if (!key) return error(response, 409, 'PAYMENT_ALREADY_RECORDED', 'This order is already marked paid.');
        const existing = store.idempotency.get(`cash-payment:${order.id}:${key}`);
        if (existing && existing.transaction_id === order.payment.transaction_id && Number(existing.cash_received) === received) {
          return ok(response, { order, change: order.change ?? order.payment.change ?? 0, idempotent: true });
        }
        return error(response, 409, 'PAYMENT_CONFLICT', 'A different payment was already recorded for this order.');
      }
      if (!['UNPAID', 'PAYMENT_PENDING'].includes(order.payment?.status)) return error(response, 409, 'PAYMENT_STATE_INVALID', 'Cash payment cannot be recorded in the current payment state.');
      let erpInvoice;
      try {
        erpInvoice = await erpnextPos.createOrReusePosInvoice({ ...order, payment: { ...order.payment, method: 'CASH' } });
      } catch (caught) {
        return error(response, caught.httpStatus || 502, caught.code || 'ERPNEXT_SALES_FAILED', caught.message || 'ERPNext could not record this cash sale.');
      }
      const change = received - order.total;
      const transactionId = store.internalId('CASH');
      order.erpnext_sales_invoice = erpInvoice.name;
      order.erpnext_sales_invoice_status = 'SUBMITTED';
      order.erpnext_stock_updated = true;
      order.payment = { ...order.payment, method: order.payment.method || 'CASH', status: 'PAID', transaction_id: transactionId, cash_received: received, change };
      order.cash_received = received;
      order.change = change;
      order.status = order.status === 'NEW' ? 'CONFIRMED' : order.status;
      order.status_history.push({ status: order.status, changed_at: store.now(), changed_by: 'POS' });
      if (key) store.idempotency.set(`cash-payment:${order.id}:${key}`, { order_id: order.id, transaction_id: transactionId, cash_received: received, change });
      const payment = [...store.payments.values()].find((candidate) => candidate.order_id === order.id);
      if (payment) updatePayment(payment, 'PAID', order.payment.transaction_id);
      store.saveOrder(order); return ok(response, { order, change });
      });
    }
    if (request.method === 'POST' && parts[0] === 'api' && parts[1] === 'orders' && parts[3] === 'payment' && parts[4] === 'confirm') {
      const body = await readBody(request); const key = requestIdempotency(request, body);
      return withOrderIntake(async () => {
      const order = store.findOrder(parts[2]); if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.');
      const method = String(body.method || '').toUpperCase();
      if (!['CARD', 'QR PH', 'ONLINE BANKING'].includes(method)) return error(response, 400, 'INVALID_PAYMENT_METHOD', 'Only CARD, QR PH, or ONLINE BANKING are supported for payment confirmation.');
      if (order.payment && order.payment.status === 'PAID') {
        if (!key) return error(response, 409, 'PAYMENT_ALREADY_RECORDED', 'This order is already marked paid.');
        const existing = store.idempotency.get(`confirm-payment:${order.id}:${key}`);
        if (existing && existing.transaction_id === order.payment.transaction_id) {
          return ok(response, { order, idempotent: true });
        }
        return error(response, 409, 'PAYMENT_CONFLICT', 'A different payment was already recorded for this order.');
      }
      if (!['UNPAID', 'PAYMENT_PENDING'].includes(order.payment?.status)) return error(response, 409, 'PAYMENT_STATE_INVALID', 'Payment confirmation cannot be recorded in the current payment state.');
      if (!process.env.PAYMENT_PROVIDER_URL || !process.env.PAYMENT_WEBHOOK_SECRET) {
        return error(response, 503, 'PAYMENT_PROVIDER_NOT_CONFIGURED', 'Card, QR PH, and online banking payments cannot be confirmed until a real payment provider and verified webhook are configured.');
      }
      return error(response, 503, 'PAYMENT_CONFIRMATION_DISABLED', 'Manual non-cash payment confirmation is disabled. The provider webhook must verify settlement and create the matching ERPNext payment record before the order can be marked paid.');
      });
    }
    if (request.method === 'POST' && parts[0] === 'api' && parts[1] === 'payments' && parts[3] === 'refund') {
      return error(response, 503, 'ERP_REFUND_NOT_READY', 'Refunds are disabled until the ERPNext Credit Note and payment reversal workflow is integrated. No local-only refund was recorded.');
    }
    // Staff order receive endpoint
    if (request.method === 'POST' && parts[0] === 'api' && parts[1] === 'orders' && parts[3] === 'receive') {
      // Staff authorization
      const token = request.headers['x-staff-token'];
      const expected = process.env.STAFF_TOKEN;
      if (!expected) {
        return error(response, 500, 'STAFF_AUTH_NOT_CONFIGURED', 'Staff authentication not configured on server');
      }
      if (!token || token !== expected) {
        return error(response, 403, 'FORBIDDEN', 'Invalid or missing staff token');
      }
      const order = store.findOrder(parts[2]);
      if (!order) return error(response, 404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.status !== 'READY') return error(response, 409, 'INVALID_STATUS', 'Order must be READY to be received');
      // Move READY -> RECEIVED -> COMPLETED in a single persistence
      order.status = 'COMPLETED';
      order.status_history.push({ status: 'RECEIVED', changed_at: store.now(), changed_by: 'STAFF' });
      order.status_history.push({ status: 'COMPLETED', changed_at: store.now(), changed_by: 'STAFF' });
      store.saveOrder(order);
      return ok(response, { order });
    }
    return error(response, 404, 'NOT_FOUND', 'Endpoint not found.');
  } catch (caught) {
    const status = caught.httpStatus || (caught.message === 'Request too large' ? 413 : caught.code ? 400 : 500);
    return error(response, status, caught.code || 'INTERNAL_ERROR', status === 500 ? 'The backend could not complete the request.' : caught.message);
  }
}

const server = http.createServer(route);
server.listen(PORT, () => console.log(`Byte Bistro backend running at http://localhost:${PORT}`));
