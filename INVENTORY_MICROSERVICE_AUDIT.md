# Byte Bistro — Post-Implementation Inventory Microservice Audit

**Audit Date:** 2025-12-15
**Auditor:** READ-ONLY audit per instructions
**Scope:** Verify Inventory Microservice extraction as implemented in the codebase

---

## Executive Summary

**Verdict: B — Extraction partially complete; specific corrections required.**

The Inventory Microservice has been created as a separate Node.js process (`inventory-service/src/server.js`) with its own endpoints and ERPNext integration. The core backend (`backend/src/server.js`) delegates inventory-related calls to this service via `inventoryClient.js`. However, several critical issues remain:

1. **ERPNext extraction incomplete** — Core backend still contains full ERPNext client code (`requestErpNext`, `requestErpNextDoc`, `getErpNextInventory`) and credentials
2. **Service independence not fully verified** — Inventory service has no `.gitignore`, risking credential exposure
3. **Kong routing issues** — `/api/inventory/*` paths have duplicate segments and routing conflicts
4. **Process stability concerns** — Startup script leaves background processes attached to interactive shells
5. **Security concerns** — Inventory service `.env` contains real credentials with no `.gitignore`

---

## 1. ERPNext Extraction Verification

### Core Backend (`backend/src/server.js`) — **STILL CONTAINS ERPNext CODE**

The following ERPNext functions remain **active and callable** in the core backend:

| Function | Lines | Status | Called By |
|----------|-------|--------|-----------|
| `erpNextConfiguration()` | 21-26 | **ACTIVE** | `requestErpNextDoc`, `requestErpNext`, `getErpNextInventory`, health endpoints |
| `requestErpNextDoc()` | 36-70 | **ACTIVE** | Not directly called in current routes, but exported/available |
| `requestErpNext()` | 72-99 | **ACTIVE** | `getErpNextInventory()` |
| `getErpNextInventory()` | 107-136 | **ACTIVE** | `/api/health/erpnext` (line 279), potential fallback |

### ERPNext Call Sites in Core Backend

1. **Line 279** — `/api/health/erpnext` calls `erpNextConfiguration().complete`
ERPNext API credentials: [REDACTED; configure locally only].
3. **Lines 107-136** — `getErpNextInventory()` uses `requestErpNext()` which makes direct HTTP calls to ERPNext

### Core Backend Credentials (in `backend/.env`)
```
ERPNEXT_API_URL=http://localhost:8080
ERPNext API credentials: [REDACTED; configure locally only].
ERPNext API credentials: [REDACTED; configure locally only].
```

### Inventory Client (`backend/src/inventoryClient.js`) — **HTTP DELEGATION ONLY**

All inventory operations now delegate to Inventory Service via HTTP:
- `getMenuStock()` → `GET ${INVENTORY_SERVICE_URL}/api/menu`
- `getInventory()` → `GET ${INVENTORY_SERVICE_URL}/api/inventory`
- `getStockMap()` → calls `getInventory()` with fail-closed empty Map on error
- `lookupItem()` → `GET ${INVENTORY_SERVICE_URL}/api/inventory/lookup`
- `validateReceive()` → `POST ${INVENTORY_SERVICE_URL}/api/inventory/receive/validate`
- `getSingleStock()` → `GET ${INVENTORY_SERVICE_URL}/api/inventory/stock/:itemId`

### Order/Payment Stock Validation — **USES HTTP EXCLUSIVELY**

- `currentStockMapForOrder()` (line 196-201) calls `inventoryClient.getStockMap()`
- 
ormalizeItems()` (line 202-225) uses the stock map for validation
- On Inventory Service error/unreachable: `getStockMap()` returns empty Map → 
ormalizeItems()` throws `STOCK_UNVERIFIED`

**Finding:** Order and payment stock validation **now uses HTTP communication with Inventory Service exclusively**. The core backend no longer makes direct ERPNext calls for order processing.

