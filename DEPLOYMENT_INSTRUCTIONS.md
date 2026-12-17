# Byte Bistro – Deployment and Startup Instructions

**Environment:** Windows host, Node.js 20+, Docker Desktop with Linux containers, PowerShell.

## Services and ports

| Component | Port | Startup method |
|---|---:|---|
| Inventory Service | 3001 | Node.js, `inventory-service` |
| Backend API | 3000 | Node.js, `backend` |
| Kong API Gateway | 8000 | Docker Compose file `kong/docker-compose.kong.yml` |
| ERPNext | 8080 | Existing ERPNext Docker deployment |
| Vite development frontend | 5173 | Node.js, `frontend` |
| Class/demo sharing gateway | 4174 | Custom Node.js gateway; see note below |

## Prerequisites

1. Windows with PowerShell.
2. Node.js 20 or later and npm.
3. Docker Desktop running with its Linux container engine.
4. ERPNext deployment already configured and reachable from the host.
5. Required environment variables configured locally in `backend/.env` and the inventory service environment, where applicable. Do not copy secrets into this document or commit environment files.

## Start the core services

The project includes `start-all.ps1` in the project root. It checks Docker, then starts/checks Inventory Service, Backend, Kong, and Vite frontend in dependency order.

From PowerShell:

```powershell
cd "C:\Users\jayma\Documents\2 project"
.\start-all.ps1
```

The script:
- waits for Docker Desktop;
- checks Inventory Service at `http://localhost:3001/health`;
- checks Backend at `http://localhost:3000/api/health`;
- starts Kong from `kong/docker-compose.kong.yml` if needed and checks port 8000;
- starts Vite with LAN binding on port 5173 if needed;
- opens the Vite frontend in the default browser.

The script ends by waiting for a keypress. Keep the service processes and Docker containers running while demonstrating the application.

## Verify service health

Run these read-only checks in PowerShell:

```powershell
Invoke-RestMethod http://localhost:3000/api/health
Invoke-RestMethod http://localhost:3001/health
Invoke-RestMethod http://localhost:3000/api/health/erpnext
Invoke-RestMethod http://localhost:8000/api/inventory
docker ps
```

Expected results from the tested deployment:
- Backend health: HTTP 200, status `ok`.
- Inventory health: HTTP 200, status `ok`.
- ERPNext dependency: configured.
- Kong inventory route: HTTP 200.
- Docker list includes Kong and ERPNext application/support containers.

## Current class/demo sharing gateway (port 4174)

The class/demo sharing gateway is a separate custom Node.js process that serves the built frontend from `frontend/dist`, applies HTTP Basic Authentication, and proxies permitted API calls to Kong. Its current script is located in the Windows temporary directory:

`%LOCALAPPDATA%\Temp\byte-bistro-share-gateway.js`

This is not started by `start-all.ps1`. The existing class/demo gateway is already running in the verified deployment on port 4174. Preserve its current process and authentication configuration during the demonstration. Do not expose its password/hash or publish credentials in the submission.

## ERPNext

ERPNext is deployed separately using Docker containers. The verified deployment includes the ERPNext frontend/backend, queue workers, scheduler, websocket, MariaDB, and Redis services. Start and manage ERPNext using its own deployment directory and Compose configuration; do not guess a Compose file path. Confirm its existing deployment directory and instructions with the project owner before restarting it.

## Important implementation notes

- Backend and Inventory Service are separate Node.js processes.
- Kong is a database-less Docker API gateway configured by `kong/kong.yml`.
- Backend orders and payment records persist in `backend/data/orders.json`; this is file-based persistence, not a separate database microservice.
- ERPNext uses MariaDB and Redis containers for its own application data and background jobs.
- Cash payment is processed by the application in TEST mode; no external payment provider is configured.
- Do not run payment tests against already-paid orders. Use a specifically approved test order only.
- Do not delete, reset, or overwrite `backend/data/orders.json`, ERPNext data, or environment files during setup.

## Known limitation of the startup script

`start-all.ps1` starts the Vite development server on port 5173. It does not start the custom sharing gateway on port 4174, nor does it start ERPNext. The verified class/demo environment currently uses port 4174 to serve the built frontend. Therefore, do not assume that running `start-all.ps1` alone reproduces the complete class/demo deployment.
