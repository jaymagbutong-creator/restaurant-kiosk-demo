# Byte Bistro – API Dictionary

**Version:** Project source inspected 2026-12-16  
**Base URLs (host machine):**
- Backend: `http://localhost:3000`
- Inventory Service: `http://localhost:3001`
- Kong API Gateway: `http://localhost:8000`

All JSON endpoints return a JSON object with a `success` field. Successful read/update responses generally use HTTP 200; new records generally use HTTP 201. Error responses use `success: false` and an `error` object containing a code and message.

> This dictionary describes routes found in the current source code. It is not a promise that every route is enabled through the class/demo gateway. The gateway has its own allowlist.

## 1. Backend API – port 3000

| Method | Endpoint | Purpose | Request / response notes |
|---|---|---|---|
| GET | `/api/health` | Backend health | Returns service status, environment and timestamp. |
| GET | `/api/health/database` | Database dependency status | Reports the separate `DATABASE_URL` SQL dependency as unconfigured. The active order, payment, and idempotency store is file-backed JSON at `backend/data/orders.json`; it is not an SQL database. |
| GET | `/api/health/erpnext` | ERPNext configuration status | Reports configured/unconfigured; does not expose credentials. |
| GET | `/api/health/payment` | Payment-provider configuration status | Reports provider configured/unconfigured and payment mode. |
| GET | `/api/menu` | Menu and availability | Calls Inventory Service for current stock/menu availability; has a static-menu fallback if inventory is unavailable. |
| GET | `/api/inventory` | Inventory proxy | Forwards to Inventory Service and returns stock data. |
| GET | `/api/inventory/lookup?item_code=...` | Restricted item diagnostic | Proxies an allowlisted item lookup to Inventory Service. |
| POST | `/api/inventory/receive/validate` | Validate an incoming stock receipt | JSON body includes `item_code`, positive `quantity`, optional `basic_rate`, and optional `warehouse`; proxies to Inventory Service. |
| GET | `/api/orders` | List orders | Optional `status` query filters order or payment status. |
| GET | `/api/orders?view=pos` | POS order listing | Current backend returns the order list; the POS view parameter is accepted but does not change the backend response. |
| GET | `/api/kitchen/orders` | Kitchen queue | Returns paid orders not yet received, completed, or cancelled. |
| GET | `/api/orders/events` | Order event stream | Server-Sent Events (SSE); sends a CONNECTED event and streams store events. |
| GET | `/api/orders/by-number/:orderNumber` | Find an order by number | Returns one order or 404. |
| GET | `/api/orders/:orderId` | Find an order by internal ID | Returns one order or 404. |
| GET | `/api/customer-display/orders/:orderId` | Customer-display order status | Returns limited order number, order status, payment status, and update time. |
| POST | `/api/payments` | Create a payment-intent record | Requires an idempotency key in the header or body, items, and matching total. Creates PAYMENT_PENDING; does not charge a provider. |
| GET | `/api/payments/:paymentId/status` | Read payment status | Returns the stored payment record or 404. |
| POST | `/api/payments/:paymentId/cancel` | Cancel a pending payment record | Refuses cancellation of paid/refunded payments. |
| POST | `/api/payments/webhook` | Payment-provider webhook handler | Requires configured webhook secret and matching `X-Webhook-Signature`; non-cash settlement to ERPNext is not implemented. |
| POST | `/api/orders` | Create an order | JSON body includes `items` with item IDs and quantities; optional `source` is KIOSK or CASHIER. Uses authoritative inventory checks. Returns HTTP 201. |
| POST | `/api/orders/cash-intent` | Create a cash-intent order | Requires idempotency key, items, and matching total. Creates an unpaid/pending order; does not record cash received. |
| PATCH | `/api/orders/:orderId/status` | Update general order status | JSON body includes `status` and optional `changed_by`; only valid state transitions are accepted. CONFIRMED requires PAID status. |
| PATCH | `/api/kitchen/orders/:orderId/status` | Update kitchen status | JSON body includes `status` (PREPARING or READY). Requires paid order and valid transition. RECEIVED is rejected here. |
| POST | `/api/orders/:orderId/cancel` | Cancel an eligible unpaid order | Paid orders or orders with an ERPNext Sales Invoice cannot be cancelled through this route. |
| POST | `/api/orders/:orderId/payment/cash` | Record cash payment | JSON body includes `cashReceived`; optional idempotency key. Validates amount, creates/reuses ERPNext POS Sales Invoice, records PAID and change. |
| POST | `/api/orders/:orderId/payment/confirm` | Non-cash payment confirmation | CARD, QR PH and ONLINE BANKING are recognized, but confirmation is disabled until a real provider/webhook and ERPNext settlement integration are configured. |
| POST | `/api/payments/:paymentId/refund` | Refund request | Currently returns a not-ready response; ERPNext Credit Note/payment reversal is not integrated. |
| POST | `/api/orders/:orderId/receive` | Staff receives a READY order | Requires `X-Staff-Token`; records RECEIVED and COMPLETED. |

### Order and payment rules

- Order states: `NEW`, `CONFIRMED`, `PREPARING`, `READY`, `RECEIVED`, `COMPLETED`, `CANCELLED`.
- Payment states include `UNPAID`, `PAYMENT_PENDING`, `PAID`, `PAYMENT_FAILED`, `PAYMENT_CANCELLED`, `PAYMENT_EXPIRED`, and `REFUNDED`.
- The backend checks stock through Inventory Service when creating an order.
- Cash payment is processed in the application's TEST mode and is integrated with ERPNext POS Sales Invoice creation.
- Card, QR PH and online banking are not live integrations in this deployment.
- The staff receive endpoint requires the `X-Staff-Token` header. Do not put its value in this document or source-control submission.