---

## 2. Inventory Service — ERPNext Integration

The Inventory Service (`inventory-service/src/server.js`) **contains all ERPNext integration**:

| Function | Lines | Purpose |
|----------|-------|---------|
| `erpNextConfiguration()` | 55-60 | Reads ERPNext credentials from env |
| `requestErpNextDoc()` | 66-96 | Single document lookup (Item, Warehouse) |
| `requestErpNext()` | 98-125 | List/query resources (Item, Bin) |
| `getErpNextInventory()` | 133-192 | Full inventory merge (Items + Bins) |

### Inventory Service Credentials (in `inventory-service/.env`)
```
ERPNEXT_API_URL=http://localhost:8080
ERPNext API credentials: [REDACTED; configure locally only].
ERPNext API credentials: [REDACTED; configure locally only].
```

### Timeout Configuration
- `erpNextTimeoutMs = 10000` (default for doc lookups)
- `menuErpNextTimeoutMs = 2000` (for `/api/menu`)
- `inventoryErpNextTimeoutMs = 3000` (for `/api/inventory`)

---

## 3. Service Independence Verification

### Inventory Service Process
- **Own process:** Yes — `inventory-service/package.json` defines `start`/`dev` scripts
- **Entry point:** `src/server.js` (line 5 in package.json)
- **Port:** 3001 (configurable via `PORT` env)
- **Dependencies:** Only 
ode:http`, 
ode:crypto`, 
ode:fs`, 
ode:path` (stdlib)
- **No shared in-process functions** with core backend

### Core Backend Process
- **Own process:** Yes — `backend/package.json` defines `start`/`dev` scripts
- **Entry point:** `src/server.js`
- **Port:** 3000
- **Dependencies:** `inventoryClient.js` (local module), `store.js`, `menu.js`

### Communication
- **Protocol:** HTTP only (via `fetch` in `inventoryClient.js`)
- **No shared memory, no direct function calls** between processes
- **Service discovery:** Hardcoded `INVENTORY_SERVICE_URL = http://localhost:3001` (configurable via env)

### Process Verification — **CANNOT VERIFY RUNTIME STATE**
Per audit instructions: "Do not restart any process" and "Determine whether Inventory Service has its own Node.js process... Do not run the startup script."

**Cannot independently verify:**
- Actual process IDs and command lines
- Whether services start independently in practice
- Whether both can run simultaneously without conflict
- Real-world HTTP communication reliability

---

## 4. API Contract Verification

### Inventory Service Endpoints

| Method | Path | Implementation | Response Structure |
|--------|------|----------------|-------------------|
| GET | `/health` | Line 227-229 | `{ success: true, status, service, timestamp, environment, erpnext }` |
| GET | `/api/menu` | Line 232-248 | `{ success: true, categories[], items[] }` — **static menu merged with ERPNext stock** |
| GET | `/api/inventory` | Line 251-253 | `{ success: true, source: 'ERPNEXT', capabilities, items[] }` — **full ERPNext inventory** |
| GET | `/api/inventory/lookup` | Line 256-288 | Diagnostic for 5 allowlisted items only |
| POST | `/api/inventory/receive/validate` | Line 291-350 | Receive validation against ERPNext |
| GET | `/api/inventory/stock/:itemId` | Line 353-374 | Single item authoritative stock check |

### Core Backend Endpoints

| Method | Path | Implementation | Notes |
|--------|------|----------------|-------|
| GET | `/api/menu` | Line 281-289 | Proxies to `inventoryClient.getMenuStock()`, falls back to static menu |
| GET | `/api/inventory` | Line 290-299 | Proxies to `inventoryClient.getInventory()` |
| GET | `/api/inventory/lookup` | Line 300-311 | Proxies to `inventoryClient.lookupItem()` |
| POST | `/api/inventory/receive/validate` | Line 312-323 | Proxies to `inventoryClient.validateReceive()` |

