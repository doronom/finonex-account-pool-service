# Account Pool Service

Leases pre-provisioned test accounts to automated test suites. A suite requests accounts by type and quantity, uses them, and releases them. If it crashes, its accounts return to the pool on their own.

- [Technical design](docs/technical-design.md): data model, API, concurrency, lifecycle and trade-offs
- [Test plan](docs/test-plan.md): 37 prioritized scenarios, assumptions, and what is left uncovered

## Run the service

Requires Node.js 22 or later.

```bash
npm install
npm start
```

The service listens on `http://127.0.0.1:3000`. It starts with no accounts, so load an inventory first:

```bash
curl -X PUT http://127.0.0.1:3000/inventory -H 'content-type: application/json' -d '{
  "replacementId": "2026-01-01",
  "accounts": [
    { "id": "s1", "type": "standard", "credentials": { "username": "user1", "password": "example" } },
    { "id": "r1", "type": "read-only", "credentials": { "username": "user2", "password": "example" } }
  ]
}'
```

Then lease accounts. `idempotencyKey` is optional:

```bash
curl -X POST http://127.0.0.1:3000/leases -H 'content-type: application/json' -d '{
  "accounts": [{ "type": "standard", "quantity": 1 }, { "type": "read-only", "quantity": 1 }],
  "idempotencyKey": "run-42"
}'
```

Use the returned `leaseId` to renew and release, and check the pool at any time:

```bash
curl -X POST   http://127.0.0.1:3000/leases/<leaseId>/renew
curl -X DELETE http://127.0.0.1:3000/leases/<leaseId>
curl           http://127.0.0.1:3000/status
```

Errors look like `{ "error": { "code": "INSUFFICIENT_ACCOUNTS", "message": "..." } }`. The codes are listed in [src/errors.ts](src/errors.ts).

Account types and their modes are set in [config/pool.json](config/pool.json). These environment variables are optional:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to accept calls from other machines |
| `DB_PATH` | `pool.db` | SQLite file. `:memory:` keeps nothing after a restart |
| `CONFIG_PATH` | `config/pool.json` | Account types |

## Run the tests

```bash
npm test                 # all tests
npm run typecheck
npm run test:stability   # all tests 20 times in random order, about two minutes
```

Each test starts a real service on a free port, with its own SQLite file and a clock the test controls. No test waits minutes for a lease to expire, and no service needs to be running. Test names start with the scenario ID from the test plan (`F04`, `E01`, `N02`). N05 is `npm run test:stability`.

| File | Covers |
| --- | --- |
| `allocation.test.ts` | Allocation, release, limits, status |
| `expiry.test.ts` | Renewal, expiry, crash recovery |
| `inventory.test.ts` | Inventory replacement |
| `concurrency.test.ts` | Parallel requests |
| `idempotency.test.ts` | Repeated requests |
| `validation.test.ts` | Invalid requests and configuration |
| `reliability.test.ts` | Restart, and faults in the middle of an operation |
| `randomOperations.test.ts` | 500 random operations with a fixed seed |
| `performance.test.ts` | 5,000 accounts |
| `integrationExample.test.ts` | The example client and fixture |

**Do the tests catch real bugs?** The service handles one request at a time, so the concurrency tests could pass without proving anything. As a one-time check, choosing accounts and recording the lease were split into two steps with a gap between them. At first E01 still passed, because the requests arrived one by one while their connections opened. The tests now open the connections first, and E01 failed in all 10 runs against that broken version (`openConnections` in the test helper). Four other deliberate bugs were each caught as well: a lease that is still valid at its exact expiry time, an Exclusive account with two holders, a replacement that keeps old leases, and operations without a transaction.

## Integration example

```bash
npm run example
```

This starts its own service on port 3100 and runs two Playwright tests. No browser is needed.

- [example/accountsFixture.ts](example/accountsFixture.ts) leases accounts before a test, renews the lease every minute, and releases it afterwards, also when the test fails. If a renewal shows that the lease is lost, for example because the inventory was replaced, the running test stops at once and fails with that reason.
- [example/example.spec.ts](example/example.spec.ts) shows what a test looks like: it states what it needs and receives the accounts.
- [example/poolClient.ts](example/poolClient.ts) is the HTTP client. Each request is limited to 10 seconds. A lease request is retried on 409 and network errors with the same idempotency key, and fails at once on errors that waiting can't fix. New attempts start for up to 60 seconds and the last one gets its full 10 seconds, so the call can take up to about 70 seconds.

## Decisions not covered in the design

- **An idempotency key whose lease has ended returns 410.** Returning the old accounts would be wrong, because someone else may hold them.
- **A replacement ID counts as repeated even if its content is different, or a newer inventory is already loaded.** It is ignored, and the response says `"replaced": false`.
- **`allocated` in the status counts accounts with at least one active lease.** A Shared account held by three suites counts once.
- **`free` in the status means "can be leased now".** For Shared types it always equals the total.
- **Before the first inventory is loaded, lease requests get 422,** because the inventory holds 0 accounts.
- **Recently released accounts can be reused immediately.** Accounts are chosen in a fixed order, so the same situation gives the same result.

## Limitations

- Only one service process may use a database file.
- Ended leases and old inventories are never deleted, so the database grows with each replacement. Production would need a retention job.
- Credentials are stored and returned as plain text, and there is no authentication (out of scope). This is why the service accepts only local calls by default.
- Expiry uses the machine's clock, so a large clock change would shorten or extend leases.
