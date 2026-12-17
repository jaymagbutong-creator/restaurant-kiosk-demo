const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const envFile = path.join(__dirname, '..', '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = Number(process.env.PORT || 3001);
const NODE_ENV = process.env.NODE_ENV || 'development';
const erpNextTimeoutMs = 10000;
const menuErpNextTimeoutMs = 2000; // shorter timeout for menu endpoint
const inventoryErpNextTimeoutMs = 3000; // shorter timeout for inventory endpoint

const DIAGNOSTIC_ITEM_CODES = new Set([
  'firewall-fried-chicken',
  'motherboard-meatloaf',
  'debugging-steak',
  'hard-drive-hummus',
  'full-stack'
]);

// Static menu items (copied from backend/src/menu.js for /api/menu merge)
const menuItems = [
  { id: 'byte-sized-burger', name: 'Byte-Sized Burger', category: 'Mains', price: 300 },
  { id: 'overclocked-burger', name: 'The Overclocked Burger', category: 'Mains', price: 295 },
  { id: 'cpu-club-sandwich', name: 'CPU Club Sandwich', category: 'Mains', price: 290 },
  { id: 'firewall-fried-chicken', name: 'Firewall Fried Chicken', category: 'Mains', price: 285 },
  { id: 'motherboard-meatloaf', name: 'Motherboard Meatloaf', category: 'Mains', price: 280 },
  { id: 'debugging-steak', name: 'Debugging Steak', category: 'Mains', price: 275 },
  { id: 'pizza-not-found', name: '404 Pizza Not Found', category: 'Pizza', price: 270 },
  { id: 'pixel-pepperoni', name: 'Pixel Pepperoni', category: 'Pizza', price: 265 },
  { id: 'ctrl-alt-delicious', name: 'Ctrl+Alt+Delicious', category: 'Pizza', price: 260 },
  { id: 'binary-bbq', name: 'Binary BBQ', category: 'Pizza', price: 255 },
  { id: 'ram-wings', name: 'Ram Wings', category: 'Starters / Sides', price: 250 },
  { id: 'processor-poppers', name: 'Processor Poppers', category: 'Starters / Sides', price: 245 },
  { id: 'compile-fries', name: 'Compile Fries', category: 'Starters / Sides', price: 240 },
  { id: 'syntax-error-salad', name: 'Syntax Error Salad', category: 'Starters / Sides', price: 235 },
  { id: 'hard-drive-hummus', name: 'Hard Drive Hummus & Chips', category: 'Starters / Sides', price: 230 },
  { id: 'server-down-soup', name: 'Server Down Soup', category: 'Soups / Bowls', price: 225 },
  { id: 'terminal-tom-yum', name: 'Terminal Tom Yum', category: 'Soups / Bowls', price: 220 },
  { id: 'algorithm-ramen', name: 'Algorithm Ramen', category: 'Soups / Bowls', price: 215 },
  { id: 'the-java', name: 'The Java', category: 'Drinks', price: 210 },
  { id: 'ctrl-c-ctrl-v-cocktail', name: 'Ctrl+C, Ctrl+V Cocktail', category: 'Drinks', price: 205 },
  { id: 'blue-screen-blue-lagoon', name: 'Blue Screen Blue Lagoon', category: 'Drinks', price: 200 },
  { id: 'wifi-password-ipa', name: 'Wi-Fi Password IPA', category: 'Drinks', price: 195 },
  { id: 'cache-cooler', name: 'Cache Cooler', category: 'Drinks', price: 190 },
  { id: 'cookies', name: 'Cookie(s)', category: 'Desserts', price: 185 },
  { id: 'bug-fix-brownie', name: 'Bug Fix Brownie', category: 'Desserts', price: 180 },
  { id: 'segfault-sundae', name: 'Segfault Sundae', category: 'Desserts', price: 175 },
  { id: 'recursive-cake', name: 'Recursive Cake', category: 'Desserts', price: 170 },
  { id: 'full-stack', name: 'The Full Stack', category: 'Combo', price: 165 }
].map(item => ({ ...item, available: true, image: null }));

function erpNextConfiguration() {
  const baseUrl = (process.env.ERPNEXT_API_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.ERPNEXT_API_KEY || '').trim();
  const apiSecret = (process.env.ERPNEXT_API_SECRET || '').trim();
  return { baseUrl, apiKey, apiSecret, complete: Boolean(baseUrl && apiKey && apiSecret) };
}

function integrationError(httpStatus, code, message) {
  return Object.assign(new Error(message), { httpStatus, code });
}

async function requestErpNextDoc(resource, name, fields) {
  const configuration = erpNextConfiguration();
  if (!configuration.complete) {
    throw integrationError(503, 'ERPNEXT_UNCONFIGURED', 'ERPNext is unavailable: ERPNEXT_API_URL, ERPNEXT_API_KEY, and ERPNEXT_API_SECRET must be configured.');
  }
  const url = new URL(`${configuration.baseUrl}/api/resource/${resource}/${encodeURIComponent(name)}`);
  if (fields) url.searchParams.set('fields', JSON.stringify(fields));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), erpNextTimeoutMs);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `token ${configuration.apiKey}:${configuration.apiSecret}` },
      signal: controller.signal,
    });
    if (response.status === 404) return { found: false };
    if (response.status === 401 || response.status === 403) {
      throw integrationError(502, 'ERP_LOOKUP_DENIED', 'ERPNext denied read access for this lookup.');
    }
    if (!response.ok) {
      throw integrationError(502, 'ERP_LOOKUP_UNAVAILABLE', `ERPNext lookup failed with HTTP ${response.status}.`);
    }
    const body = await response.json().catch(() => ({}));
    return { found: true, data: body.data || {} };
  } catch (caught) {
    if (caught.httpStatus) throw caught;
    if (caught.name === 'AbortError') throw integrationError(504, 'ERP_LOOKUP_UNAVAILABLE', 'ERPNext did not respond before the connection timed out.');
    throw integrationError(502, 'ERP_LOOKUP_UNAVAILABLE', 'ERPNext could not be reached from the inventory service.');
  } finally {
    clearTimeout(timeout);
  }
}