### Frontend Response Structure Preservation

**`/api/menu` Response** — **PRESERVED**
```json
{
  "success": true,
  "categories": ["Mains", "Pizza", ...],
  "items": [
    { "id": "...", "name": "...", "category": "...", "price": 300, "available": true, "image": null }
  ]
}
```
Both core backend (fallback) and Inventory Service return identical structure.

**Error Contracts** — **MOSTLY PRESERVED**
- Inventory Service returns `{ success: false, error: { code, message } }`
- Core backend proxies errors with `caught.httpStatus` and `caught.code`
- Exception: `STOCK_UNVERIFIED` is now thrown by core backend when Inventory Service unreachable (fail-closed)

---

## 5. Kong Routing Audit

### Current Configuration (`kong/kong.yml`)

```yaml
services:
  - name: inventory-service
    url: http://host.docker.internal:3001/api
    routes:
      - name: inventory-api
        paths: ["/api/inventory"]
        strip_path: true
  - name: byte-bistro-backend
    url: http://host.docker.internal:3000
    routes:
      - name: byte-bistro-api
        paths: ["/api"]
        strip_path: false
      - name: byte-bistro-backend-photos
        paths: ["/backend"]
        strip_path: false
```

### Request Routing Analysis

| Request Path | Matched Route | Upstream Path | Issue |
|--------------|---------------|---------------|-------|
| `GET /api/menu` | `byte-bistro-api` (`/api`) | `/api/menu` → `http://host.docker.internal:3000/api/menu` | ✅ Correct |
| `GET /api/orders` | `byte-bistro-api` (`/api`) | `/api/orders` → backend | ✅ Correct |
| `GET /api/payments` | `byte-bistro-api` (`/api`) | `/api/payments` → backend | ✅ Correct |
| `GET /api/inventory` | `inventory-api` (`/api/inventory`) | `/` (stripped) → `http://host.docker.internal:3001/api/` | ❌ **WRONG** — 404 |
| `GET /api/inventory/inventory` | `inventory-api` (`/api/inventory`) | `/inventory` → `http://host.docker.internal:3001/api/inventory` | ✅ Works but **duplicate path segment** |
| `GET /api/inventory/lookup` | `inventory-api` (`/api/inventory`) | `/lookup` → `http://host.docker.internal:3001/api/lookup` | ❌ **404** — IS expects `/api/inventory/lookup` |
| `POST /api/inventory/receive/validate` | `inventory-api` (`/api/inventory`) | `/receive/validate` → `http://host.docker.internal:3001/api/receive/validate` | ❌ **404** — IS expects `/api/inventory/receive/validate` |

### Critical Routing Issues

1. **`/api/inventory` (exact)** → Strips `/api/inventory`, forwards `/` to IS `/api/` → **404** (IS has no `/` endpoint)
2. **`/api/inventory/lookup`** → Strips to `/lookup`, forwards to IS `/api/lookup` → **404** (IS expects `/api/inventory/lookup`)
3. **`/api/inventory/receive/validate`** → Strips to `/receive/validate` → **404**
4. **`/api/inventory/stock/:itemId`** → Strips to `/stock/:itemId` → **404** (IS expects `/api/inventory/stock/:itemId`)
5. **Route ordering** — `/api` catch-all is second, but `/api/inventory` is more specific so should match first

### Root Cause
- Inventory Service endpoints are at `/api/menu`, `/api/inventory`, `/api/inventory/lookup`, etc.
- Kong upstream is `http://host.docker.internal:3001/api`
- With `strip_path: true`, `/api/inventory/*` strips to `/*` and appends to `/api` → `/api/*`
- **Mismatch:** IS expects `/api/inventory/*` but receives `/api/*`

---

## 6. Startup & Process Stability Audit (`start-all.ps1`)

