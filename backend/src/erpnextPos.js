const COMPANY = 'The Byte Bistro - by Magbutong';
const POS_PROFILE = 'Byte Bistro POS';
const PRICE_LIST = 'Standard Selling';
const CURRENCY = 'PHP';
const CUSTOMER = 'Walk-In Customer';
const MODE_OF_PAYMENT = 'Cash';

function config() {
  const base = (process.env.ERPNEXT_API_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.ERPNEXT_API_KEY || '').trim();
  const secret = (process.env.ERPNEXT_API_SECRET || '').trim();
  if (!base || !key || !secret) {
    throw Object.assign(new Error('ERPNext API is not configured.'), { code: 'ERPNEXT_NOT_CONFIGURED', httpStatus: 503 });
  }
  return { base, authorization: `token ${key}:${secret}` };
}

async function request(path, options = {}) {
  const { base, authorization } = config();
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      ...options,
      headers: { Authorization: authorization, Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    });
  } catch {
    throw Object.assign(new Error('ERPNext could not be reached.'), { code: 'ERPNEXT_UNREACHABLE', httpStatus: 502 });
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const serverMessage = body.message || body.exception || body._server_messages;
    throw Object.assign(new Error(`ERPNext returned HTTP ${response.status}: ${typeof serverMessage === 'string' ? serverMessage.slice(0, 500) : 'request rejected'}`), {
      code: 'ERPNEXT_REQUEST_FAILED',
      httpStatus: response.status >= 500 ? 502 : 409,
    });
  }
  return body;
}

function query(doctype, filters, fields) {
  return `/api/resource/${encodeURIComponent(doctype)}?filters=${encodeURIComponent(JSON.stringify(filters))}&fields=${encodeURIComponent(JSON.stringify(fields))}&limit_page_length=100`;
}

function matchesOrder(doc, order, externalReference) {
  if (!doc || doc.po_no !== externalReference || doc.customer !== CUSTOMER ||
      doc.pos_profile !== POS_PROFILE || Number(doc.is_pos) !== 1 ||
      Number(doc.update_stock) !== 1 ||
      Math.round(Number(doc.grand_total || 0) * 100) !== Math.round(Number(order.total) * 100)) return false;

  const expected = order.items.map((item) => ({
    item_code: item.item_id,
    qty: Number(item.quantity),
    rate: Number(item.unit_price),
  })).sort((a, b) => a.item_code.localeCompare(b.item_code));
  const actual = (doc.items || []).map((item) => ({
    item_code: item.item_code,
    qty: Number(item.qty),
    rate: Number(item.rate),
  })).sort((a, b) => a.item_code.localeCompare(b.item_code));
  if (expected.length !== actual.length || expected.some((item, i) =>
    item.item_code !== actual[i].item_code || item.qty !== actual[i].qty ||
    Math.round(item.rate * 100) !== Math.round(actual[i].rate * 100))) return false;

  const payments = doc.payments || [];
  const paidAmount = payments
    .filter((payment) => payment.mode_of_payment === MODE_OF_PAYMENT)
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  return payments.length > 0 && payments.every((payment) => payment.mode_of_payment === MODE_OF_PAYMENT) &&
    Math.round(paidAmount * 100) === Math.round(Number(order.total) * 100);
}

