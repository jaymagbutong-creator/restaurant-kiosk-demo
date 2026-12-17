# Byte Bistro — Technical Audit Report
**Project:** Restaurant System Final Project / Final Examination
**Date:** 2026-12-15
**Scope:** READ-ONLY audit of existing codebase for dual-machine deployment readiness and microservices validation

---

## Executive Summary

Byte Bistro is a **monolithic backend with API Gateway fronting it** — not a microservices architecture. The system comprises:
- **Single Node.js backend** (port 3000) handling all business logic, persistence, and ERPNext integration
- **Kong API Gateway** (port 8000, Docker) providing routing only — no auth, rate-limiting, or transformation plugins configured
- **Vite frontend** (port 5173) serving 5 SPA entry points (kiosk, POS, KDS, inventory, display)
- **File-based JSON persistence** — no database
- **ERPNext** as external inventory source (optional, with graceful degradation)

**Critical finding:** The project **does not implement microservices**. It is a single backend service behind an API Gateway. For examination purposes, this must be clearly communicated.

---

## A. Running Services Inventory

| # | Service | Process / Container | Port(s) | Startup Command | Health Endpoint | Responsibility |
|---|---------|---------------------|---------|-----------------|-----------------|----------------|
| 1 | **Backend API** | Node.js process (`node src/server.js`) | 3000 (configurable via `PORT`) | `npm run dev` (watch) / `npm start` | `GET /api/health` | All business logic: menu, orders, payments, inventory sync, staff auth, SSE events |
| 2 | **Kong API Gateway** | Docker container (`kong:3.8`) | 8000 (proxy), 8001 (admin, localhost only) | `docker compose -f kong/docker-compose.kong.yml up -d` | `GET /api/health` (proxied) | HTTP routing: `/api/*` → backend:3000, `/backend/*` → backend:3000 |
| 3 | **Frontend (Vite)** | Node.js dev server | 5173 | `npm run dev -- --host 0.0.0.0` | Port 5173 reachable | Serves 5 SPAs, proxies `/api` and `/backend` to Kong:8000 |
| 4 | **ERPNext** | External (not managed here) | 8080 (per `.env`) | N/A — external dependency | `GET /api/health/erpnext` | Item master data + Bin stock levels (authoritative source for inventory) |

**No other services run.** No message queue, no cache (Redis), no separate auth service, no database server.

---

## B. Kong API Gateway Configuration

### Declarative Config (`kong/kong.yml`)
```yaml
_format_version: "3.0"
services:
  - name: byte-bistro-backend
    url: http://host.docker.internal:3000
    routes:
      - name: byte-bistro-api
        paths: ["/api"]
        strip_path: false
        methods: ["GET","POST","PATCH","PUT","DELETE","OPTIONS"]
      - name: byte-bistro-backend-photos
        paths: ["/backend"]
        strip_path: false
        methods: ["GET","OPTIONS"]
```

### Key Characteristics
| Aspect | Configuration | Notes |
|--------|---------------|-------|
| **Upstream** | `host.docker.internal:3000` | Only works in Docker Desktop (Windows/Mac); fails on Linux without extra config |
| **TLS Termination** | **None** | All traffic HTTP; no SSL certs configured |
| **Authentication** | **None** | No plugins (key-auth, jwt, oauth2, basic-auth) in declarative config |
| **Rate Limiting** | **None** | No rate-limiting plugin configured |
| **Admin API** | `127.0.0.1:8001` | Not exposed externally |
| **Health Checks** | None defined | Relies on backend `/api/health` via proxy |
| **Log Format** | Custom `kong_log_format` | Includes `kong_request_id` |

### Docker Compose (`kong/docker-compose.kong.yml`)
- Image: `kong:3.8`
- Declarative config mounted read-only: `./kong.yml:/kong/kong.yml:ro`
- `KONG_DATABASE: "off"` — DB-less mode
- `extra_hosts: host.docker.internal:host-gateway` — enables backend reachability from container

**Gap for dual-machine deployment:** `host.docker.internal` only resolves on Docker Desktop. On a separate backend machine, Kong would need the backend's actual VPN IP or hostname.

---

## C. Database & ERPNext Integration

