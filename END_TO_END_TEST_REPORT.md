# End-to-End Test Report
## Byte Bistro Ordering and Fulfillment System
**Basis:** Geek Restaurant Business User Requirements v2.0 (September 2026), Section 12 — Mandatory End-to-End Acceptance Test, and Section 14 — Group Deliverables.

**Test record date:** 16 December 2026  
**Environment:** Windows 11 host; LAN address used for shared access: [LAN IP]  
**Scope:** Existing verified demonstration evidence only. This report does not claim tests that were not performed.

## 1. Test environment and components

| Component | Address / implementation | Observed result |
|---|---|---|
| Customer-facing applications | Sharing gateway, port 4174 | Browser access verified |
| Kong CE API Gateway | Port 8000, Docker | Container healthy; routes configured |
| Backend service | Port 3000 | Health endpoint returned HTTP 200 |
| Inventory service | Port 3001 | Health endpoint returned HTTP 200 |
| ERPNext | Port 8080, Docker deployment | API health reported configured |
| Order persistence | backend/data/orders.json | Local JSON order store loaded by backend |
| ERPNext data services | MariaDB and Redis containers | Containers observed running |

Note: The local JSON order store is not a separate SQL database service. External payment gateway integration was not configured; the demonstrated payment flow used the application's cash/test mode.

## 2. Acceptance test results

| ID | Required acceptance step | Result | Evidence / notes |
|---|---|---|---|
| E2E-01 | ERPNext + HRMS and Kong CE start successfully | PARTIAL | Kong and ERPNext containers were observed running; Kong was healthy. HRMS-specific functionality was not separately verified. |
| E2E-02 | Kiosk retrieves configured menu through Kong | PASS | Menu/API access was tested; Kong logs recorded successful GET requests. |
| E2E-03 | Customer submits an order and receives a unique order number | PASS | Test orders were created and assigned public queue/order numbers. |
| E2E-04 | Order Status Display shows the order under PAYMENT | PASS | Order A1004 was created unpaid and the user confirmed it appeared in the Payment lane. |
| E2E-05 | Cashier retrieves the same order and records successful payment | PASS | Cash payment workflow was demonstrated on completed test orders #1001–#1003. A1004 was intentionally left unpaid for display testing. |
| E2E-06 | Kitchen View receives the paid order | PASS | Paid orders appeared in the kitchen workflow. |
| E2E-07 | Kitchen marks PREPARING and READY | PASS | Kitchen status transitions were demonstrated. |
| E2E-08 | Display automatically moves the same order through PREPARING and READY | PASS | Customer Display refreshes automatically and its lanes were verified during testing. |
| E2E-09 | Authorized staff completes/releases the order | PASS | Staff-token-protected receive/completion workflow was tested. |
| E2E-10 | Completed order disappears from active display and kitchen queue | PASS | Completed orders were excluded from active views. |
| E2E-11 | ERPNext contains the agreed sales/payment record or documented mapping | PASS WITH LIMITATION | ERPNext Sales Invoices were created and submitted for paid test orders. Cash settlement was handled in application test mode; no external payment provider was connected. |
| E2E-12 | Normal demonstration traffic uses Kong, not direct service bypass | PASS WITH LIMITATION | Kong routes and successful proxy requests were verified. Direct service health checks were used for diagnostics only. |

## 3. Recorded transaction evidence

The following completed test transactions were observed during the demonstration:

| Order | Payment | Fulfillment | ERPNext record |
|---|---|---|---|
| #1001 | Cash, PAID | COMPLETED | ACC-SINV-2026-00002, SUBMITTED |
| #1002 | Cash, PAID | COMPLETED | ACC-SINV-2026-00001, SUBMITTED |
| #1003 | Cash, PAID | COMPLETED | ACC-SINV-2026-00003, SUBMITTED |

The separate Customer Display test order #1004 (A1004) was intentionally kept NEW and UNPAID. It was used to verify the Payment lane and must not be treated as a completed transaction.

## 4. Service and gateway checks

| Check | Observed result |
|---|---|
| Backend health | HTTP 200, status OK |
| Inventory health | HTTP 200, status OK |
| ERPNext health | HTTP 200, status configured |
| Kong container | Healthy |
| Kong menu/order/kitchen/inventory requests | Successful HTTP 200 requests observed in logs |
| Separate database URL health | Unconfigured; orders use local JSON persistence |
| External payment provider health | Unconfigured; cash/test mode used |

## 5. Tests not established by the available evidence

The following requirements remain unverified or incomplete. They must not be represented as passed:

- Separate-computer demonstration and proof. Phone access over the LAN was tested, but this does not satisfy the separate-computer requirement. **Status: PENDING.**
- HRMS-specific setup and functions beyond the ERPNext deployment.
- Negative tests such as invalid order numbers, duplicate rapid submissions, unauthorized access attempts, and simulated network failures, unless separately evidenced.
- Cashier-assisted order creation and cashier identity/audit details.
- A full independent rebuild on a clean second computer.
- External payment settlement, which is outside the current configured test implementation.

## 6. Overall assessment

The core happy-path ordering workflow has been demonstrated across the kiosk, cashier POS, kitchen workflow, customer display, Kong gateway, backend/inventory services, and ERPNext sales invoice integration.

This is a documented demonstration result, not a claim that every requirement in the Business User Requirements document is complete. The separate-computer proof remains PENDING, HRMS-specific functionality needs confirmation, and negative-test evidence should be added before final defense.

## 7. Safety and test-data handling

This report records existing evidence only. No live orders, payments, inventory records, website pages, application code, or configuration were changed to prepare this document. Do not retry payment on completed orders #1001–#1003 or modify the unpaid display test order #1004 merely to reproduce this report.
