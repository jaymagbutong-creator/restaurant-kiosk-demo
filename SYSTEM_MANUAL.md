# Byte Bistro – System Manual

**Audience:** Customers, cashiers, kitchen staff, inventory/admin staff, and project demonstrators  
**System:** Byte Bistro restaurant ordering and operations system  
**Version:** Prepared from the current project interface and source files, 16 December 2026

## 1. System overview

Byte Bistro connects the customer ordering kiosk, cashier Point of Sale (POS), Kitchen Display System (KDS), customer queue display, inventory view, and sales reports to a shared backend.

### Main screens

| Screen | URL path | Main user / purpose |
|---|---|---|
| Customer Kiosk | `/` or `/index.html` | Customer selects menu items and submits an order. |
| Cashier POS | `/pos.html` | Cashier views orders, records cash payment, and prints/views receipts. |
| Kitchen Display | `/kds.html` | Kitchen staff move paid orders through preparation and ready stages. |
| Customer Display | `/display.html` | Read-only queue display showing Payment, Preparing, and Ready lanes. |
| Inventory | `/inventory.html` | Staff view ERPNext stock and related order activity. |
| Sales Reports | `/reports.html` | Cashier/administrator reviews paid sales and transaction history. |

The shared classroom/demo gateway is normally accessed at `http://<host-computer-IP>:4174`. Replace the placeholder with the host computer's actual LAN IP address. The gateway may request HTTP Basic Authentication. Do not put passwords in this manual.

## 2. Starting and opening the system

1. Start Docker Desktop and make sure the required containers are running.
2. Open PowerShell on the host computer.
3. Change directory to the project folder:
   ```powershell
   cd "$env:USERPROFILE\Documents\2 project"
   ```
4. Start the local development services using:
   ```powershell
   .\start-all.ps1
   ```
5. The script starts/checks the Inventory Service (3001), Backend (3000), Kong (8000), and Vite frontend (5173).
6. ERPNext and the separate sharing gateway on port 4174 are separate processes/services and may need to be started independently. Follow `DEPLOYMENT_INSTRUCTIONS.md`.
7. Open the appropriate screen URL in a browser. For a classmate's device, use the host computer's LAN IP and port 4174, not localhost.

If a page says the backend is unavailable, check the service health endpoints and deployment instructions before processing another order.

## 3. Customer kiosk – placing an order

1. Open the kiosk page.
2. Select **Tap to Order** (or the start button shown).
3. Choose the order type if prompted.
4. Browse the menu categories.
5. Select **Add** on each required menu item.
6. Review the order/cart panel. Use the quantity controls to adjust quantities or remove an item if needed.
7. Check the displayed total.
8. Continue to the order review/payment step and follow the on-screen instructions.
9. When the order is submitted successfully, keep the order/queue number for reference.

**Important:** The backend checks current stock and authoritative menu prices when creating an order. An item may be rejected if stock cannot be verified or the requested quantity is unavailable. Do not repeatedly submit if the page is still processing; first check whether an order was already created.

## 4. Cashier POS – payment and receipt

1. Open `/pos.html`.
2. Wait for the connection indicator to show that the backend is connected.
3. Locate the order in the order board. Select the order to view its items, total, payment status, and details.
4. Confirm the order details with the customer.
5. For a cash transaction, open the cash-payment controls for that order.
6. Enter the amount of cash received. It must be equal to or greater than the amount due.
7. Review the calculated change.
8. Confirm the cash payment once only.
9. Wait for the success result. The backend records the cash transaction and integrates the sale with ERPNext POS Sales Invoice.
10. View or print the receipt using the receipt controls shown on the POS screen.
11. Confirm the order is marked paid before the kitchen begins preparation.

**Payment limitations:** The current deployment records cash payments in TEST mode. Card, QR PH, and online banking are not live payment-provider integrations. Do not tell customers that these non-cash methods have been charged or settled by this system.

**Duplicate-payment warning:** If the payment request appears to be processing or the browser shows an error, check the order's payment status before retrying. Never attempt to pay an already-paid order again.

## 5. Kitchen Display System – preparing an order

1. Open `/kds.html` on the kitchen workstation/display.
2. Wait for the connection status to confirm that the backend is available.
3. Review the order cards in the NEW, PREPARING, and READY lanes.
4. Select a NEW paid order and use its action button to move it to PREPARING.
5. Prepare the listed items.
6. When the order is complete, use the action button to move it to READY.
7. Keep the order in READY until it is handed to the customer/staff.
8. Use the authorized receive workflow to mark the order received/completed. This action requires the staff token configured on the server.

The system prevents unpaid orders from moving into preparation/ready. The normal kitchen status progression is NEW/CONFIRMED → PREPARING → READY → RECEIVED/COMPLETED. Do not share the staff token or write it into project documentation.

## 6. Customer Display – queue monitoring