### Startup Order
1. Docker Desktop (waits for daemon)
2. **Inventory Service** (port 3001, health: `http://localhost:3001/health`)
3. **Backend** (port 3000, health: `http://localhost:3000/api/health`)
4. **Kong** (port 8000, health: `http://localhost:8000/api/health`)
5. **Frontend** (port 5173, port check only)

### Issues Identified

| Issue | Location | Severity |
|-------|----------|----------|
| **No `.gitignore` for inventory-service** | Missing file | High — `.env` with credentials not ignored |
| **Background processes attached to interactive shells** | Lines 79, 89, 124: `Start-Process cmd.exe /c npm run dev` | Medium — processes die when shell closes |
| **No duplicate process prevention** | Lines 75-81, 85-91: Only checks port + health, not PID | Medium — can leave orphaned processes |
| **Frontend health check only tests port** | Line 126: `Wait-ForHealth "Frontend" "http://localhost:5173" 5173` | Low — Vite may not be ready |
| **Interactive `ReadKey` at end** | Line 139 | Low — blocks automation |
| **No process tree cleanup on failure** | Throughout | Medium — failed starts leave processes |

### Health Check URLs
- Inventory Service: `http://localhost:3001/health` ✅
- Backend: `http://localhost:3000/api/health` ✅
- Kong: `http://localhost:8000/api/health` (proxies to backend) ✅

---

## 7. Preservation & Security Audit

### Data File Preservation
- **`backend/data/orders.json`** — **UNTOUCHED** (gitignored via `backend/.gitignore` line 5)
- Store file path: `backend/data/orders.json` (line 8 in `store.js`)
- No modifications to order/payment persistence logic

### Payment Mode
- **`PAYMENT_MODE=TEST`** in `backend/.env` — **UNCHANGED**
- No live payment provider integration introduced

### ERPNext Stock Writes
- **No live ERPNext writes introduced**
- Inventory Service only **reads** from ERPNext (`GET /api/resource/Item`, `GET /api/resource/Bin`)
- `POST /api/inventory/receive/validate` validates only — does not write
- Core backend never calls ERPNext write endpoints

### Credentials in Source Code
| File | Credentials Present | Git Ignored |
|------|---------------------|-------------|
| `backend/.env` | Yes (ERPNext, Payment) | ✅ Yes (`.gitignore` line 1) |
| `inventory-service/.env` | Yes (ERPNext) | ❌ **No `.gitignore` exists** |
| `inventory-service/.env.example` | No (placeholders only) | N/A |
| Source code (`.js` files) | No hardcoded credentials | N/A |

### Environment Files Excluded from Version Control
- `backend/.env` — ✅ Ignored via `backend/.gitignore`
- `inventory-service/.env` — ❌ **NOT IGNORED** (no `.gitignore` in inventory-service)
- Root `.gitignore` — Does not exist
- `frontend/.gitignore` — Exists but doesn't cover root or inventory-service

---

## 8. Test Evidence Summary

### Tests Executed (During Implementation Phase)
| Test | Result | Notes |
|------|--------|-------|
| Inventory Service `/health` | ✅ PASS | Returns `{status: "ok", service: "inventory"}` |
| Inventory Service `/api/menu` | ✅ PASS | Returns merged static+ERPNext menu |
| Inventory Service `/api/inventory` | ⚠️ PARTIAL | Returns `ERPNEXT_TIMEOUT` (ERPNext not running) |
| Core Backend `/api/menu` (direct) | ✅ PASS | Proxies to IS, falls back to static |
| Core Backend `/api/menu` (via Kong) | ✅ PASS | Kong routes correctly |
| Core Backend `/api/inventory` (direct) | ⚠️ PARTIAL | Returns `INVENTORY_UNREACHABLE` / `ERPNEXT_TIMEOUT` |
| Core Backend `/api/inventory` (via Kong) | ❌ FAIL | Kong routing issue — 404 or wrong path |
| Order creation (`POST /api/orders`) | ⚠️ PARTIAL | Returns `STOCK_UNVERIFIED` (fail-closed, expected) |
| Frontend load | ✅ PASS | Vite serves SPA |