### Persistence: File-Based JSON (No Database)
- **Files:** `backend/data/orders.json`, `backend/data/orders_archive.json`
- **Atomic writes:** Temp file → `fsync()` → `rename()` (crash-safe)
- **In-memory maps:** `orders`, `payments`, `idempotency` (PersistedMap class auto-persists on every mutation)
- **Load on startup:** Throws on corrupt/unreadable file (fail-fast)
- **Order numbering:** Starts at 1000, seeded from ERPNext Sales Order max if available (once per store lifetime)

### ERPNext Integration
| Aspect | Detail |
|--------|--------|
| **Endpoint** | `ERPNEXT_API_URL` (default `http://localhost:8080`) |
| **Auth** | Token header: `Authorization: token ${API_KEY}:${API_SECRET}` |
| **Timeout** | 10 seconds (hardcoded `erpNextTimeoutMs = 10000`) |
| **Resources Queried** | `/api/resource/Item` (item master), `/api/resource/Bin` (stock qty per warehouse) |
| **Diagnostic Allowlist** | 5 hardcoded item codes only (`firewall-fried-chicken`, `motherboard-meatloaf`, `debugging-steak`, `hard-drive-hummus`, `full-stack`) |
| **Failure Mode** | **Graceful degradation**: menu loads with static `available: true`; order intake **fails closed** (stock UNKNOWN = reject) |

### Stock Verification Flow
1. Frontend calls `GET /api/menu` → backend merges ERPNext stock into menu items
2. On add-to-cart: `normalizeItems()` calls `getErpNextInventory()` → authoritative stock check
3. If ERPNext unreachable → `STOCK_UNVERIFIED` error, order rejected
4. Concurrent intake serialized via `withOrderIntake()` queue (per-process only)

**No database migrations, no schema versioning beyond `storeVersion = 1`.**

---

## D. Frontend ↔ Backend Communication

### Network Topology (Current Single-Machine)
```
Browser → Vite (5173) → [proxy /api, /backend] → Kong (8000) → Backend (3000)
                              → [static assets] → Vite public/
```

### API Endpoints by Frontend App

| Frontend | File | Endpoints Used |
|----------|------|----------------|
| **Kiosk** | `index.html` | `GET /api/menu`, `GET /api/health`, `GET /api/customer-display/orders/:number`, `POST /api/payments`, `POST /api/orders`, `POST /api/orders/cash-intent`, `GET /api/payments/:id/status`, `POST /api/orders` (with `paymentId`) |
| **POS** | `pos.html` | `GET /api/menu`, `GET /api/orders?view=pos`, `PATCH /api/orders/:id/status`, `POST /api/orders/:id/cancel`, `POST /api/orders/:id/payment/cash`, `POST /api/orders/:id/payment/confirm` |
| **KDS** | `kds.html` | `GET /api/kitchen/orders`, `PATCH /api/kitchen/orders/:id/status`, `POST /api/orders/:id/receive` (staff token), `GET /api/orders/events` (SSE), `GET /api/health` |
| **Inventory** | `inventory.html` | `GET /api/health/erpnext`, `GET /api/inventory`, `GET /api/inventory/movements`, `GET /api/orders?view=pos` |
| **Display** | `display.html` | `GET /api/orders` |

### Authentication & Security
| Mechanism | Status |
|-----------|--------|
| **CORS** | Configured via `CORS_ORIGINS` (currently `http://localhost:3000,http://localhost:5173`) |
| **Staff Auth** | `X-Staff-Token` header vs `STAFF_TOKEN` env var (plaintext comparison) — only on `/api/orders/:id/receive` |
| **JWT** | `JWT_SECRET` in `.env` but **unused** in codebase |
| **Idempotency** | `Idempotency-Key` header or body field — stored in-memory + persisted |
| **Payment Webhook** | `X-Webhook-Signature` vs `PAYMENT_WEBHOOK_SECRET` — HMAC not implemented, plaintext compare |
| **Cookie/Session** | None — stateless APIs |

### Real-time
- **SSE:** `GET /api/orders/events` (KDS only) — backend pushes `ORDER_UPDATED`, `PAYMENT_UPDATED`
- **Polling:** Kiosk confirmation screen polls `/api/customer-display/orders/:number` every 5s

