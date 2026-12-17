# ERPNext Data Mapping Notes
## Byte Bistro Ordering and Fulfillment System

**Prepared:** 16 December 2026  
**Scope:** Read-only review of the current Backend, Inventory Service, and ERPNext integration code.  
**Change notice:** Documentation only. No website, source code, ERPNext document, stock balance, order, payment, or inventory record was changed.

## 1. Integration overview

The application uses ERPNext as its item/inventory source and as the accounting record for demonstrated cash POS sales.

- Inventory Service (Node.js, port 3001) reads ERPNext Item and Bin records.
- Backend (Node.js, port 3000) calls Inventory Service for stock/menu validation.
- Backend also calls ERPNext directly when validating and posting a cash POS sale.
- Kong CE routes /api/inventory to Inventory Service and the other /api routes to Backend.
- Local order and payment workflow records are persisted separately in backend/data/orders.json.

This mapping describes the current implementation, not a claim that every ERPNext module is integrated.

## 2. Menu item to ERPNext Item mapping

### Application menu source

The current static application menu is defined in backend/src/menu.js. Each item contains:

| Application field | Meaning |
|---|---|
| id | Application item identifier |
| name | Display name |
| category | Application menu category |
| price | Application menu price in PHP |
| available | Static default availability |
| image | Currently null in the menu definition |

### ERPNext Item fields read

Inventory Service requests these ERPNext Item fields:

| ERPNext DocType | ERPNext field | Application mapping / use |
|---|---|---|
| Item | item_code | Becomes application id and item_code |
| Item | item_name | Becomes application item_name and name-match fallback |
| Item | item_group | Becomes application category |
| Item | stock_uom | Becomes application unit |
| Item | safety_stock | Becomes application minimum_stock |

The primary match is exact application menu id to ERPNext item_code. The menu integration also contains a normalized item-name fallback when the exact code is not found.

The menu response combines static menu identity/category/price with ERPNext-derived stock. When an ERPNext match exists, current_stock and stock status are attached, and availability is true only when current stock is greater than zero. If ERPNext inventory lookup fails during menu assembly, the code keeps the static menu loadable; this fallback must not be interpreted as authoritative stock verification. Order intake separately requires a live stock map and fails closed when stock cannot be verified.

## 3. Stock balance mapping

Inventory Service reads ERPNext Bin records using:

| ERPNext DocType | Field | Use |
|---|---|---|
| Bin | item_code | Groups stock by item |
| Bin | actual_qty | Quantity summed across returned Bin rows |
| Bin | warehouse | Warehouse list associated with the item |

The service sums actual_qty across the returned Bin records for each item_code. It does not return a per-warehouse stock balance in the main inventory summary; it returns the aggregate current_stock and a list of warehouses.

Application stock status is calculated as:

- OUT OF STOCK when current_stock is less than or equal to zero.
- LOW STOCK when current_stock is greater than zero and less than or equal to safety_stock.
- IN STOCK when current_stock is greater than safety_stock.

Application inventory fields returned include id, item_code, item_name, category, current_stock, unit, minimum_stock, status, warehouses, and recent_movements. The current implementation sets recent_movements to an empty array and declares movements capability false.

## 4. Order intake and local order mapping

The Backend validates requested items against its menu and the live Inventory Service stock map. It does not trust browser-submitted item prices or stock values.

Each normalized local order line contains:

| Local order field | Source / meaning |
|---|---|
| item_id | Application menu id; used as ERPNext item_code |
| name | Application menu display name |
| category | Application menu category |
| quantity | Validated requested quantity |
| unit_price | Server-side application menu price |
| subtotal | unit_price multiplied by quantity |

The local order record includes:

| Local order field | Meaning |
|---|---|
| id | Internal ORD identifier |
| order_number | Human-readable order number |
| queue_number | Customer queue number |
| source | KIOSK or CASHIER |
| items | Validated order lines |
| subtotal, discount, tax, total | Local order totals; current creation logic sets discount and tax to zero |
| payment | Local payment method, status, and transaction details |
| order_type | Order type when supplied |
| status | Order fulfillment state |
| created_at, updated_at | Timestamps |
| status_history | Local order status history |

The order is stored in the local JSON order store at backend/data/orders.json. It is not written to an ERPNext Sales Order in the inspected implementation.

## 5. Cash POS sale to ERPNext Sales Invoice mapping

The Backend's ERPNext POS integration creates or reuses a Sales Invoice for a verified cash payment. Before creating a new invoice, it checks for an existing invoice by the external reference to avoid duplicate posting and verifies that an existing invoice matches the local order.

### Sales Invoice header mapping

| ERPNext Sales Invoice field | Value / source |
|---|---|
| company | The Byte Bistro - by Magbutong |
| customer | Walk-In Customer |
| is_pos | 1 |
| pos_profile | Byte Bistro POS |
| update_stock | 1 |
| set_warehouse | Warehouse configured on the POS Profile |
| currency | PHP |
| selling_price_list | Standard Selling |
| po_no | BYTE-BISTRO- followed by local order number or id |
| remarks | Byte Bistro order reference |
| ignore_pricing_rule | 1 |

