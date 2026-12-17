# Bug Log and Known Issues
## Byte Bistro Ordering and Fulfillment System

**Prepared:** 16 December 2026  
**Purpose:** Record issues, corrections, and known limitations for project review and technical defense.  
**Change scope:** Documentation only. No website, frontend, backend, inventory service, gateway configuration, database, order, payment, or inventory data was modified to prepare this log.

## Status definitions

- **FIXED / VERIFIED:** An earlier issue was found, a later implementation or runtime check supports that it is corrected.
- **OPEN:** The issue remains present in the current inspected project.
- **KNOWN LIMITATION:** A capability is not currently implemented or is intentionally outside the demonstrated configuration.
- **PENDING VERIFICATION:** Evidence is not sufficient to mark the item passed or fixed.

## 1. Fixed issues and verified corrections

| ID | Issue found earlier | Current evidence / correction | Status |
|---|---|---|---|
| BUG-001 | Kong inventory route previously stripped /api/inventory and caused incorrect upstream paths / 404 responses. | Current kong/kong.yml uses upstream http://host.docker.internal:3001 with strip_path: false. Later Kong access logs recorded successful HTTP 200 requests for inventory endpoints. | FIXED / VERIFIED |
| BUG-002 | Inventory service and core backend separation was initially not runtime-verified. | Later runtime evidence confirmed separate Node.js processes on ports 3001 and 3000, with successful health responses. | FIXED / VERIFIED |
| BUG-003 | Menu, order, kitchen, and inventory proxy requests needed gateway confirmation. | Kong logs recorded successful HTTP 200 requests for /api/menu, /api/orders, /api/orders?view=pos, /api/kitchen/orders, and /api/inventory. | FIXED / VERIFIED |
| BUG-004 | Customer Display was initially opened through an incorrect page/URL during demonstration setup. | The correct /display.html route was opened and the user confirmed the display showed test order A1004 in the Payment lane. | FIXED / VERIFIED |
| BUG-005 | Sales reporting was not initially available as a dedicated page. | A Sales Reports page was added and built; the user verified the paid-sales totals and transaction list. | FIXED / VERIFIED |

## 2. Open issues requiring attention

| ID | Issue | Impact | Recommended follow-up | Status |
|---|---|---|---|---|
| BUG-006 | inventory-service currently contains a real .env file but the inspected folder has no .gitignore. | Risk of accidentally committing local credentials if the working folder is added to version control. The clean classroom package excludes real environment files. | Add an appropriate ignore rule before any future Git commit; keep real credentials out of source control and submissions. | OPEN |
| BUG-007 | Root project has no root-level .gitignore in the inspected directory listing. | Root-level temporary files, logs, generated data, and nested secrets may be accidentally tracked unless separately ignored. | Add and review a root .gitignore before using Git for distribution. | OPEN |
| BUG-008 | start-all.ps1 starts Node services using detached cmd.exe processes but does not retain a reliable service PID manifest or provide coordinated cleanup. | Orphaned or duplicate processes may remain after failed starts or terminal closure. | Improve process tracking and provide a safe stop script in a future maintenance task. | OPEN |
| BUG-009 | start-all.ps1 checks the Vite frontend by port availability rather than a full application-ready HTTP response. | A listening port may not guarantee that the frontend is fully ready. | Add an HTTP response/content check in a future maintenance task. | OPEN |
| BUG-010 | start-all.ps1 ends with an interactive ReadKey prompt. | Automated or non-interactive startup may pause at the end. | Make the pause conditional or remove it for automated use. | OPEN |
| BUG-011 | The startup script starts Inventory, Backend, Kong, and Vite, but does not itself start the separate ERPNext stack or the sharing gateway on port 4174. | A user may assume all demonstration components are started by one script. | Keep this limitation prominent in deployment instructions and start the separately managed dependencies explicitly. | OPEN |

## 3. Known implementation limitations

| ID | Limitation | Current behavior / consequence |
|---|---|---|
| LIM-001 | Order persistence uses local JSON files. | Orders are stored in backend/data/orders.json; this is not a standalone SQL database service and is not suitable for multi-host concurrent writers. |
| LIM-002 | External payment provider is not configured. | Demonstrated cash payments use application test mode. Do not claim live card, QR, online banking settlement, or production payment gateway integration. |
| LIM-003 | Kong configuration has no TLS termination or Kong-level authentication/rate-limiting plugins configured. | Kong's proxy port is HTTP. The separate sharing gateway has its own access protection, but this does not mean Kong itself enforces API authentication. Do not expose the demo gateway directly to the public internet. |
| LIM-004 | Backend staff-token protection is limited in scope. | The staff token is used for the order receive/completion action. It is not a complete role-based access-control system for all application screens and APIs. |
| LIM-005 | Inventory receiving is validation-only in the documented workflow. | The receive validation endpoint does not create an ERPNext Stock Entry. Stock changes must be performed through the authorized ERPNext process. |
| LIM-006 | The configured payment health check reports unconfigured / TEST. | No external payment provider credentials or provider URL are configured. |
| LIM-007 | The separate-computer deployment has not been demonstrated. | Phone access over the same LAN was tested, but it does not satisfy the separate-computer proof requirement. |
| LIM-008 | HRMS-specific functions have not been independently demonstrated. | ERPNext deployment was verified, but this log does not claim that HRMS workflows or employee functions were tested. |

## 4. Deployment and security notes

1. Do not copy real .env files, API keys, API secrets, staff tokens, authentication hashes, or live transaction data into the classroom submission.
2. The clean submission copy intentionally excludes real environment files and live order/payment records.
3. The working project contains a real inventory-service/.env; protect it and do not add it to Git or the submission archive.
4. Configure environment values locally on any demonstration computer using the supplied example templates and authorized credentials.
5. Keep the demo on a trusted LAN. The current HTTP configuration is not production internet security.
6. Do not repeat payment on completed test orders #1001–#1003 or modify unpaid display test order #1004 just to reproduce evidence.

## 5. Overall issue assessment

The previously observed Kong inventory path mismatch is corrected in the current configuration and later gateway logs show successful inventory requests. Separate Backend and Inventory Service processes were subsequently observed running and healthy.

The open items are primarily deployment hygiene, startup process management, and security hardening. The known limitations include JSON-file order persistence, test-mode cash payment, limited staff authorization, and the absence of separate-computer and HRMS-specific test evidence.

**This bug log is a documentation record, not a claim that open issues have been fixed.** No application or website changes were made while preparing it.