## 2. Inventory Service API – port 3001

| Method | Endpoint | Purpose | Request / response notes |
|---|---|---|---|
| GET | `/health` | Inventory health | Returns service status and ERPNext configuration state. |
| GET | `/api/menu` | Menu with ERPNext stock | Merges static menu details with ERPNext Item/Bin stock. |
| GET | `/api/inventory` | Full inventory list | Reads ERPNext Item and Bin records; response source is `ERPNEXT`. |
| GET | `/api/inventory/lookup?item_code=...` | Diagnostic item lookup | Only five explicitly allowlisted item codes are accepted. |
| POST | `/api/inventory/receive/validate` | Validate a stock receipt | JSON body: `item_code`, positive numeric `quantity`, optional positive `basic_rate`, optional `warehouse`. Validates ERPNext item and warehouse. Does not itself submit a stock receipt. |
| GET | `/api/inventory/stock/:itemId` | Authoritative stock check | Returns item ID, current stock, availability, status, and verified flag. |

### Inventory data source

The Inventory Service reads ERPNext `Item` and `Bin` resources through the ERPNext REST API. Current stock is calculated by summing `actual_qty` for the item's Bin records. Inventory movement capability is currently reported as unavailable; the receive-validation route validates data but does not itself post a Stock Entry.

## 3. Kong API Gateway – port 8000

Kong runs in database-less mode using `kong/kong.yml`.

| Kong service | Upstream | Route |
|---|---|---|
| inventory-service | `http://host.docker.internal:3001` | `/api/inventory` |
| byte-bistro-backend | `http://host.docker.internal:3000` | `/api` |
| byte-bistro-backend-photos | `http://host.docker.internal:3000` | `/backend` (GET/OPTIONS) |

The inventory route is a prefix route for `/api/inventory` and supports GET, POST and OPTIONS with `strip_path: false`; nested inventory paths are forwarded to port 3001. The backend route handles the general `/api` prefix. Kong's Admin API is bound to loopback port 8001 in the Compose configuration.

## 4. Frontend sharing gateway – port 4174

This is a separate custom Node.js gateway, not Kong. It serves the built frontend, applies HTTP Basic Authentication, and forwards only permitted API paths to Kong. Its allowlist is narrower than the complete backend source route list. The gateway's credentials and password hash are intentionally omitted from project documentation.

## 5. ERPNext API integration – port 8080

ERPNext is an external application service from the perspective of Byte Bistro's Node services. The Inventory Service reads Item and Bin resources. The backend's POS integration creates/reuses and verifies submitted POS Sales Invoices for cash payments. ERPNext runs with MariaDB and Redis support containers.

The ERPNext REST API paths used by the integration include:
- `GET /api/resource/Item`
- `GET /api/resource/Bin`
- `GET /api/resource/Warehouse/:name`
- POS Sales Invoice resource and Frappe document submit operations (implemented in `backend/src/erpnextPos.js`).

## 6. Common response and error behavior

A successful response generally resembles:

```json
{
  "success": true
}
```

An error response resembles:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "A human-readable explanation."
  }
}
```

Common HTTP status codes:
- `200`: successful read or update.
- `201`: resource created.
- `400`: invalid or missing request data.
- `403`: missing/invalid staff token.
- `404`: route, order, payment, item, or warehouse not found.
- `409`: invalid state transition, stock conflict, or payment conflict.
- `502` / `503` / `504`: upstream integration unavailable, unconfigured, or timed out.

## 7. Security and submission notes

- Do not submit `.env` files, API keys, API secrets, staff tokens, Basic Authentication passwords, or password hashes.
- Use placeholder values in sample requests; never paste real credentials into the API Dictionary.
- The frontend sharing gateway's login is HTTP Basic Authentication. This is separate from staff-token authorization on the staff receive endpoint.
- Confirm any additional routes exposed by the sharing gateway before claiming they are accessible to classmates.

## 8. Class/demo gateway allowlist and route caveats

The port 4174 sharing gateway is separate from Kong and forwards only an allowlist to Kong. Its inspected allowlist is:

- GET: `/api/menu`, `/api/health`, `/api/health/erpnext`, `/api/inventory`, `/api/inventory/movements`, `/api/inventory/lookup`, `/api/orders`, `/api/orders/events`, `/api/kitchen/orders`, `/api/orders/by-number/:orderNumber`, `/api/orders/:orderId`, `/api/customer-display/orders/:orderId`, `/api/payments/:paymentId/status`.
- POST: `/api/orders`, `/api/orders/cash-intent`, `/api/payments`, `/api/orders/:orderId/payment/cash`, `/api/orders/:orderId/receive`.
- PATCH: `/api/orders/:orderId/status`, `/api/kitchen/orders/:orderId/status`.

The sharing gateway does not expose every backend source route. In particular, inventory receive validation, single-item stock lookup, payment cancel/webhook/refund, order cancellation, and non-cash payment confirmation are not in its allowlist. Direct localhost/Kong access is separate from access through port 4174.

**Allowlist caveat:** `GET /api/inventory/movements` is permitted by the sharing gateway, but no matching route was found in either `backend/src/server.js` or `inventory-service/src/server.js`; expect a 404 rather than an inventory movement list.

**Source defect — do not use:** the backend contains an order-level payment-status route condition that interprets the literal path segment `payment` as the order ID. It is not a functioning order-specific lookup. The supported payment-status endpoint is `GET /api/payments/:paymentId/status`.

The inventory service also implements `GET /api/inventory/stock/:itemId`. It is routed by Kong's `/api/inventory` prefix to port 3001, but is not included in the port 4174 sharing-gateway allowlist.