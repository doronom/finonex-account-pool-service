# Technical design: Account Pool Service

Test suites borrow accounts through a **lease**: one record per request that holds all its accounts and expires unless renewed. The service is a single Node.js process in TypeScript, using Express, SQLite and Jest.

## Data model

- **Account type** (configuration file): name and mode, Exclusive or Shared.
- **Inventory**: replacement ID, and whether it is current.
- **Account**: type and credentials, keyed by inventory plus account ID.
- **Lease**: inventory, accounts, status, expiry time, end reason, idempotency key.

Accounts have no “in use” flag. Availability is calculated from active leases, so the two can’t disagree.

## API

| Operation | Success | Errors |
| --- | --- | --- |
| `POST /leases`: types, quantities, optional idempotency key | 201: lease ID, expiry, accounts | 400 invalid or over 100 accounts; 409 not enough free now; 422 more than the inventory holds, or key reused with a different body |
| `POST /leases/{id}/renew` | 200: new expiry | 404 unknown; 410 lease ended |
| `DELETE /leases/{id}` | 204, also if repeated | 404 unknown; 410 expired or replaced |
| `PUT /inventory`: replacement ID, accounts | 200, no change if repeated | 400 empty or invalid, old inventory stays |
| `GET /status` | 200: counts per type |  |

Repeating a request with the same idempotency key returns the same lease, so a lost response doesn’t take accounts twice. Every error has a stable code and a clear message.

## Allocation and concurrency

Each change is one synchronous SQLite transaction in one process. Nothing runs between selecting accounts and recording the lease, so an Exclusive account is never given out twice. Shared accounts have no holder limit, and those with the fewest holders go first.

## Lifecycle and inventory replacement

- **Released:** the suite returns the whole lease.
- **Expired:** a lease lasts 5 minutes and the suite renews it every minute. Expiry is checked on every request, so crash recovery doesn’t depend on a background job.
- **Replaced:** one transaction loads the new inventory and ends every old lease. Late calls get 410 and can’t affect new holders.

## Decisions and trade-offs

- **All or nothing, with an immediate 409:** no partial sets and no queue, but clients must retry.
- **Replacement ends leases at once:** the old accounts are gone, but running suites must restart.
- **SQLite, not memory:** leases survive a restart, but only one process can run.

## Limitations and production

A suite can keep using an account after its lease ends; the service can only reject its calls. Accounts recovered after a crash may be dirty, so production needs cleanup or quarantine. Running several instances would need PostgreSQL with row locking.
