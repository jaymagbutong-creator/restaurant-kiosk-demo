const crypto = require('node:crypto');

const INVENTORY_SERVICE_URL = (process.env.INVENTORY_SERVICE_URL || 'http://localhost:3001').replace(/\/+$/, '');
const MENU_TIMEOUT_MS = 5000;
const INVENTORY_TIMEOUT_MS = 10000;

function integrationError(httpStatus, code, message) {
  return Object.assign(new Error(message), { httpStatus, code });
}

async function fetchWithTimeout(url, options = {}, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = body.error?.code || 'INVENTORY_SERVICE_ERROR';
      const message = body.error?.message || `Inventory service returned HTTP ${response.status}`;
      throw integrationError(response.status, code, message);
    }
    return body;
  } catch (caught) {
    if (caught.httpStatus) throw caught;
    if (caught.name === 'AbortError') throw integrationError(504, 'INVENTORY_TIMEOUT', `Inventory service did not respond within ${timeoutMs}ms.`);
    throw integrationError(502, 'INVENTORY_UNREACHABLE', 'Inventory service could not be reached.');
  } finally {
    clearTimeout(timeout);
  }
}

async function getMenuStock() {
  const url = `${INVENTORY_SERVICE_URL}/api/menu`;
  return fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, MENU_TIMEOUT_MS);
}

async function getInventory() {
  const url = `${INVENTORY_SERVICE_URL}/api/inventory`;
  return fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, INVENTORY_TIMEOUT_MS);
}

async function getStockMap() {
  try {
    const data = await getInventory();
    const items = data.items || [];
    return new Map(items.map((entry) => [entry.id, entry]));
  } catch (caught) {
    // Inventory service unreachable or error: fail closed by returning empty map
    // This will cause normalizeItems to throw STOCK_UNVERIFIED for all items
    return new Map();
  }
}

async function lookupItem(itemCode) {
  const url = `${INVENTORY_SERVICE_URL}/api/inventory/lookup?item_code=${encodeURIComponent(itemCode)}`;
  return fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, INVENTORY_TIMEOUT_MS);
}

async function validateReceive(payload) {
  const url = `${INVENTORY_SERVICE_URL}/api/inventory/receive/validate`;
  return fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload)
  }, INVENTORY_TIMEOUT_MS);
}

async function getSingleStock(itemId) {
  const url = `${INVENTORY_SERVICE_URL}/api/inventory/stock/${encodeURIComponent(itemId)}`;
  return fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, INVENTORY_TIMEOUT_MS);
}

module.exports = {
  getMenuStock,
  getInventory,
  getStockMap,
  lookupItem,
  validateReceive,
  getSingleStock,
  INVENTORY_SERVICE_URL
};