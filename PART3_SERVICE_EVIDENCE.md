# Byte Bistro – Part 3 Service Evidence
Captured: 2026-12-16 16:42 (UTC+08:00)
Host computer: Jay

## 1. Listening service ports

| Port | Observed process / listener | Result |
|---:|---|---|
| 3000 | Node.js, PID 30028 | LISTENING |
| 3001 | Node.js, PID 5772 | LISTENING |
| 4174 | Node.js, PID 22252 | LISTENING |
| 8000 | WSL relay, PID 19808 | LISTENING |
| 8080 | WSL relay, PID 19808 | LISTENING |

Note: Ports 8000 and 8080 are exposed from the Linux/WSL Docker environment through the Windows WSL relay. The Docker container list below identifies the actual Kong and ERPNext containers.

## 2. Docker containers observed

| Container | Image | Status |
|---|---|---|
| byte-bistro-kong | kong:3.8 | Up 8 hours (healthy) |
| erpnext-docker-frontend-1 | frappe/erpnext:v16.35.0 | Up 8 hours |
| erpnext-docker-backend-1 | frappe/erpnext:v16.35.0 | Up 8 hours |
| erpnext-docker-queue-short-1 | frappe/erpnext:v16.35.0 | Up 8 hours |
| erpnext-docker-queue-long-1 | frappe/erpnext:v16.35.0 | Up 8 hours |
| erpnext-docker-scheduler-1 | frappe/erpnext:v16.35.0 | Up 8 hours |
| erpnext-docker-websocket-1 | frappe/erpnext:v16.35.0 | Up 8 hours |
| erpnext-docker-redis-cache-1 | redis:6.2-alpine | Up 8 hours |
| erpnext-docker-redis-queue-1 | redis:6.2-alpine | Up 8 hours |
| erpnext-docker-db-1 | mariadb:11.8 | Up 8 hours (healthy) |

## 3. API Gateway access-log evidence

Kong access logs recorded successful HTTP 200 responses for:
- GET /api/menu
- GET /api/orders
- GET /api/orders?view=pos
- GET /api/kitchen/orders
- GET /api/inventory

The Customer Display also repeatedly requested GET /api/orders and received HTTP 200 responses.

## 4. Backend log evidence

The backend log records startup on port 3000 and loading the persistent order store from backend/data/orders.json.

## 5. Architecture notes

- The frontend sharing gateway on port 4174 serves the web pages and forwards permitted API requests to Kong.
- Kong is the API gateway exposed on port 8000.
- Backend and Inventory Service are separate Node.js processes on ports 3000 and 3001.
- ERPNext is deployed as Docker containers, with MariaDB and Redis support containers.
- The backend uses a local JSON order store. Do not describe this order store as a separate database microservice.
- An external payment provider is not configured; cash payment is handled by the application's backend flow.

## 6. Remaining evidence to collect

- Capture the exact backend-to-inventory HTTP call in source code and match it to a successful request.
- Capture the backend-to-ERPNext integration evidence without exposing credentials.
- Add a clean architecture diagram and deployment instructions to the final submission package.
- Keep Part 2 (separate-computer demonstration) marked PENDING until a second computer or an instructor-approved cloud VM is demonstrated.

No passwords, API keys, or access tokens are included in this evidence file.

## 7. Source-code integration evidence

- `backend/src/inventoryClient.js` defines the Inventory Service URL (default `http://localhost:3001`) and uses Node's HTTP `fetch` with timeouts to call:
  - `GET /api/menu`
  - `GET /api/inventory`
  - `GET /api/inventory/lookup`
  - `POST /api/inventory/receive/validate`
  - `GET /api/inventory/stock/:itemId`
- `backend/src/server.js` imports `inventoryClient`; menu, inventory, stock validation and order intake call it. Order intake fails closed when authoritative inventory cannot be verified.
- `inventory-service/src/server.js` calls ERPNext resource APIs to read Item and Bin records. Its inventory response is explicitly marked with source `ERPNEXT`.
- `backend/src/erpnextPos.js` calls ERPNext REST resources and Frappe submit methods to create or reuse and verify POS Sales Invoices. It validates cash payment, item prices, stock update settings and submitted invoice status.
- `backend/src/store.js` implements a persisted local JSON store at `backend/data/orders.json`, using temporary-file write, fsync and rename. This is file-based persistence, not a separate database microservice.

## 8. Live health checks

Read-only health checks captured on 2026-12-16:
- Backend `GET /api/health`: HTTP 200, status `ok`.
- Inventory `GET /health`: HTTP 200, status `ok`.
- Backend ERPNext dependency `GET /api/health/erpnext`: HTTP 200, status `configured`.
- Backend database dependency `GET /api/health/database`: HTTP 200, status `unconfigured` for the separate DATABASE_URL dependency. The backend still persists order data in its local JSON file, as documented above.
- Backend payment dependency `GET /api/health/payment`: HTTP 200, status `unconfigured`, mode `TEST`. No external payment provider is configured.

These source-code and health-check findings support the architecture map, but do not imply that every component is a standalone microservice. The frontend sharing gateway is a separate Node process; Kong and ERPNext are Docker services; backend and inventory are separate Node processes.

## 9. System architecture diagram (Mermaid)

```mermaid
flowchart TD
    U[Browser clients: Kiosk, POS, KDS, Display, Inventory, Reports]
    FG[Frontend sharing gateway :4174]
    K[Kong API Gateway :8000]
    B[Backend Node.js service :3000]
    I[Inventory Node.js service :3001]
    ERP[ERPNext API :8080]
    DB[(MariaDB)]
    R[(Redis cache and queue)]

    U -->|Web pages and API requests| FG
    FG -->|Proxied API requests| K
    K -->|Backend API routes| B
    B -->|HTTP stock and menu calls| I
    I -->|ERPNext Item and Bin API| ERP
    B -->|POS Sales Invoice API| ERP
    ERP --> DB
    ERP --> R
```

The diagram represents the observed application-level integrations and the deployed ERPNext support services. Confirm the exact Kong route configuration and ERPNext container network in the final deployment documentation before submission.

## 10. Kong declarative route configuration verified

The active `kong/kong.yml` declares two upstream services:
- `inventory-service` → `http://host.docker.internal:3001`, route path `/api/inventory`.
- `byte-bistro-backend` → `http://host.docker.internal:3000`, route path `/api`; also a read-only `/backend` route.

The Kong Compose file confirms:
- Kong image `kong:3.8`, container name `byte-bistro-kong`.
- Database-less mode (`KONG_DATABASE=off`) with declarative config mounted read-only.
- Proxy exposed on port 8000; Admin API bound to loopback port 8001.
- `host.docker.internal:host-gateway` is configured so the container can reach the Windows-hosted Node.js services.

### Corrected API routing view

```mermaid
flowchart TD
    WEB[Frontend pages] --> FG[Frontend sharing gateway :4174]
    FG -->|API proxy| K[Kong :8000]
    K -->|/api except inventory route| B[Backend :3000]
    K -->|/api/inventory| I[Inventory Service :3001]
    B -->|HTTP calls for menu and authoritative stock| I
    I -->|Item and Bin API| ERP[ERPNext :8080]
    B -->|POS Sales Invoice API| ERP
    ERP --> DB[(MariaDB)]
    ERP --> REDIS[(Redis services)]
```

This route file is the evidence for the Kong-to-service mapping. The API request logs in section 3 show successful traffic through Kong.