### Error Handling (Frontend)
- `request()` helper throws on non-2xx with parsed error body
- Menu stock refresh failures **silently ignored** (keep last known menu)
- Payment flow: 2-minute timeout polling `/api/payments/:id/status`
- No retry logic, no exponential backoff, no circuit breaker

---

## E. Deployment & Operations

### Startup Script (`start-all.ps1`)
Sequential health-gated startup:
1. Wait for Docker daemon
2. Start Backend (`npm run dev` in `backend/`) — wait for `GET /api/health` on :3000
3. Start Kong (`docker compose up -d`) — wait for `GET /api/health` on :8000
4. Start Frontend (`npm run dev -- --host 0.0.0.0` in `frontend/`) — wait for port 5173
5. Open browser to `http://localhost:5173/`

### Environment Configuration
| File | Purpose |
|------|---------|
| `backend/.env` | Runtime config (PORT, CORS, ERPNext, Payment, Kong, JWT, DATABASE_URL) |
| `backend/.env.example` | Template (all values empty except defaults) |
| `frontend/vite.config.js` | Dev proxy target hardcoded to `http://localhost:8000` |

### Logging & Observability
- **Backend:** `console.log` / `console.error` only (stdout/stderr)
- **Kong:** Nginx access/error logs in container (`logs/access.log`, `logs/error.log`)
- **Frontend:** Vite dev server logs + browser console
- **No structured logging, no log aggregation, no metrics endpoint** (Prometheus metrics dict declared in Kong but not exposed)

### Process Management
- **Dev:** Manual via `start-all.ps1`, Ctrl+C to stop
- **Production:** **No production process manager** (no PM2, systemd, Docker Compose for backend/frontend)
- **Kong:** Runs in Docker with `restart: unless-stopped`

### Health Checks
| Service | Endpoint | Checks |
|---------|----------|--------|
| Backend | `/api/health` | Service status, ERPNext configured?, Payment configured? |
| Backend | `/api/health/database` | Always "unconfigured" (no DATABASE_URL) |
| Backend | `/api/health/erpnext` | ERPNext credentials present? |
| Backend | `/api/health/payment` | PAYMENT_PROVIDER_URL set? |
| Kong | Proxies `/api/health` | Indirect backend health |

---

## F. Frontend Build & Workflow

### Build Tool: Vite 8.3.0 with Rolldown
```javascript
// vite.config.js
build: {
  rolldownOptions: {
    input: {
      kiosk: 'index.html',
      pos: 'pos.html',
      kds: 'kds.html',
      inventory: 'inventory.html',
      display: 'display.html'
    }
  }
}
```

### Dev Server
- `server.host: '0.0.0.0'` — LAN accessible
- Proxy: `/api` and `/backend` → `http://localhost:8000` (Kong)
- **Hardcoded proxy target** — not configurable via env

### Assets
- Static assets in `frontend/public/` served at `/public/...`
- Menu photos referenced by filename mapping in `index.html`
- Splash GIF: `frontend/public/Byte Bistro Neon Glitch Loop.gif`

### Scripts
```json
"dev": "vite",
"build": "vite build",
"preview": "vite preview"
```
- **No test script**, no lint, no typecheck
- **No CI/CD pipeline** defined

### Entry Points (5 SPAs)
All in `frontend/` root:
- `index.html` — Kiosk (customer-facing)
- `pos.html` — POS (cashier-facing)
- `kds.html` — Kitchen Display System
- `inventory.html` — Inventory management
- `display.html` — Customer order display

---

## G. Missing Requirements & Blockers for Dual-Machine Deployment

### 1. Network Addressing (Critical)
| Issue | Current | Required for VPN Deployment |
|-------|---------|----------------------------|
| **Backend bind address** | Implicit localhost (Node default) | Must bind `0.0.0.0` explicitly |
| **Kong upstream** | `host.docker.internal:3000` | Must use backend VPN IP or DNS name |
| **Frontend proxy** | `http://localhost:8000` in `vite.config.js` | Must be configurable (`VITE_KONG_URL`) |
| **CORS origins** | `localhost:3000, localhost:5173` | Must include presentation machine's IP/origin |

