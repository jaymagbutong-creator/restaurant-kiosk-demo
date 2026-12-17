# Byte Bistro — 8-Stage ERPNext Implementation Tracker

Last verified: 2026-12-16 (Asia/Manila)

## Overall status

**3 of 8 stages fully complete.** Partial implementation is not counted as complete.

| # | Stage | Status | Verification / remaining work |
|---|---|---|---|
| 1 | Secure ERPNext database | ✅ Complete | Database-volume archive and SHA-256 checksum verified. Source volume was mounted read-only. |
| 2 | Restore ERPNext infrastructure | ✅ Complete | Existing MariaDB, Redis, backend, frontend, scheduler and workers recovered. Existing site preserved. WebSocket has a historical high restart count and remains a caveat. |
| 3 | Verify ERPNext connection | ✅ Complete | Inventory Service and Kong returned live ERPNext data. Company, warehouses, items and stock were inspected read-only. |
| 4 | Configure restaurant inventory | 🟡 In progress | 29 ERPNext items and 5 warehouses exist; 28 current menu products have PHP selling prices. No BOMs or verified ingredient quantities exist. Menu/item classification and UOMs still need reconciliation. |
| 5 | Implement purchasing | ⬜ Not complete | Standard Buying price list exists, but there are no Suppliers, Purchase Orders, Purchase Receipts or Purchase Invoices. Actual vendors, ingredients, buying rates and purchasing data are missing. |
| 6 | Implement restaurant sales and payments | 🟡 Partial | Byte Bistro POS profile created in ERPNext. Cash-only POS Sales Invoice integration added, including stock update, duplicate protection, price checks and invoice verification. Non-cash confirmation/refunds fail closed until provider settlement and ERPNext accounting are integrated. No real sale has been posted for testing. |
| 7 | Implement inventory consumption | ⬜ Not complete | No BOMs or Work Orders exist. Must use ERPNext BOM/Work Order/Stock Entry workflow after verified recipes and preparation process are established. |
| 8 | Complete end-to-end integration and demonstration | 🟡 Partial | Backend, Inventory Service, Kong and all five frontend pages respond locally and through the laptop LAN address. A separate client computer has not been tested. Wi-Fi is currently classified as Public; no inbound firewall rules for app ports were found, so no firewall exposure was added. Full ERPNext purchase-to-production-to-sale demonstration remains outstanding. |

## Stage 6 implementation details

- ERPNext POS Profile: `Byte Bistro POS`
- Company: `The Byte Bistro - by Magbutong`
- Currency: PHP
- Customer: `Walk-In Customer`
- Warehouse: `Stores - TBB-BM`
- Selling Price List: `Standard Selling`
- Payment mode: Cash
- Stock update: enabled
- Accounting defaults: existing Sales, Cost of Goods Sold, Write Off accounts and Main Cost Center
- Backend uses ERPNext Item Price as the price authority and refuses mismatched prices.
- Cash sale flow creates/submits a standard ERPNext POS Sales Invoice and verifies document status, items, cash payment, total and stock-update flag.
- Matching invoice references are reused idempotently; mismatched existing invoices fail closed.
- Local cancellation of a paid/ERPNext-linked order is blocked until a standard ERPNext Credit Note/return workflow is available.
- Cash tender greater than the order total is supported for change calculation; ERPNext records the amount due, not the tendered excess.
- Card, QR PH and Online Banking are unavailable until a real provider and verified settlement-to-ERPNext workflow are configured.
- Refunds are disabled until Credit Note/payment reversal is implemented.
- No real Sales Invoice, Purchase Receipt, Purchase Order, BOM or Work Order was created during this verification cycle.

## Automated verification

- Backend POS integration tests: **6 passed, 0 failed** (dry-run, create/submit/verify, idempotent reuse, mismatched invoice rejection, price mismatch, non-cash rejection).
- Backend JavaScript syntax checks: passed.
- Frontend production build: passed.
- `git diff --check`: passed.
- Live ERPNext POS dry run: passed for Algorithm Ramen, quantity 1, PHP 215; no ERPNext write occurred.
- Live app checks: backend health OK, menu 28 items, Inventory Service 29 ERPNext items.
- Kiosk, POS, KDS, customer display, inventory page, menu API and inventory API returned HTTP 200 over localhost and the laptop's LAN IP.
- Existing ERPNext Sales Invoice, Purchase Order, Purchase Receipt, BOM and Work Order counts remained zero.

## Safety and data-integrity rules

- Do not invent suppliers, ingredients, recipes, recipe quantities, buying rates, taxes or actual transactions.
- Do not manually deduct stock in the Node application.
- ERPNext remains the source of truth for stock, purchases, sales, payments and production.
- Use standard ERPNext Purchase Receipt, POS Sales Invoice, BOM, Work Order and Stock Entry documents.
- Do not expose app ports on a Public network. Only configure LAN access on a trusted Private network after confirming the network is trusted.
- Never mark a stage complete until its required workflow has been implemented and verified.
