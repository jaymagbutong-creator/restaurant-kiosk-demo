const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ERPNEXT_API_URL = 'http://erpnext.test';
process.env.ERPNEXT_API_KEY = 'test-key';
process.env.ERPNEXT_API_SECRET = 'test-secret';

const { createOrReusePosInvoice } = require('../src/erpnextPos');

const order = {
  id: 'ORD-TEST',
  order_number: '1001',
  total: 215,
  payment: { method: 'CASH' },
  items: [{ item_id: 'algorithm-ramen', quantity: 1, unit_price: 215 }],
};
const profile = {
  name: 'Byte Bistro POS',
  company: 'The Byte Bistro - by Magbutong',
  currency: 'PHP',
  selling_price_list: 'Standard Selling',
  income_account: '4101 - Sales - TBB-BM',
  expense_account: '5002 - Cost of Goods Sold - TBB-BM',
  cost_center: 'Main - TBB-BM',
  disabled: 0,
  update_stock: 1,
  warehouse: 'Stores - TBB-BM',
  payments: [{ mode_of_payment: 'Cash', default: 1 }],
};
const price = { item_code: 'algorithm-ramen', price_list_rate: 215, currency: 'PHP' };

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => ({ data }) };
}

function setupFetch(handler) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    return handler(calls.at(-1), calls);
  };
  return { calls, restore: () => { global.fetch = original; } };
}

test('dry run validates ERPNext prices and stock-updating POS configuration without writing', async () => {
  const mock = setupFetch(({ url }) => {
    if (url.includes('/api/resource/Sales%20Invoice?')) return response([]);
    if (url.endsWith('/api/resource/POS%20Profile/Byte%20Bistro%20POS')) return response(profile);
    if (url.includes('/api/resource/Item%20Price?')) return response([price]);
    throw new Error('Unexpected request: ' + url);
  });
  try {
    const result = await createOrReusePosInvoice(order, { dryRun: true });
    assert.equal(result.valid, true);
    assert.equal(result.expected_total, 215);
    assert.equal(result.update_stock, true);
    assert.equal(result.warehouse, 'Stores - TBB-BM');
    assert.equal(mock.calls.length, 3);
    assert.equal(mock.calls.some((call) => call.method !== 'GET'), false);
  } finally { mock.restore(); }
});

test('cash sale creates, submits, and verifies one ERPNext POS Sales Invoice', async () => {
  let createdInvoice;
  const mock = setupFetch(({ url, method, body }) => {
    if (url.includes('/api/resource/Sales%20Invoice?')) return response([]);
    if (url.endsWith('/api/resource/POS%20Profile/Byte%20Bistro%20POS')) return response(profile);
    if (url.includes('/api/resource/Item%20Price?')) return response([price]);
    if (url.endsWith('/api/resource/Sales%20Invoice') && method === 'POST') {
      assert.equal(body.is_pos, 1);
      assert.equal(body.update_stock, 1);
      assert.equal(body.items[0].item_code, 'algorithm-ramen');
      assert.equal(body.payments[0].mode_of_payment, 'Cash');
      createdInvoice = {
        ...body,
        name: 'SINV-TEST-1001',
        docstatus: 0,
        grand_total: 215,
        items: body.items.map((item) => ({ ...item, item_code: item.item_code, qty: item.qty, rate: item.rate })),
      };
      return response(createdInvoice);
    }
    if (url.endsWith('/api/method/frappe.client.submit')) {
      assert.equal(body.doc.name, 'SINV-TEST-1001');
      return response({ name: 'SINV-TEST-1001' });
    }
    if (url.endsWith('/api/resource/Sales%20Invoice/SINV-TEST-1001')) {
      return response({ ...createdInvoice, docstatus: 1 });
    }
    throw new Error('Unexpected request: ' + method + ' ' + url);
  });
  try {
    const result = await createOrReusePosInvoice(order);
    assert.equal(result.name, 'SINV-TEST-1001');
    assert.equal(result.docstatus, 1);
    assert.equal(result.grand_total, 215);
    assert.equal(mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/api/resource/Sales%20Invoice')).length, 1);
  } finally { mock.restore(); }
});

test('matching existing ERPNext invoice is reused without a second sale', async () => {
  const invoice = {
    name: 'SINV-EXISTING-1001',
    docstatus: 1,
    po_no: 'BYTE-BISTRO-1001',
    customer: 'Walk-In Customer',
    pos_profile: 'Byte Bistro POS',
    is_pos: 1,
    update_stock: 1,
    grand_total: 215,
    items: [{ item_code: 'algorithm-ramen', qty: 1, rate: 215 }],
    payments: [{ mode_of_payment: 'Cash', amount: 215 }],
  };
  const mock = setupFetch(({ url }) => {
    if (url.includes('/api/resource/Sales%20Invoice?')) return response([{ name: invoice.name }]);
    if (url.endsWith('/api/resource/Sales%20Invoice/SINV-EXISTING-1001')) return response(invoice);
    throw new Error('Unexpected request: ' + url);
  });
  try {
    const result = await createOrReusePosInvoice(order);
    assert.equal(result.name, invoice.name);
    assert.equal(result.reused, true);
    assert.equal(mock.calls.length, 3);
    assert.equal(mock.calls.some((call) => call.method !== 'GET'), false);
  } finally { mock.restore(); }
});

test('an existing invoice with different line items is not reused', async () => {
  const invoice = {
    name: 'SINV-WRONG-1001',
    docstatus: 1,
    po_no: 'BYTE-BISTRO-1001',
    customer: 'Walk-In Customer',
    pos_profile: 'Byte Bistro POS',
    is_pos: 1,
    update_stock: 1,
    grand_total: 215,
    items: [{ item_code: 'byte-sized-burger', qty: 1, rate: 215 }],
    payments: [{ mode_of_payment: 'Cash', amount: 215 }],
  };
  const mock = setupFetch(({ url }) => {
    if (url.includes('/api/resource/Sales%20Invoice?')) return response([{ name: invoice.name }]);
    if (url.endsWith('/api/resource/Sales%20Invoice/SINV-WRONG-1001')) return response(invoice);
    throw new Error('Unexpected request: ' + url);
  });
  try {
    await assert.rejects(createOrReusePosInvoice(order), { code: 'ERPNEXT_INVOICE_MISMATCH' });
    assert.equal(mock.calls.length, 2);
    assert.equal(mock.calls.some((call) => call.method !== 'GET'), false);
  } finally { mock.restore(); }
});

test('price mismatch fails closed before creating an ERPNext invoice', async () => {
  const mock = setupFetch(({ url }) => {
    if (url.includes('/api/resource/Sales%20Invoice?')) return response([]);
    if (url.endsWith('/api/resource/POS%20Profile/Byte%20Bistro%20POS')) return response(profile);
    if (url.includes('/api/resource/Item%20Price?')) return response([{ ...price, price_list_rate: 216 }]);
    throw new Error('Unexpected request: ' + url);
  });
  try {
    await assert.rejects(createOrReusePosInvoice(order), { code: 'ERP_PRICE_MISMATCH' });
    assert.equal(mock.calls.some((call) => call.method === 'POST'), false);
  } finally { mock.restore(); }
});

test('non-cash payment is rejected before any ERPNext request', async () => {
  const mock = setupFetch(() => { throw new Error('No request expected'); });
  try {
    await assert.rejects(
      createOrReusePosInvoice({ ...order, payment: { method: 'CARD' } }),
      { code: 'UNSUPPORTED_PAYMENT_METHOD' },
    );
    assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});
