# Byte Bistro – Network and Deployment Diagram Audit

**Audit date:** 16 December 2026  
**Host:** Jay (Windows 11)  
**Scope:** Read-only verification of network interfaces, listening ports, Docker containers, Kong routing, and deployment documentation.  
**Change boundary:** Documentation only. No website, source code, service configuration, environment file, database, order, payment, or inventory data was changed.

## 1. Current host network snapshot

The host's active Wi-Fi IPv4 address observed during this audit was **[LAN IP]/24**. The WSL virtual adapter was **[LAN IP]/20**.

The Wi-Fi address is a point-in-time observation and may change if DHCP assigns a different address. Use the host's current Wi-Fi IPv4 address when preparing LAN URLs; do not treat [LAN IP] as a permanent address.

## 2. Observed listening ports

| Port | Component | Audit observation |
|---:|---|---|
| 3000 | Byte Bistro Backend | Node.js listener observed |
| 3001 | Inventory Service | Node.js listener observed |
| 4174 | Class/demo sharing gateway | Node.js listener observed on 0.0.0.0 |
| 5173 | Vite development frontend | Listener observed on 0.0.0.0 |
| 8000 | Kong API Gateway | Docker/WSL-exposed listener observed |
| 8080 | ERPNext frontend/API entry | Docker/WSL-exposed listener observed |

The process IDs are intentionally omitted because they are transient. The listener check confirms ports at audit time; it does not by itself prove that every endpoint or client route is healthy.

## 3. Docker deployment observed

| Container | Role | Observed state |
|---|---|---|
| byte-bistro-kong | Kong Gateway 3.8 | Running; healthy |
| erpnext-docker-frontend-1 | ERPNext web entry | Running |
| erpnext-docker-backend-1 | ERPNext backend | Running |
| erpnext-docker-queue-short-1 | ERPNext short queue worker | Running |
| erpnext-docker-queue-long-1 | ERPNext long queue worker | Running |
| erpnext-docker-scheduler-1 | ERPNext scheduler | Running |
| erpnext-docker-websocket-1 | ERPNext websocket service | Running |
| erpnext-docker-redis-cache-1 | ERPNext cache | Running |
| erpnext-docker-redis-queue-1 | ERPNext queue | Running |
| erpnext-docker-db-1 | ERPNext MariaDB | Running; healthy |

MariaDB and Redis are internal ERPNext support containers in the observed Docker listing; their container ports were not published to the Windows host in the observed output. ERPNext's published web entry was port 8080.

## 4. Verified logical and network deployment diagram

This diagram distinguishes LAN/browser access, Windows-hosted Node.js processes, Kong's Docker gateway, and ERPNext's Docker deployment. It describes the observed deployment, not a guarantee that every port should be exposed to an untrusted network.

```mermaid
flowchart TB
    CLIENT["Client browser on same LAN<br/>Second-computer proof: PENDING"]
    subgraph HOST["Windows host – Wi-Fi [LAN IP]/24 (observed snapshot)"]
        SHARE["Class/demo sharing gateway<br/>Node.js :4174<br/>Built frontend + Basic Auth + API proxy"]
        VITE["Vite development frontend<br/>:5173"]
        BACK["Byte Bistro Backend<br/>Node.js :3000"]
        INV["Inventory Service<br/>Node.js :3001"]
        STORE[("backend/data/orders.json")]
        subgraph DOCKER["Docker / WSL published services"]
            KONG["Kong CE 3.8<br/>:8000 · DB-less"]
            ERP["ERPNext web/API<br/>:8080"]
            MARIADB[("MariaDB :3306<br/>container network")]
            REDIS[("Redis :6379<br/>container network")]
        end
    end
    CLIENT -->|"HTTP :4174"| SHARE
    CLIENT -. "Development only :5173" .-> VITE
    SHARE -->|"Permitted API proxy"| KONG
    KONG -->|"/api/inventory"| INV
    KONG -->|"/api and read-only /backend"| BACK
    BACK <-->|"HTTP menu / stock calls"| INV
    BACK -->|"Order/payment persistence"| STORE
    BACK <-->|"POS Sales Invoice API"| ERP
    INV <-->|"Item and Bin API"| ERP
    ERP --> MARIADB
    ERP --> REDIS
```

