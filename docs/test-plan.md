# Test plan: Account Pool Service

37 scenarios cover the service: 15 functional, 17 edge cases and 5 non-functional. 19 of them are P0, because a failure there directly harms the suites that use the service.

## Priorities

- **P0, must have:** allocation and release, preventing double allocation, crash recovery, and inventory replacement.
- **P1, important:** invalid requests, retries, service restart, and the stability of the tests themselves.
- **P2, if time allows:** performance and configuration checks.

A **lease** is the loan record. One request creates one lease, which holds all of its accounts and has an expiry time.

## What the assignment requires

- A request states account types and quantities, from 1 to approximately 100 accounts. Several suites run at the same time.
- Each account type has a fixed mode in the configuration: Exclusive (one holder) or Shared (several holders).
- Accounts held by a crashed suite come back without manual intervention.
- The whole inventory is replaced every 24 hours, and an external process triggers the replacement.

## Assumptions where the assignment is open

| No. | Assumption | Why |
| --- | --- | --- |
| 1 | All or nothing: if one account is missing, nothing is allocated. | Suites can’t block each other while holding partial sets. |
| 2 | Not enough free accounts: immediate 409, and the client retries. More than the type’s entire inventory: 422. | The client knows whether a retry can help. |
| 3 | A limit of exactly 100 accounts per request, counted across all types. | The assignment says “approximately 100”, and an exact limit gives clients and tests a clear rule. |
| 4 | One lease per request, released as a whole. | It is simpler, and the assignment doesn’t ask for partial release. |
| 5 | A lease lasts 5 minutes, and the suite renews it every minute. | A few renewals can fail without losing the accounts. |
| 6 | A lease is expired at its exact expiry time, even if the cleanup process hasn’t run yet. | The result doesn’t depend on the timing of a background process. |
| 7 | Releasing the same lease twice succeeds and changes nothing. Renewing or releasing after expiry returns 410. | The suite learns that its accounts were no longer reserved for it. |
| 8 | An allocation request can include an idempotency key. The same key with the same content returns the same lease. | A response lost on the network doesn’t take accounts twice. |
| 9 | Inventory replacement is a single operation that ends all old leases immediately. | The old accounts no longer exist. |
| 10 | Invalid new inventory is rejected as a whole. Each replacement has an ID, and one that arrives again does nothing. | A fault or a repeated delivery doesn’t bring down active suites. |
| 11 | Accounts from a crashed suite return to the pool. | The assignment asks for automatic recovery. The risk is that an account may come back in a dirty state. |
| 12 | Data is stored in SQLite. | A restart doesn’t forget who holds what. |

## Functional scenarios

The Source column shows whether a scenario checks a requirement from the assignment or an assumption from the table above.

| ID | Scenario | Expected result | Priority | Source |
| --- | --- | --- | --- | --- |
| F01 | Request one account | One account of the right type is returned, with a lease ID and an expiry time. | P0 | Requirement |
| F02 | Request 100 accounts | Exactly 100 different accounts are returned, all of the right type and from the current inventory. | P0 | Requirement |
| F03 | Request several types | Each type is returned in the exact quantity. | P0 | Requirement |
| F04 | There is one Exclusive account. A holds it and B requests one | B gets 409. After A releases, B gets the account. | P0 | Requirement, assumption 2 |
| F05 | There is one Shared account. A, B and C each request one | All three get it, under three separate leases. | P0 | Requirement |
| F06 | A releases a Shared account that B and C also hold | B’s and C’s leases stay active and can be renewed. | P0 | Requirement |
| F07 | Renew after 4 minutes, check after 6 minutes | The lease is still active and the account is not available to others. | P0 | Assumption 5 |
| F08 | A suite holding 100 accounts of several types crashes | After expiry, all of them can be allocated again with no manual action. | P0 | Requirement, assumption 11 |
| F09 | A and B hold a Shared account, and A crashes | Only A’s lease ends. | P0 | Requirement |
| F10 | Inventory is replaced with no active leases | Only new accounts are allocated. | P0 | Requirement |
| F11 | Inventory is replaced with active Exclusive and Shared leases | All of them end. Renewal returns 410 with the reason “inventory replaced”. | P0 | Requirement, assumption 9 |
| F12 | Check pool status after allocation, release and expiry | The numbers per type (total, allocated, free) are correct at every step. | P1 | API decision |
| F13 | Invalid requests: broken JSON, missing field, quantity that is 0, negative, fractional or text, unknown type, same type twice | Each returns 400 with a clear explanation, and the pool state doesn’t change. | P1 | API decision |
| F14 | An account type has no mode, or an unknown mode, in the configuration | The service doesn’t start and shows a clear error. | P2 | API decision |
| F15 | The example suite uses a fixture, and one of its tests fails | The accounts are released despite the failure. | P1 | Requirement |

## Edge cases

