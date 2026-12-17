# Byte Bistro – Database and Data Storage Documentation

**Prepared:** 16 December 2026  
**Purpose:** Explain where Byte Bistro stores operational data and provide safe backup/validation utilities.

## 1. Important architecture clarification

The current deployment does **not** use a configured standalone application SQL database for Byte Bistro orders. The backend health endpoint reports the separate `DATABASE_URL` dependency as unconfigured. Orders, payment records, and idempotency records are persisted by the backend in a local JSON file.

ERPNext is a separate application with its own MariaDB database. Byte Bistro accesses ERPNext through its REST API; it does not directly manage or create ERPNext's MariaDB tables. ERPNext owns its schema and database migrations.

Do not submit a fabricated SQL schema or claim that local orders are stored in MariaDB.

## 2. Data stores

| Store | Location / owner | Data | Persistence |
|---|---|---|---|
| Local order store | `backend/data/orders.json` | Order records, payment records, idempotency entries, next order number, store version | JSON file, written by backend |
| Local archive | `backend/data/orders_archive.json` | Archived/filtered order records used by store logic | JSON file |
| ERPNext database | MariaDB managed by ERPNext Docker deployment | ERPNext Items, Bins, Warehouses, POS Profile, Item Prices, Sales Invoices and related ERPNext records | Managed by ERPNext |
| Runtime event clients | Backend process memory | Active Server-Sent Events connections | Not persisted; recreated when clients reconnect |

The backend JSON store is loaded at startup. Mutations are persisted by writing a temporary file, flushing it, then renaming it to the live store file. If persistence fails, the backend fails closed for later mutations rather than silently pretending the write succeeded.

## 3. Local JSON store structure

The root object in `orders.json` contains:

| Property | Type | Description |
|---|---|---|
| `version` | number | Store format version; current value is 1. |
| `next_order_number` | number | Counter used to generate subsequent order numbers. |
| `orders` | array | Persisted order objects. |
| `payments` | array | Payment records associated with orders. |
| `idempotency` | array | Key/value entries used to prevent duplicate processing. |
| `seeded_from_erpnext` | object, optional | Marker recording a one-time order-number seed from ERPNext. |

### Order record (conceptual fields)

An order includes an internal ID, order number, queue number, item lines, total, order status, payment status/details, source, creation/update timestamps, and optional customer/order metadata. Exact optional fields can vary as the application evolves.

An item line identifies a menu item and stores its quantity and unit price used for that order.

### Payment record

A payment record includes an ID, related order ID, amount, method, status, transaction reference, mode (currently TEST), optional idempotency key, and timestamps.

### Idempotency data

Idempotency entries associate a request key with its previously processed result so retries can be recognized. These entries are persisted with the order store.

## 4. ERPNext records used

The Inventory Service reads ERPNext `Item` and `Bin` records. It sums `Bin.actual_qty` by item code to determine current stock and reads item name, group, stock unit, and safety stock.

The backend POS integration reads/checks the POS Profile and Item Price records, creates or reuses a POS Sales Invoice, submits it through Frappe, and verifies the submitted invoice. Cash POS invoices are configured to update stock in ERPNext.

Relevant ERPNext DocTypes include:
- Item
- Bin
- Warehouse
- Item Price
- POS Profile
- Sales Invoice

These are ERPNext-managed DocTypes. The project does not include custom SQL CREATE TABLE statements for them.

## 5. Backup and validation utilities

The `database` folder contains:

- `backup-order-store.ps1` – copies the local JSON order store and archive to a timestamped backup folder. It does not modify the live files.
- `validate-order-store.ps1` – parses the local JSON store and checks its top-level structure. It is read-only and does not repair or rewrite data.

Run these scripts from the project root in PowerShell:

```powershell
.\database\validate-order-store.ps1
.\database\backup-order-store.ps1
```

The backup script creates a folder under `database\backups\`. Protect backups because they may contain operational order/payment records. Do not upload real customer or transaction data to a public repository/classroom.

## 6. Restore guidance

1. Stop the backend before restoring a backup.
2. Make a separate copy of the current `backend\data\orders.json` and `orders_archive.json` for rollback.
3. Identify the intended backup and verify its JSON using `validate-order-store.ps1` only after copying it to the expected data path or a safe test path.
4. Restore the required file(s) to `backend\data\`.
5. Start the backend and check `GET /api/health`, then verify order counts and known records before resuming service.

Do not restore an old backup over newer paid transactions without explicit authorization. Restoring an old file can roll back order/payment history and order-number state.

ERPNext backups/restores must use ERPNext's supported backup/restore procedure for the deployed version. Do not manually replace MariaDB files or run guessed SQL against the ERPNext database.

## 7. Submission notes and limitations

- No SQL schema or SQL migration is supplied for local orders because they are JSON-file based.
- ERPNext MariaDB schema is owned by ERPNext and is not duplicated in this project.
- Do not include `.env` files, API keys/secrets, staff tokens, Basic Auth credentials, or live operational data in the submission.
- The separate `DATABASE_URL` application database dependency is currently unconfigured.
- Future migration to a relational database would require a designed schema, migration scripts, tested data migration, and updates to backend persistence; none should be claimed as complete in this version.
