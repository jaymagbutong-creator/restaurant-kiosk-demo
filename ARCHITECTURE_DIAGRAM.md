# Byte Bistro – System Architecture Diagram

**Version:** Current demonstrated deployment  
**Prepared:** 16 December 2026

This diagram shows the browser-facing screens, sharing gateway, Kong API routes, application services, and ERPNext integration based on the current project configuration.

## Architecture

```mermaid
flowchart TB
    subgraph CLIENTS["Client layer – browser screens"]
        KIOSK["Customer Kiosk"]
        POS["Cashier POS"]
        KDS["Kitchen Display System"]
        DISPLAY["Customer Queue Display"]
        INVUI["Inventory Screen"]
        REPORTS["Sales Reports"]
    end

    subgraph EDGE["Web and API gateway layer"]
        SHARE["Class/demo sharing gateway<br/>Node.js :4174<br/>Serves built frontend and proxies API"]
        KONG["Kong API Gateway :8000<br/>DB-less declarative configuration"]
    end

    subgraph APP["Application services"]
        BACK["Byte Bistro Backend<br/>Node.js :3000<br/>Orders, payment workflow, reports"]
        INVENTORY["Inventory Service<br/>Node.js :3001<br/>Menu and stock lookup"]
        JSONSTORE[("orders.json<br/>Local persistent order/payment store")]
    end

    subgraph ERP["ERPNext deployment"]
        ERPAPI["ERPNext / Frappe API :8080"]
        MARIADB[("MariaDB<br/>ERPNext-managed database")]
        REDIS[("Redis<br/>ERPNext cache and queue")]
    end

    KIOSK --> SHARE
    POS --> SHARE
    KDS --> SHARE
    DISPLAY --> SHARE
    INVUI --> SHARE
    REPORTS --> SHARE

    SHARE -->|"Permitted API requests"| KONG
    KONG -->|"/api/inventory"| INVENTORY
    KONG -->|"/api and /backend"| BACK

    BACK <-->|"HTTP menu and stock requests"| INVENTORY
    BACK <-->|"POS Sales Invoice API"| ERPAPI
    INVENTORY <-->|"Item and Bin API"| ERPAPI
    BACK <-->|"Read/write order records"| JSONSTORE

    ERPAPI --> MARIADB
    ERPAPI --> REDIS

    classDef client fill:#e8f1ff,stroke:#3973ac,color:#142b45
    classDef gateway fill:#fff1d6,stroke:#b27a18,color:#4a3100
    classDef service fill:#e5f5e9,stroke:#39834a,color:#163d20
    classDef data fill:#f0e9fa,stroke:#7853a6,color:#302044

    class KIOSK,POS,KDS,DISPLAY,INVUI,REPORTS client
    class SHARE,KONG gateway
    class BACK,INVENTORY,ERPAPI service
    class JSONSTORE,MARIADB,REDIS data
```

## Connection and routing notes

| From | To | Purpose |
|---|---|---|
| Browser screens | Sharing gateway :4174 | Serve built web pages and forward permitted API requests |
| Sharing gateway | Kong :8000 | API proxy |
| Kong /api/inventory | Inventory Service :3001 | Inventory API |
| Kong /api | Backend :3000 | Main application API |
| Kong /backend | Backend :3000 | Read-only backend route |
| Backend | Inventory Service :3001 | Menu and authoritative stock requests |
| Inventory Service | ERPNext API :8080 | Read Item and Bin data |
| Backend | ERPNext API :8080 | Create/reuse and verify POS Sales Invoices |
| Backend | backend/data/orders.json | Persist local orders, payments, and idempotency data |
| ERPNext | MariaDB and Redis | ERPNext-managed application data and support services |

## Important architecture clarifications

1. Backend and Inventory Service are separate Node.js processes. Kong is a separate Docker gateway configured in DB-less mode.
2. The frontend sharing gateway on port 4174 is a separate Node.js process. The Vite development frontend on port 5173 is used by the development startup script.
3. Byte Bistro's local order/payment persistence is a JSON file. The separate backend DATABASE_URL dependency is currently unconfigured; the local JSON store must not be represented as a SQL database.
4. ERPNext is a separate application deployment with its own MariaDB and Redis containers. The project accesses ERPNext through its API and does not own ERPNext's internal database schema.
5. Cash payment is currently in TEST mode. No external payment provider is configured.
6. The diagram documents the observed logical application connections. It is not a physical network topology diagram.

## Related project documentation

- Project README (README.md)
- API Dictionary (API_DICTIONARY.md)
- Deployment Instructions (DEPLOYMENT_INSTRUCTIONS.md)
- Part 3 Service Evidence (PART3_SERVICE_EVIDENCE.md)
- Database Documentation (database/README.md)