async function requestErpNext(resource, query = {}) {
  const configuration = erpNextConfiguration();
  if (!configuration.complete) {
    throw integrationError(503, 'ERPNEXT_UNCONFIGURED', 'ERPNext is unavailable: ERPNEXT_API_URL, ERPNEXT_API_KEY, and ERPNEXT_API_SECRET must be configured.');
  }

  const url = new URL(`${configuration.baseUrl}/api/resource/${resource}`);
  Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), erpNextTimeoutMs);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `token ${configuration.apiKey}:${configuration.apiSecret}` },
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw integrationError(502, 'ERPNEXT_REQUEST_FAILED', `ERPNext returned HTTP ${response.status} for ${resource}.`);
    }
    return body.data || [];
  } catch (caught) {
    if (caught.httpStatus) throw caught;
    if (caught.name === 'AbortError') throw integrationError(504, 'ERPNEXT_TIMEOUT', 'ERPNext did not respond before the connection timed out.');
    throw integrationError(502, 'ERPNEXT_UNREACHABLE', 'ERPNext could not be reached from the inventory service.');
  } finally {
    clearTimeout(timeout);
  }
}

function inventoryStatus(currentStock, minimumStock) {
  if (currentStock <= 0) return 'OUT OF STOCK';
  if (currentStock <= minimumStock) return 'LOW STOCK';
  return 'IN STOCK';
}