| ID | Scenario | Expected result | Priority | Source |
| --- | --- | --- | --- | --- |
| E01 | 20 parallel requests for the last Exclusive account | One succeeds, 19 get 409, and one active lease is stored. | P0 | Requirement, assumption 2 |
| E02 | There are 100 Exclusive accounts, and two suites request 60 each in parallel | One gets 60, the other gets 409, and 40 stay free. | P0 | Assumption 1 |
| E03 | Request two types when one of them is short | 409, and no account of the other type is taken either. | P0 | Assumption 1 |
| E04 | Request more than the type’s entire inventory | 422 rather than 409, because waiting won’t help. | P1 | Assumption 2 |
| E05 | Request 100, and separately request 101 (one type, and also 60 plus 41 of two types), with enough inventory | 100 succeeds. 101 gets 400 in both cases, and nothing is allocated. | P1 | Assumption 3 |
| E06 | Request 3 Shared accounts | 3 different accounts are returned. If only 2 exist, the response is 422. | P1 | Assumption 2 |
| E07 | Renew one millisecond before expiry, and exactly at expiry | Before: succeeds. Exactly at expiry: 410, and the account is free even if the cleanup process hasn’t run. | P0 | Assumption 6 |
| E08 | A’s lease expires, B gets the account, and then A releases | A gets 410, and B’s lease is unaffected. | P0 | Assumption 7 |
| E09 | A releases, B gets the account, and A releases again | The second call succeeds and doesn’t affect B. | P0 | Assumption 7 |
| E10 | Renew or release a lease that doesn’t exist | 404. | P1 | API decision |
| E11 | The same request is sent twice with the same key, one after the other and in parallel | Both responses contain the same lease, and no extra accounts are taken. | P1 | Assumption 8 |
| E12 | The same key with different content | 422, with no new allocation. | P1 | Assumption 8 |
| E13 | The new inventory contains an account ID that also existed in the old one, and A releases an old lease | A gets 410, and the holder of the new account is unaffected. | P0 | Assumption 9 |
| E14 | New inventory that is empty, has duplicate IDs or has an unknown type | The whole replacement is rejected. The previous inventory and leases stay. | P1 | Assumption 10 |
| E15 | The same inventory replacement arrives twice | The second one does nothing, and leases on the new inventory stay active. | P1 | Assumption 10 |
| E16 | Allocations run in parallel with an inventory replacement | No lease mixes old and new accounts, and no lease on the old inventory is active. | P0 | Requirement, assumption 9 |
| E17 | A lease is lost while a test of the example suite is running | The next renewal gets 410, and the running test stops at once and fails with that reason. | P1 | Requirement |

## Non-functional scenarios

| ID | Area | Scenario | Expected result | Priority |
| --- | --- | --- | --- | --- |
| N01 | Consistency | Hundreds of random operations with a fixed seed | After every operation: an Exclusive account has at most one active lease, no lease is active on old inventory, and the counts are correct. | P1 |
| N02 | Reliability | The service restarts while leases are active | Valid leases are kept and can be renewed. Accounts whose leases expired during the downtime are free. | P1 |
| N03 | Reliability | A deliberate fault in the middle of an allocation, and in the middle of an inventory replacement | The whole operation is rolled back, and the state is the same as before it. | P1 |
| N04 | Performance | An inventory of 5,000 accounts with a few hundred allocated: allocate 100, and replace the whole inventory | Times are measured and reported. Only a generous threshold fails the test, because the assignment sets no target. | P2 |
| N05 | Test stability | Run all the tests 20 times in random order | The same result in every run. | P1 |

## How the tests stay reliable

- **Through the real API:** most tests call a running service with a real SQLite database and no mocks. This checks allocation, storage and expiry together.
- **A controllable clock:** tests move the service’s clock forward instead of waiting 5 minutes.
- **Isolation:** each test gets its own database and inventory.
- **A deliberately small pool:** a client can’t ask for a specific account. To make two suites compete for the same account, the pool holds only one.
- **Proof that the concurrency test catches bugs:** in Node with synchronous SQLite, allocations already run one after another. E01 could therefore pass without proving much. As a one-time check, selecting an account and marking it as taken are deliberately separated, and E01 must then fail.

## What the service can’t guarantee

- **A late suite can still use an account.** It already has the account details. The service can only reject its renewal, and stop an old release from harming the new holder.
- **An active suite can lose its accounts.** If the network is down for more than 5 minutes, the suite looks like one that crashed. Renewing every minute lowers the chance but doesn’t remove it.
- **An account recovered after a crash may be dirty.** The service doesn’t know what is inside the account. In production, quarantine or cleanup before reuse is worth considering.

## What is left out and why

| Topic | Reason |
| --- | --- |
| Account creation, authorization, UI, CI/CD, multiple servers | The assignment explicitly puts them out of scope. |
| One suite releasing another suite’s lease | This is an authorization test. Only a lease ID that doesn’t exist is tested (E10). |
| Changing a type between Exclusive and Shared | The mode is fixed per type in the configuration. |
| Releasing some of the accounts | A lease is released as a whole (assumption 4). |
| A waiting queue for accounts | The request fails immediately and the client retries (assumption 2). |
| Sustained load and thousands of parallel requests | Beyond the scale the assignment defines. |
| Disk failures and long network outages | They need extra infrastructure. N02, N03 and the expiry tests cover most of the risk. |
