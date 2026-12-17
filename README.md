# Byte Bistro
### Restaurant Ordering and Operations System

Byte Bistro is a web-based restaurant system that connects customer ordering with cashier operations, kitchen order preparation, customer queue display, inventory visibility, and sales reporting.

**Project documentation date:** 16 December 2026  
**Project status:** Core workflow demonstrated; separate-computer demonstration remains pending.

## 1. Main features

- **Customer Kiosk** – browse menu items, add items to an order, and submit an order.
- **Cashier POS** – view orders, record cash payment, and view/print receipts.
- **Kitchen Display System (KDS)** – move paid orders through preparation and ready stages.
- **Customer Display** – show queue numbers in Payment, Preparing, and Ready lanes.
- **Inventory** – retrieve item and stock information from ERPNext.
- **Sales Reports** – review paid sales totals and transaction history.
- **API Gateway** – Kong routes API requests to the backend and inventory service.

## 2. System architecture

The application uses separate Node.js backend and inventory processes, Kong as an API gateway, and ERPNext as an external business application deployed with MariaDB and Redis support services.

```mermaid
flowchart TD
    USER[Browser users]
    PAGES[Kiosk / POS / KDS / Customer Display / Inventory / Reports]
    SHARE[Class/demo web gateway :4174]
    KONG[Kong API Gateway :8000]
    BACK[Backend Node.js :3000]
    INV[Inventory Service Node.js :3001]
    ERP[ERPNext API :8080]
    MARIA[(ERPNext MariaDB)]
    REDIS[(ERPNext Redis)]

    USER --> PAGES
    PAGES --> SHARE
    SHARE --> KONG
    KONG -->|/api except inventory route| BACK
    KONG -->|/api/inventory| INV
    BACK -->|HTTP menu and stock requests| INV
    INV -->|Item and Bin API| ERP
    BACK -->|POS Sales Invoice API| ERP
    ERP --> MARIA
    ERP --> REDIS
```

**Data-storage clarification:** Byte Bistro orders, payment records, and idempotency entries are persisted in `backend/data/orders.json`. The separate `DATABASE_URL` application database dependency is not configured. ERPNext separately manages its own MariaDB database. Do not describe the local JSON order store as a SQL database or a database microservice.

## 3. Technology

| Area | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript, Vite |
| Backend API | Node.js |
| Inventory service | Node.js |
| API gateway | Kong Gateway 3.8, DB-less declarative configuration |
| ERP / inventory source | ERPNext REST API |
| ERPNext database | MariaDB (managed by ERPNext) |
| ERPNext support | Redis, Docker |
| Local order persistence | JSON file |

## 4. Project structure

```text
2 project/
├── backend/                  # Main API and order/payment logic
│   ├── src/                  # Backend source
│   └── data/                 # Local JSON order store (runtime data)
├── frontend/                 # Kiosk, POS, KDS, display and reports
├── inventory-service/        # Inventory API and ERPNext integration
├── kong/                     # Kong Compose and declarative route config
├── database/                 # Data documentation and safe utility scripts
├── start-all.ps1             # Starts/checks core local services
├── API_DICTIONARY.md         # API route reference
├── SYSTEM_MANUAL.md          # End-user instructions
├── DEPLOYMENT_INSTRUCTIONS.md# Startup and deployment guide
├── PART3_SERVICE_EVIDENCE.md # Service and integration evidence
└── README.md                 # This overview
```

The project folder also contains working files, backups, and development artifacts. Review and clean these before creating the final classroom submission copy. Do not include secrets, environment files, operational data, or unnecessary temporary/debug files.

## 5. Requirements

- Windows 10/11 host (PowerShell)
- Node.js 20 or later and npm
- Docker Desktop with Linux containers enabled
- ERPNext deployment already installed and configured
- Required local environment configuration for backend and inventory integrations

Keep credentials in local environment files only. Never add `.env` files, API keys/secrets, staff tokens, Basic Auth credentials, or password hashes to the submission.

## 6. Start the core services

1. Start Docker Desktop.
2. Confirm ERPNext is already running and reachable.
3. Open PowerShell.
4. Change to the project directory:

```powershell
cd "$env:USERPROFILE\Documents\2 project"
```