async function createOrReusePosInvoice(order, options = {}) {
  if (!order || !order.id || !Array.isArray(order.items) || !order.items.length) {
    throw Object.assign(new Error('A valid local order is required.'), { code: 'INVALID_ORDER', httpStatus: 400 });
  }
  if (String(order.payment?.method || '').toUpperCase() !== 'CASH') {
    throw Object.assign(new Error('Only verified cash payments can be posted through this POS profile.'), { code: 'UNSUPPORTED_PAYMENT_METHOD', httpStatus: 409 });
  }

  const externalReference = `BYTE-BISTRO-${order.order_number || order.id}`;
  const existing = await request(query('Sales Invoice', [['po_no', '=', externalReference]], ['name', 'docstatus', 'grand_total']));
  if (existing.data?.length) {
    const invoice = await request(`/api/resource/Sales%20Invoice/${encodeURIComponent(existing.data[0].name)}`);
    const doc = invoice.data || {};
    if (Number(doc.docstatus) === 2) {
      throw Object.assign(new Error('The linked ERPNext Sales Invoice is cancelled; manual review is required.'), { code: 'ERPNEXT_INVOICE_CANCELLED', httpStatus: 409 });
    }
    if (!matchesOrder(doc, order, externalReference)) {
      throw Object.assign(new Error('The existing ERPNext Sales Invoice does not match this local order, items, payment, or stock-update settings; manual review is required.'), { code: 'ERPNEXT_INVOICE_MISMATCH', httpStatus: 409 });
    }
    if (Number(doc.docstatus) === 0) {
      await request('/api/method/frappe.client.submit', { method: 'POST', body: JSON.stringify({ doc }) });
    }
    const verified = await request(`/api/resource/Sales%20Invoice/${encodeURIComponent(doc.name)}`);
    if (Number(verified.data?.docstatus) !== 1 || !matchesOrder(verified.data, order, externalReference)) {
      throw Object.assign(new Error('ERPNext Sales Invoice could not be verified as submitted with the exact order, cash payment, and stock-update details.'), { code: 'ERPNEXT_SUBMIT_UNVERIFIED', httpStatus: 502 });
    }
    return { name: verified.data.name, docstatus: 1, grand_total: Number(verified.data.grand_total || 0), po_no: externalReference, reused: true };
  }

  const profileResponse = await request(`/api/resource/POS%20Profile/${encodeURIComponent(POS_PROFILE)}`);
  const profile = profileResponse.data || {};
  if (Number(profile.disabled) === 1 || Number(profile.update_stock) !== 1 ||
      profile.company !== COMPANY || profile.currency !== CURRENCY ||
      profile.selling_price_list !== PRICE_LIST || profile.warehouse !== 'Stores - TBB-BM' ||
      !profile.income_account || !profile.expense_account || !profile.cost_center) {
    throw Object.assign(new Error('The Byte Bistro POS profile is missing the correct company, PHP price list, Stores warehouse, or required accounting defaults.'), { code: 'POS_PROFILE_INVALID', httpStatus: 409 });
  }
  if (!(profile.payments || []).some((payment) => payment.mode_of_payment === MODE_OF_PAYMENT)) {
    throw Object.assign(new Error('Cash is not enabled on the ERPNext POS profile.'), { code: 'POS_CASH_NOT_CONFIGURED', httpStatus: 409 });
  }

  const codes = [...new Set(order.items.map((item) => item.item_id))];
  const priceResponse = await request(query('Item Price', [
    ['item_code', 'in', codes],
    ['price_list', '=', PRICE_LIST],
    ['selling', '=', 1],
    ['currency', '=', CURRENCY],
  ], ['item_code', 'price_list_rate', 'currency']));
  const priceMap = new Map((priceResponse.data || []).map((item) => [item.item_code, Number(item.price_list_rate)]));
  const invoiceItems = order.items.map((item) => {
    const rate = priceMap.get(item.item_id);
    if (!Number.isFinite(rate)) {
      throw Object.assign(new Error(`ERPNext has no PHP selling price for item ${item.item_id}.`), { code: 'ERP_PRICE_MISSING', httpStatus: 409 });
    }
    if (Math.round(rate * 100) !== Math.round(Number(item.unit_price) * 100)) {
      throw Object.assign(new Error(`The local and ERPNext prices differ for ${item.item_id}; refresh the menu before taking payment.`), { code: 'ERP_PRICE_MISMATCH', httpStatus: 409 });
    }
    return { item_code: item.item_id, qty: Number(item.quantity), rate, warehouse: profile.warehouse };
  });
  const expectedTotal = invoiceItems.reduce((sum, item) => sum + item.qty * item.rate, 0);
  if (Math.round(expectedTotal * 100) !== Math.round(Number(order.total) * 100)) {
    throw Object.assign(new Error('The order total does not match ERPNext selling prices.'), { code: 'ERP_TOTAL_MISMATCH', httpStatus: 409 });
  }
  if (options.dryRun === true) {
    return {
      valid: true,
      company: COMPANY,
      customer: CUSTOMER,
      pos_profile: POS_PROFILE,
      warehouse: profile.warehouse,
      price_list: PRICE_LIST,
      payment_mode: MODE_OF_PAYMENT,
      update_stock: true,
      items: invoiceItems,
      expected_total: expectedTotal,
    };
  }

  const draftResponse = await request('/api/resource/Sales%20Invoice', {
    method: 'POST',
    body: JSON.stringify({
      doctype: 'Sales Invoice',
      company: COMPANY,
      customer: CUSTOMER,
      is_pos: 1,
      pos_profile: POS_PROFILE,
      update_stock: 1,
      set_warehouse: profile.warehouse,
      currency: CURRENCY,
      selling_price_list: PRICE_LIST,
      po_no: externalReference,
      remarks: `Byte Bistro order ${order.order_number || order.id}`,
      ignore_pricing_rule: 1,
      items: invoiceItems,
      payments: [{ mode_of_payment: MODE_OF_PAYMENT, amount: expectedTotal }],
    }),
  });
  const draft = draftResponse.data;
  if (!draft?.name) {
    throw Object.assign(new Error('ERPNext did not return a Sales Invoice identifier.'), { code: 'ERPNEXT_DRAFT_INVALID', httpStatus: 502 });
  }

  await request('/api/method/frappe.client.submit', { method: 'POST', body: JSON.stringify({ doc: draft }) });
  const finalResponse = await request(`/api/resource/Sales%20Invoice/${encodeURIComponent(draft.name)}`);
  const finalDoc = finalResponse.data || {};
  if (Number(finalDoc.docstatus) !== 1 || !matchesOrder(finalDoc, order, externalReference)) {
    throw Object.assign(new Error(`ERPNext Sales Invoice ${draft.name} was not verified as submitted with the exact items, cash payment, and stock-update details.`), { code: 'ERPNEXT_SUBMIT_UNVERIFIED', httpStatus: 502 });
  }
  return { name: finalDoc.name, docstatus: 1, grand_total: Number(finalDoc.grand_total), po_no: externalReference, reused: false };
}

module.exports = { createOrReusePosInvoice };