### Tests Failed
| Test | Failure Reason |
|------|----------------|
| Kong `/api/inventory` | Route strip_path mismatch — 404 |
| Kong `/api/inventory/lookup` | Route strip_path mismatch — 404 |
| Kong `/api/inventory/receive/validate` | Route strip_path mismatch — 404 |
| Kong `/api/inventory/stock/:itemId` | Route strip_path mismatch — 404 |

### Tests Not Executed (Per Audit Constraints)
- Service startup via `start-all.ps1` (READ-ONLY audit)
- Process independence under load
- SSE event streaming through Kong
- Multi-service failure recovery
- ERPNext integration with live ERPNext instance
- Payment webhook flows
- KDS/kitchen order status transitions
- Concurrent order intake serialization

### Claims Not Independently Verifiable
- "Inventory Service starts independently of Backend" — Cannot verify without running
- "Backend starts independently of Inventory Service" — Cannot verify without running
- "Services communicate through HTTP rather than shared functions" — Verified by code inspection only
- "No live ERPNext stock writes" — Verified by code inspection only

---

## 9. Final Verdict: **B — Extraction Partially Complete; Specific Corrections Required**

### Critical Issues Requiring Correction

| # | Issue | File | Function/Location | Required Fix |
|---|-------|------|-------------------|--------------|
| 1 | **Core backend retains dead ERPNext code** | `backend/src/server.js` | Lines 21-26, 36-70, 72-99, 107-136 | Remove `erpNextConfiguration`, `requestErpNextDoc`, `requestErpNext`, `getErpNextInventory`; remove ERPNext credentials from `backend/.env` |
| 2 | **Kong routing broken for inventory endpoints** | `kong/kong.yml` | `inventory-service` service config | Change upstream to `http://host.docker.internal:3001` (not `/api`), set `strip_path: false`, OR add path rewrite plugin |
| 3 | **Inventory service `.env` not gitignored** | `inventory-service/` | Missing `.gitignore` | Create `.gitignore` with `.env`, 
ode_modules/`, `data/` |
| 4 | **Duplicate path segments in Kong routes** | `kong/kong.yml` | `paths: ["/api/inventory"]` with `strip_path: true` | Fix strip_path or upstream URL to avoid `/api/inventory/inventory` |
| 5 | **Startup script leaves background processes** | `start-all.ps1` | Lines 79, 89, 124 | Use `-NoNewWindow` or proper service management; track PIDs for cleanup |
| 6 | **Core backend health endpoint leaks ERPNext config** | `backend/src/server.js` | Line 279 (`/api/health/erpnext`) | Remove or make it check Inventory Service health instead |

### Secondary Issues
| # | Issue | File | Required Fix |
|---|-------|------|--------------|
| 7 | No root `.gitignore` | Root | Add `.gitignore` covering `.env`, 
ode_modules/`, `*.log`, `backend/data/`, `inventory-service/data/` |
| 8 | Frontend health check incomplete | `start-all.ps1` line 126 | Add HTTP health check for Vite |
| 9 | Interactive `ReadKey` blocks CI | `start-all.ps1` line 139 | Make optional or conditional |

### Verification Checklist for Completion
- [ ] Core backend has zero ERPNext client code
- [ ] Core backend `.env` has no ERPNext credentials
- [ ] Kong routes all `/api/inventory/*` to Inventory Service correctly
- [ ] Inventory Service has `.gitignore` excluding `.env`
- [ ] Startup script manages processes cleanly (no orphans, no interactive blocking)
- [ ] All frontend response structures preserved
- [ ] Order/payment stock validation uses HTTP to Inventory Service exclusively
- [ ] No credentials in source code or tracked files

---

**Audit Complete.** The extraction architecture is sound but requires the above corrections before the microservice can be considered production-ready and fully decoupled.