5. Run the startup script:

```powershell
.\start-all.ps1
```

The script checks/starts:
- Inventory Service on port 3001
- Backend API on port 3000
- Kong Gateway on port 8000
- Vite development frontend on port 5173

It opens the development frontend at `http://localhost:5173/`.

**Important:** The script does not start ERPNext or the separate class/demo sharing gateway on port 4174. The verified class/demo gateway serves the built frontend and proxies permitted API requests to Kong. Follow [DEPLOYMENT_INSTRUCTIONS.md](DEPLOYMENT_INSTRUCTIONS.md) for the distinction and the existing gateway setup. Do not assume the startup script alone recreates the full class/demo deployment.

## 7. Service health checks

Run these read-only checks in PowerShell:

```powershell
Invoke-RestMethod http://localhost:3000/api/health
Invoke-RestMethod http://localhost:3001/health
Invoke-RestMethod http://localhost:3000/api/health/erpnext
Invoke-RestMethod http://localhost:8000/api/inventory
docker ps
```

Expected status depends on the local services and ERPNext availability. A successful health response does not mean every optional integration (such as an external payment provider or separate SQL database) is configured.

## 8. Application screens

When using the class/demo gateway, replace `<host-computer-IP>` with the host computer's LAN IP:

| Screen | URL |
|---|---|
| Customer Kiosk | `http://<host-computer-IP>:4174/` |
| Cashier POS | `http://<host-computer-IP>:4174/pos.html` |
| Kitchen Display | `http://<host-computer-IP>:4174/kds.html` |
| Customer Display | `http://<host-computer-IP>:4174/display.html` |
| Inventory | `http://<host-computer-IP>:4174/inventory.html` |
| Sales Reports | `http://<host-computer-IP>:4174/reports.html` |

The sharing gateway may request authentication. Obtain access details from the project administrator; never put credentials in this README.

## 9. Payment and inventory limitations

- Cash payment is handled by the application in TEST mode and integrated with ERPNext POS Sales Invoice creation/verification.
- No external payment provider is configured. Card, QR PH, and online banking are not live payment integrations.
- Refund and paid-order reversal workflows are not implemented.
- Inventory quantities are read from ERPNext Item and Bin records.
- The inventory receive-validation endpoint validates input; it does not itself create a Stock Entry or post a stock movement.
- Local orders and payment records are stored in JSON, not in a configured standalone application SQL database.

Use [SYSTEM_MANUAL.md](SYSTEM_MANUAL.md) for the detailed screen workflows and operating precautions.

## 10. Documentation

- [API Dictionary](API_DICTIONARY.md) – API endpoints, request/response behavior, and integration notes.
- [System Manual](SYSTEM_MANUAL.md) – instructions for kiosk, POS, KDS, display, inventory, and reports.
- [Deployment Instructions](DEPLOYMENT_INSTRUCTIONS.md) – prerequisites, startup, health checks, and deployment notes.
- [Part 3 Service Evidence](PART3_SERVICE_EVIDENCE.md) – observed services, Docker containers, health checks, and integration evidence.
- [Database Documentation](database/README.md) – JSON storage format, ERPNext data ownership, backup/restore notes.
- [Backup utility](database/backup-order-store.ps1) – timestamped copy of local JSON store files.
- [Validation utility](database/validate-order-store.ps1) – read-only JSON structure check.

## 11. Safety before testing or demonstration

- Do not reset or delete `backend/data/orders.json` or ERPNext data.
- Check an order's payment status before retrying a payment action.
- Do not retry payment for already-paid orders or alter completed transactions for evidence.
- Use only an explicitly approved test order for new transaction testing.
- Protect backups because they can contain operational order and payment information.
- Keep all credentials and tokens out of source control and classroom submission.

## 12. Project completion status

| Requirement | Status |
|---|---|
| Core restaurant workflow | Substantially demonstrated |
| Separate-computer demonstration | **PENDING** – a phone on the same LAN does not satisfy this requirement |
| Microservices/service architecture evidence | Evidence documented; final package review still required |
| Complete classroom submission package | In progress |

Do not mark the separate-computer requirement complete until the application has been demonstrated and documented on a second computer or another method explicitly approved by the instructor.