The integration checks that the POS Profile is enabled and has the expected company, PHP currency, Standard Selling price list, stock update setting, Stores warehouse, required accounting defaults, and Cash payment mode.

### Sales Invoice item child rows

| ERPNext Sales Invoice Item field | Source |
|---|---|
| item_code | Local order item_id |
| qty | Local order quantity |
| rate | ERPNext Item Price price_list_rate |
| warehouse | POS Profile warehouse |

Before posting, the integration reads ERPNext Item Price records filtered by item_code, Standard Selling, selling=1, and currency PHP. It compares the ERPNext selling price with the local order unit_price and rejects a mismatch. It also checks that the calculated line total equals the local order total.

### Sales Invoice payment child row

| ERPNext Sales Invoice Payment field | Value |
|---|---|
| mode_of_payment | Cash |
| amount | Verified order total |

The code submits the Sales Invoice through Frappe and then fetches it again to verify docstatus=1, matching order reference, customer, POS profile, items, totals, cash payment, and stock update setting.

**Important distinction:** This is a POS Sales Invoice with a Cash payment row. The inspected integration does not create a separate ERPNext Payment Entry for these cash sales.

## 6. Local payment mapping

The local application maintains payment records in its JSON store. Relevant fields include payment id, order_id, amount, method, status, transaction_id, mode, idempotency_key, created_at, and updated_at.

For the demonstrated cash POS path:
- The Backend checks that the cash received is at least the authoritative order total.
- It creates/reuses and verifies the ERPNext Sales Invoice before marking the local order paid.
- The local order payment is updated with method CASH, status PAID, an internal transaction identifier, cash_received, and change.
- The order stores the ERPNext invoice name and submitted status, plus a flag recording that stock was updated through the invoice.

The local CASH transaction identifier is an application identifier; it is not an ERPNext Payment Entry name.

Non-cash payment settlement is not fully integrated with ERPNext. The code explicitly rejects marking provider payments paid until non-cash settlement posting is implemented. External payment provider integration is not configured in the demonstrated environment.

## 7. ERPNext stock update relationship

The POS Sales Invoice is created with is_pos=1 and update_stock=1, and each invoice item specifies the POS Profile warehouse. After successful invoice submission and verification, the local order records erpnext_stock_updated=true.

The actual stock movement is therefore associated with the submitted ERPNext POS Sales Invoice. Inventory Service reads resulting stock balances from ERPNext Bin records.

The separate inventory receive validation endpoint only validates an item, quantity, unit, and warehouse. It does not create an ERPNext Purchase Receipt or Stock Entry. Do not describe that endpoint as posting received stock.

## 8. ERPNext DocTypes identified in the current code

| DocType | Current use |
|---|---|
| Item | Item identity, name, group, UOM, safety stock, disabled status |
| Bin | Current stock quantity and warehouse |
| Warehouse | Validates the receiving warehouse |
| Item Price | Validates PHP Standard Selling prices |
| POS Profile | Validates POS company, currency, price list, warehouse, accounting defaults, and payment mode |
| Sales Invoice | Records submitted cash POS sale and stock update |

MariaDB and Redis are part of the ERPNext deployment infrastructure. The application integration uses ERPNext REST/Frappe APIs rather than directly querying MariaDB.

## 9. HRMS mapping status

ERPNext HRMS is named in the project component assignment, but the inspected Backend and Inventory Service integration code does not establish a mapping to HRMS DocTypes or employee workflows.

No HRMS-specific DocType, employee record, attendance, shift, payroll, leave, or employee-permission integration is documented here. HRMS functionality must be demonstrated and documented separately before it can be marked integrated.

## 10. Data ownership summary

| Data | Current system of record |
|---|---|
| Static kiosk menu names, categories, and application menu prices | Backend application menu definition |
| Item identity and stock UOM | ERPNext Item |
| Safety stock | ERPNext Item |
| Current stock quantity | ERPNext Bin |
| ERPNext selling price used for cash POS validation | ERPNext Item Price |
| POS defaults and target warehouse | ERPNext POS Profile |
| Local order, queue number, order status history | Backend JSON order store |
| Local payment state, cash received, change, transaction identifier | Backend JSON order store |
| Submitted cash POS sale and stock update | ERPNext Sales Invoice |

## 11. Verification boundaries and cautions

- This document was prepared by reading the current source files; no live ERPNext records were queried or changed for this mapping exercise.
- ERPNext API credentials are read from environment variables. No credential values are included here.
- The mapping does not establish that every menu item has a matching ERPNext Item or Item Price; the integration checks these conditions at runtime.
- The mapping does not establish a separate SQL order database. Local orders are persisted as JSON.
- The mapping does not establish a live external payment provider or non-cash ERPNext settlement.
- HRMS-specific integration remains unverified.