1. Open `/display.html` on the customer-facing screen.
2. Leave the page open during service.
3. The display refreshes from the backend approximately every five seconds.
4. The three lanes mean:
   - **Payment:** order is not yet marked PAID.
   - **Preparing:** order is paid and is being prepared (including the confirmed/initial paid stage).
   - **Ready:** order is paid and marked READY.
5. Orders marked RECEIVED, COMPLETED, or CANCELLED are removed from the queue display.

The Customer Display is read-only. It shows queue/order numbers only and does not expose item details, totals, or customer information.

## 7. Inventory screen

1. Open `/inventory.html`.
2. Check the ERPNext connection indicator.
3. Review the inventory summary and item table.
4. Use the search/filter controls to locate an item.
5. Select an item to inspect its displayed stock details.
6. Review the order activity section when investigating stock/order history.

The inventory service reads stock quantities from ERPNext Item and Bin records. The current API reports inventory movement capability as unavailable. The receive form exposed by the service validates item, quantity, rate, and warehouse information; validation alone does not submit a Stock Entry or increase stock. Actual stock receipts must be recorded through the authorized ERPNext workflow. Confirm the resulting ERPNext stock balance before relying on it.

## 8. Sales Reports

1. Open `/reports.html` (or use the Sales Reports link from POS).
2. Wait for the backend connection/update message.
3. Review:
   - Total paid sales
   - Paid transactions
   - Cash sales
   - Average order value
4. Review the Transaction History table for order number, date/time, item count, payment method/status, order status, and total.
5. Select **Refresh Report** to retrieve the latest records.

The report totals include orders marked PAID only. The report reads backend order records; it does not create orders or change payment status.

## 9. Common statuses

### Order statuses

| Status | Meaning |
|---|---|
| NEW | Order has been created and is awaiting the next required step. |
| CONFIRMED | Order has been confirmed after payment is recorded. |
| PREPARING | Kitchen is preparing the order. |
| READY | Order is ready for handoff. |
| RECEIVED | Order has been received by the customer/staff workflow. |
| COMPLETED | Order workflow is complete. |
| CANCELLED | Order was cancelled while eligible for cancellation. |

### Payment statuses

| Status | Meaning |
|---|---|
| UNPAID | No completed payment has been recorded. |
| PAYMENT_PENDING | Payment intent is awaiting settlement/confirmation. |
| PAID | Payment is recorded as paid. |
| PAYMENT_FAILED | Payment attempt failed. |
| PAYMENT_CANCELLED | Pending payment was cancelled. |
| PAYMENT_EXPIRED | Payment attempt expired. |
| REFUNDED | Payment is recorded as refunded; full ERPNext refund workflow is not implemented in this deployment. |

## 10. Troubleshooting

| Problem | What to do |
|---|---|
| Page cannot be reached | Check the host computer is on, the correct IP/port is used, and the sharing gateway is running. |
| Login prompt appears | Use the credentials provided by the project administrator. Do not place them in this manual or source code. |
| Backend disconnected | Check Backend port 3000 and Kong port 8000; follow `DEPLOYMENT_INSTRUCTIONS.md`. |
| Inventory unavailable | Check Inventory Service port 3001 and ERPNext availability. Do not assume stock is zero or available until verified. |
| Item unavailable / stock cannot be verified | Check the ERPNext stock record and retry only after confirming the cause. |
| Payment appears unsuccessful | Check the order/payment status first. Do not retry a payment that may already be recorded. |
| Order missing from KDS | Confirm the order is paid and refresh/reconcile the KDS board. |
| Customer Display is stale | Check its connection status and confirm the backend is reachable; it refreshes approximately every five seconds. |
| Report fails to load | Check backend connectivity, then use Refresh Report. |

## 11. Security and operating rules

- Keep `.env` files, ERPNext API keys/secrets, staff tokens, Basic Authentication passwords, and password hashes private.
- Do not commit credentials or real customer information to the submission folder.
- Use only authorized staff access for staff receive operations.
- Do not retry payment actions blindly or modify already-paid/completed orders during demonstrations.
- Use test orders only when the project supervisor authorizes them.
- The customer display is intended for public viewing; POS, KDS, inventory, and reports should be accessed only by authorized project/class users.

## 12. Known implementation limitations

- The backend's order store is a local JSON file; the separate `DATABASE_URL` database dependency is not configured.
- Cash payment is implemented in TEST mode and integrated with ERPNext POS Sales Invoice creation.
- A live external payment provider and non-cash settlement integration are not configured.
- Refund and paid-order reversal workflows are not implemented.
- Inventory stock is read from ERPNext; the Inventory Service receive-validation endpoint validates input but does not itself post stock movements.
- Part 2 proof of operation on a separate computer remains pending and must not be marked complete until evidence is collected.

For service ports, startup behavior, and deployment checks, see `DEPLOYMENT_INSTRUCTIONS.md`. For API routes and request details, see `API_DICTIONARY.md`.