## 5. Route and service mapping cross-check

The active declarative Kong file, `kong/kong.yml`, confirms:

- `/api/inventory` routes to `http://host.docker.internal:3001`, with `strip_path: false` and GET/POST/OPTIONS methods.
- `/api` routes to `http://host.docker.internal:3000`, with GET/POST/PATCH/PUT/DELETE/OPTIONS methods.
- `/backend` routes to the backend on port 3000 and permits GET/OPTIONS only.
- Kong runs in DB-less mode using its declarative configuration.

The sharing gateway on port 4174 is a separate Node.js process. It serves the built frontend and proxies only its permitted API allowlist to Kong. Its implementation is stored in a local temporary-directory script, not in the normal project source tree. Do not assume every Kong/backend endpoint is available through the sharing gateway.

Backend and Inventory Service also communicate directly over HTTP. Inventory Service reads ERPNext Item and Bin resources; the backend integrates with ERPNext POS Sales Invoice resources.

## 6. Startup and deployment caveats

The root `start-all.ps1` script starts/checks the following core development services:

- Inventory Service :3001
- Backend :3000
- Kong :8000
- Vite development frontend :5173

It does **not** start ERPNext :8080 or the separate class/demo sharing gateway :4174. ERPNext must already be running under its own Docker deployment. The class/demo gateway must also already be running and configured. Therefore, `start-all.ps1` alone does not recreate the complete demonstrated class/demo deployment.

The Vite server on :5173 is the development frontend; the class/demo gateway on :4174 serves the built frontend. These are distinct access paths and must not be described as the same process.

## 7. Documentation consistency findings

| Document / item | Audit finding |
|---|---|
| `ARCHITECTURE_DIAGRAM.md` | Logical application routing is consistent with the observed services. It correctly states that it is not a physical network topology. |
| `README.md` | Port roles and startup limitations are consistent. The LAN address is correctly represented as a replaceable host-IP placeholder. |
| `DEPLOYMENT_INSTRUCTIONS.md` | Distinguishes Vite :5173, sharing gateway :4174, Kong :8000, and ERPNext :8080. |
| `PART3_SERVICE_EVIDENCE.md` | Earlier service evidence is consistent with the deployment; this audit supplies a fresh port/container snapshot. |
| `kong/kong.yml` | Upstream URLs, route prefixes, methods, and strip-path behavior match the documented mapping. |
| `start-all.ps1` | Confirms that ERPNext and the class/demo gateway are not started by the script. |

## 8. Limitations and items still pending

1. **Separate-computer demonstration remains PENDING.** The current host/network inspection is not proof that a second computer successfully used the system.
2. The IP address is DHCP-sensitive and should be checked again on the day of demonstration.
3. The diagram is a deployment/logical connectivity view, not a firewall rule set or security certification.
4. Kong's proxy is exposed on port 8000 by Docker. Do not expose the system to the public internet without an approved security design, TLS, and access controls.
5. The host's observed port listeners do not prove every endpoint's functional health. Use the documented HTTP health checks and E2E test report for application-level evidence.
6. ERPNext's MariaDB and Redis are internal supporting services; do not publish their ports merely to make the diagram appear more complete.
7. The local JSON order store is not a SQL database or a database microservice.

## 9. Verification method

Read-only checks performed:

- Windows IPv4 interface enumeration.
- Windows TCP listening-port enumeration for ports 3000, 3001, 4174, 5173, 8000, and 8080.
- Docker container name, published-port, and status listing.
- Review of `ARCHITECTURE_DIAGRAM.md`, `README.md`, `DEPLOYMENT_INSTRUCTIONS.md`, `PART3_SERVICE_EVIDENCE.md`, `kong/kong.yml`, and `start-all.ps1`.

No POST, PATCH, PUT, or DELETE API requests were sent. No application state or service configuration was modified.

## 10. Conclusion

The documented application routing and service boundaries are consistent with the live deployment snapshot. The most important deployment distinction is that the class/demo experience uses the separate sharing gateway on port 4174, while the development frontend uses Vite on port 5173; Kong is on port 8000 and ERPNext is on port 8080. The full deployment depends on services that `start-all.ps1` does not start. Separate-computer proof remains outstanding.