async function getErpNextInventory(timeoutMs = erpNextTimeoutMs) {
  const configuration = erpNextConfiguration();
  if (!configuration.complete) {
    throw integrationError(503, 'ERPNEXT_UNCONFIGURED', 'ERPNext is unavailable: ERPNEXT_API_URL, ERPNEXT_API_KEY, and ERPNEXT_API_SECRET must be configured.');
  }

  const baseUrl = configuration.baseUrl;
  const authHeader = `token ${configuration.apiKey}:${configuration.apiSecret}`;
  const headers = { Accept: 'application/json', Authorization: authHeader };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  async function fetchWithTimeout(path) {
    const url = new URL(`${baseUrl}/api/resource/${path}`);
    const response = await fetch(url, { headers, signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw integrationError(502, 'ERPNEXT_REQUEST_FAILED', `ERPNext returned HTTP ${response.status} for ${path}.`);
    }
    return body.data || [];
  }

  try {
    const [items, bins] = await Promise.all([
      fetchWithTimeout('Item?fields=' + encodeURIComponent(JSON.stringify(['item_code', 'item_name', 'item_group', 'stock_uom', 'safety_stock'])) + '&limit_page_length=1000'),
      fetchWithTimeout('Bin?fields=' + encodeURIComponent(JSON.stringify(['item_code', 'actual_qty', 'warehouse'])) + '&limit_page_length=5000'),
    ]);
    const stockByItem = new Map();
    bins.forEach((bin) => {
      const current = stockByItem.get(bin.item_code) || { currentStock: 0, warehouses: [] };
      current.currentStock += Number(bin.actual_qty || 0);
      if (bin.warehouse) current.warehouses.push(bin.warehouse);
      stockByItem.set(bin.item_code, current);
    });
    return items.map((item) => {
      const stock = stockByItem.get(item.item_code) || { currentStock: 0, warehouses: [] };
      const currentStock = stock.currentStock;
      const minimumStock = Number(item.safety_stock || 0);
      return {
        id: item.item_code,
        item_code: item.item_code,
        item_name: item.item_name || item.item_code,
        category: item.item_group || 'Uncategorized',
        current_stock: currentStock,
        unit: item.stock_uom || 'Unit',
        minimum_stock: minimumStock,
        status: inventoryStatus(currentStock, minimumStock),
        warehouses: stock.warehouses,
        recent_movements: [],
      };
    });
  } catch (caught) {
    if (caught.httpStatus) throw caught;
    if (caught.name === 'AbortError') throw integrationError(504, 'ERPNEXT_TIMEOUT', 'ERPNext did not respond before the connection timed out.');
    throw integrationError(502, 'ERPNEXT_UNREACHABLE', 'ERPNext could not be reached from the inventory service.');
  } finally {
    clearTimeout(timeout);
  }
}

function responseJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}
function error(response, status, code, message) { responseJson(response, status, { success: false, error: { code, message } }); }
function ok(response, body) { responseJson(response, 200, { success: true, ...body }); }
function cors(response, request) {
  const origin = request.headers.origin;
  const allowedOrigins = new Set((process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173').split(',').map(v => v.trim()).filter(Boolean));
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

const nameKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

async function route(request, response) {
  cors(response, request);
  if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const parts = url.pathname.split('/').filter(Boolean);

  try {
    // Health endpoint
    if (request.method === 'GET' && url.pathname === '/health') {
      return ok(response, { status: 'ok', service: 'inventory', timestamp: new Date().toISOString(), environment: NODE_ENV, erpnext: erpNextConfiguration().complete ? 'configured' : 'unconfigured' });
    }

    // GET /api/menu - merge static menu with ERPNext stock
    if (request.method === 'GET' && url.pathname === '/api/menu') {
      const categories = [...new Set(menuItems.map((item) => item.category))];
      let stockByCode = new Map();
      let stockByName = new Map();
      try {
        const inventory = await getErpNextInventory(menuErpNextTimeoutMs);
        stockByCode = new Map(inventory.map((entry) => [entry.item_code, entry]));
        stockByName = new Map(inventory.map((entry) => [nameKey(entry.item_name), entry]));
      } catch { /* ERPNext unavailable: keep the menu loadable with static availability */ }
      const items = menuItems.map((item) => {
        const entry = stockByCode.get(item.id) || stockByName.get(nameKey(item.name));
        if (!entry) return item;
        const stock = Number(entry.current_stock || 0);
        return { ...item, current_stock: stock, status: entry.status, available: stock > 0 };
      });
      return ok(response, { categories, items });
    }

    // GET /api/inventory - full inventory from ERPNext
    if (request.method === 'GET' && url.pathname === '/api/inventory') {
      return ok(response, { source: 'ERPNEXT', capabilities: { movements: false }, items: await getErpNextInventory(inventoryErpNextTimeoutMs) });
    }

    // GET /api/inventory/lookup - diagnostic for allowlisted items
    if (request.method === 'GET' && url.pathname === '/api/inventory/lookup') {
      const itemCode = url.searchParams.get('item_code');
      if (!itemCode) return error(response, 400, 'ITEM_CODE_REQUIRED', 'An exact allowlisted item_code query parameter is required.');
      if (!DIAGNOSTIC_ITEM_CODES.has(itemCode)) return error(response, 404, 'ITEM_NOT_ALLOWED', 'This diagnostic lookup is restricted to five allowlisted item codes.');
      try {
        const item = await requestErpNextDoc('Item', itemCode, ['item_code', 'item_name', 'item_group', 'stock_uom', 'disabled']);
        if (!item.found) return ok(response, { exists: false, outcome: 'NOT FOUND', item_code: itemCode, verified: false });
        const bins = await requestErpNext('Bin', { filters: JSON.stringify([['Bin', 'item_code', '=', itemCode]]), fields: JSON.stringify(['warehouse', 'actual_qty']), limit_page_length: '100' });
        const rows = (Array.isArray(bins) ? bins : []).map((bin) => ({ warehouse: bin.warehouse || 'Unknown', actual_qty: Number(bin.actual_qty || 0) }));
        const total = rows.reduce((sum, row) => sum + row.actual_qty, 0);
        const data = item.data || {};
        return ok(response, {
          exists: true,
          outcome: total > 0 ? 'IN STOCK' : 'ZERO STOCK',
          verified: true,
          item_code: data.item_code || itemCode,
          item: {
            item_code: data.item_code || itemCode,
            item_name: data.item_name || null,
            item_group: data.item_group || null,
            stock_uom: data.stock_uom || null,
            disabled: typeof data.disabled === 'number' || typeof data.disabled === 'boolean' ? data.disabled : 'UNVERIFIED',
          },
          stock: { total, bins: rows, note: rows.length ? undefined : 'No Bin rows returned for this item code.' },
          warehouses: [...new Set(rows.map((row) => row.warehouse))],
        });
      } catch (caught) {
        if (caught && caught.code === 'ERP_LOOKUP_DENIED') return error(response, 502, 'ERP_LOOKUP_DENIED', 'ERPNext denied read access for this lookup.');
        const status = caught && caught.httpStatus ? caught.httpStatus : 502;
        const code = caught && caught.code ? caught.code : 'ERP_LOOKUP_UNAVAILABLE';
        return error(response, status, code, 'ERPNext lookup is unavailable; stock is not verified.');
      }
    }

    // POST /api/inventory/receive/validate - validate item for receiving
    if (request.method === 'POST' && url.pathname === '/api/inventory/receive/validate') {
      const body = await readBody(request);
      const itemCode = body.item_code || body.itemCode;
      if (!itemCode) return error(response, 400, 'ITEM_CODE_REQUIRED', 'An exact item_code is required.');
      let item;
      try {
        item = await requestErpNextDoc('Item', itemCode, ['item_code', 'item_name', 'stock_uom', 'disabled', 'item_defaults', 'uoms']);
      } catch (caught) {
        const status = caught && caught.httpStatus ? caught.httpStatus : 502;
        const code = caught && caught.code ? caught.code : 'ERP_LOOKUP_UNAVAILABLE';
        return error(response, status, code, 'ERPNext lookup is unavailable.');
      }
      if (!item.found) return error(response, 404, 'ITEM_NOT_FOUND', 'Item not found in ERPNext.');
      const itemData = item.data || {};
      const menuIds = new Set(menuItems.map((m) => m.id));
      if (!menuIds.has(String(itemCode))) return error(response, 400, 'ITEM_NOT_ALLOWED', 'This item is not allowed for inventory receive.');
      const quantity = body.quantity;
      if (!Number.isFinite(quantity) || typeof quantity !== 'number' || quantity <= 0) {
        return error(response, 400, 'INVALID_QUANTITY', 'Quantity must be a positive number.');
      }
      let basicRate;
      if (body.basic_rate !== undefined && body.basic_rate !== null) {
        if (typeof body.basic_rate !== 'number' || !Number.isFinite(body.basic_rate) || body.basic_rate <= 0) {
          return error(response, 400, 'INVALID_BASIC_RATE', 'basic_rate must be a positive number.');
        }
        basicRate = body.basic_rate;
      }
      let warehouse = body.warehouse;
      if (!warehouse) {
        const defaults = Array.isArray(itemData.item_defaults) ? itemData.item_defaults : [];
        warehouse = defaults.length ? defaults[0].default_warehouse : null;
      }
      if (!warehouse) return error(response, 400, 'INVALID_WAREHOUSE', 'A valid warehouse is required.');
      try {
        const wh = await requestErpNextDoc('Warehouse', warehouse, ['name']);
        if (!wh.found) return error(response, 400, 'INVALID_WAREHOUSE', 'Warehouse not found in ERPNext.');
      } catch (caught) {
        const status = caught && caught.httpStatus ? caught.httpStatus : 502;
        const code = caught && caught.code ? caught.code : 'ERP_LOOKUP_UNAVAILABLE';
        return error(response, status, code, 'ERPNext lookup is unavailable.');
      }
      const stockUom = itemData.stock_uom || 'Nos';
      const uoms = Array.isArray(itemData.uoms) ? itemData.uoms : [];
      const uomEntry = uoms.length ? uoms[0] : null;
      const uom = uomEntry ? (uomEntry.uom || stockUom) : stockUom;
      const conversionFactor = uomEntry ? Number(uomEntry.conversion_factor || 1) : 1;
      const validated = {
        success: true,
        validated: true,
        item_code: itemData.item_code || itemCode,
        item_name: itemData.item_name || null,
        quantity,
        uom,
        stock_uom: stockUom,
        conversion_factor: conversionFactor,
        warehouse,
      };
      if (basicRate !== undefined) validated.basic_rate = basicRate;
      return ok(response, validated);
    }

    // GET /api/inventory/stock/:itemId - single item authoritative stock check
    if (request.method === 'GET' && parts[0] === 'api' && parts[1] === 'inventory' && parts[2] === 'stock' && parts[3]) {
      const itemId = parts[3];
      try {
        const inventory = await getErpNextInventory();
        const entry = inventory.find(e => e.id === itemId || e.item_code === itemId);
        if (!entry) {
          return error(response, 404, 'ITEM_NOT_FOUND', 'Item not found in ERPNext inventory.');
        }
        return ok(response, {
          item_id: entry.id,
          current_stock: entry.current_stock,
          available: entry.current_stock > 0,
          status: entry.status,
          verified: true
        });
      } catch (caught) {
        if (caught && caught.code === 'ERP_LOOKUP_DENIED') return error(response, 502, 'ERP_LOOKUP_DENIED', 'ERPNext denied read access.');
        const status = caught && caught.httpStatus ? caught.httpStatus : 502;
        const code = caught && caught.code ? caught.code : 'ERP_LOOKUP_UNAVAILABLE';
        return error(response, status, code, 'ERPNext lookup is unavailable; stock is not verified.');
      }
    }

    return error(response, 404, 'NOT_FOUND', 'Endpoint not found.');
  } catch (caught) {
    const status = caught.httpStatus || (caught.message === 'Request too large' ? 413 : caught.code ? 400 : 500);
    return error(response, status, caught.code || 'INTERNAL_ERROR', status === 500 ? 'The inventory service could not complete the request.' : caught.message);
  }
}

const server = http.createServer(route);
server.listen(PORT, () => console.log(`Byte Bistro Inventory Service running at http://localhost:${PORT}`));