### 2. TLS / HTTPS (Critical for Production)
- **Zero TLS configuration** anywhere
- Kong listens on plain HTTP `:8000`
- No certs, no ACME, no reverse proxy (nginx/Traefik) in front of Kong
- Payment webhooks require HTTPS in production

### 3. Authentication & Authorization (Critical)
- **No API authentication on Kong layer** — anyone reaching Kong can hit backend
- Staff token is plaintext env var comparison, transmitted in header (no TLS = exposed)
- No JWT validation despite `JWT_SECRET` in env
- No API key management for frontend apps

### 4. Configuration Management
- No environment-specific config files (`.env.production`, `.env.staging`)
- Frontend has **no build-time env injection** for API base URL
- ERPNext URL hardcoded to `localhost:8080` in `.env`
- Kong declarative config baked into image (no runtime config reload)

### 5. Service Discovery & Resilience
- No service registry (Consul, etcd, DNS)
- No circuit breaker, retry, or timeout plugins on Kong
- Backend `withOrderIntake()` queue is **per-process only** — no distributed locking
- SSE connections don't survive Kong restarts

### 6. Observability
- No centralized logging (ELK, Loki, Datadog)
- No metrics collection (Prometheus not scraped)
- No distributed tracing
- No health check aggregation / dashboard

### 7. Production Process Management
- No PM2 / systemd / Docker Compose for backend + frontend
- No graceful shutdown handling (SIGTERM)
- No zero-downtime deploy strategy

### 8. Payment Integration
- `PAYMENT_MODE=TEST` only
- `PAYMENT_PROVIDER_URL`, keys, webhook secret all empty
- Webhook signature verification is plaintext string compare (not HMAC)

### 9. Database / Persistence Scaling
- File-based JSON **does not support concurrent writers** across machines
- Order numbering seeding from ERPNext runs once — conflicts if multiple backends
- No migration path to PostgreSQL / MySQL

### 10. Frontend Build for Production
- `vite build` outputs to `dist/` but no deployment target defined
- No CDN / static hosting strategy
- No cache-busting manifest verification
- No CSP headers configured

---

## Appendix: Microservices Assessment

| Criterion | Status | Evidence |
|-----------|--------|----------|
| **Multiple independently deployable services** | ❌ No | Single backend process |
| **Separate data stores per service** | ❌ No | Single `orders.json` file |
| **Inter-service communication via network** | ❌ No | Direct function calls in-process |
| **Independent scaling** | ❌ No | Single process, file lock contention |
| **Technology heterogeneity** | ❌ No | All Node.js (backend), Lua/Nginx (Kong) |
| **API Gateway as composition layer** | ⚠️ Partial | Kong routes only, no composition |
| **Bounded contexts** | ❌ No | All domains in one codebase |

**Verdict:** This is a **modular monolith with an API Gateway**, not a microservices architecture. For examination purposes, present it as: *"A monolithic Node.js backend with Kong API Gateway for routing, demonstrating API Gateway pattern but not microservices."*

---

## Recommendations Priority Matrix

| Priority | Action | Effort |
|----------|--------|--------|
| **P0** | Bind backend to `0.0.0.0`, make Kong upstream configurable via env | Low |
| **P0** | Add `VITE_API_BASE` env for frontend, inject at build time | Low |
| **P0** | Configure CORS for presentation machine origin | Low |
| **P1** | Add nginx/Traefik in front of Kong for TLS termination | Medium |
| **P1** | Implement Kong key-auth or JWT plugin for API protection | Medium |
| **P1** | Replace file persistence with PostgreSQL (enable multi-instance) | High |
| **P2** | Add Prometheus metrics + Grafana dashboards | Medium |
| **P2** | Implement structured JSON logging + log aggregation | Medium |
| **P2** | Add PM2/Docker Compose for production process management | Medium |
| **P3** | Circuit breaker, retry, rate-limiting plugins on Kong | Medium |
| **P3** | Payment provider integration (webhook HMAC, production mode) | High |

---

*End of Report — READ-ONLY audit, no files modified*