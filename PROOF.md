# Proof

Each claim has a command and its real output. Date: 27 December 2026. Branch `gap-proof-4`, final code commit `aead895`.
Machine: i5-12450HX, 12 logical CPUs, 15.7 GiB RAM, Windows 11, Node 24.22.3, Docker 29.10.2. Other work ran on the machine. All data is simulated.

## Tests before and after

| Run | Commit | Result |
|---|---|---|
| `npx vitest run`, before any change | `318e7d8` | 1774 passed, 1 skipped |
| `npx vitest run`, after | `aead895` | 1791 passed, 1 skipped (17 new tests) |
| `npm run test:db` (new, real PostgreSQL) | `aead895` | 19 passed |
| `npx playwright test`, before any change, no database | `318e7d8` | 258 passed, 10 failed, 2 skipped |
| `npx playwright test`, after, with database | `aead895` | 270 passed, 1 failed, 2 skipped |

The failures are not all the same from run to run. The 10 failures before the change did not appear in later runs. The 1 failure after is
`orbMotion.spec.ts` (a frame-rate test of the orb, which this work does not change). Run alone at the same commit: `2 passed`.
An earlier full run at `2c6c20e` had 1 failure in the new history test, which waited 5 s for a cold server. It then passed 9 of 9
(3 repeats), and its wait is now 20 s.

One unit test (`detects multilingual text scripts`) passed its 5 s limit twice when the machine was busy. It took 9 s alone at that time,
and passed in the final run.

Browser tests rewrite screenshots under `docs/evidence` and `docs/verification-screenshots`. I restored them after each run.

## Saved only after consent, one owner per browser, delete really deletes

```
$ npm run test:db
 Test Files  1 passed (1)
      Tests  19 passed (19)
```

The same against the running containers (`npm run up`, then the commands in `DEMO.md`):

```
{"error":"Stay saves history on the server only after you agree."}
{"consented":true}
{"saved":1}
{"available":true,"consented":true,"sessions":[{"id":"demo-1", ... "taskText":"SIMULATED reply to the landlord", ...}]}
1          <- psql: rows with the text
{"deleted":{"sessions":1}}
0          <- psql: rows with the text
```

## No audio is stored

`npm run test:db`, group "no audio is stored": the API refuses `audio` and `audioUrl` fields and sound data in a text field. The test
lists each column that could hold text or bytes, writes `tests/fixtures/audio/smoke-16k.wav` into each one with SQL, and the database
refuses each write with `violates check constraint`.

## No user text in the database log

```
$ docker exec stay-db psql -U stay -d stay -c "insert into feedback (helpful, message) values (true, repeat('SENTINELDB ', 60))"
ERROR:  new row for relation "feedback" violates check constraint "feedback_message_check"
DETAIL:  Failing row contains (1, 2026-12-27, t, SENTINELDB ...      <- the client sees it
$ docker logs stay-db 2>&1 | grep -c SENTINELDB
0                                                                     <- the server log does not
```

## Response time

`npm run up`, then `npm run measure`, image built from commit `b934304` (the API code is the same at `aead895`, apart from browser files).
Full output: [`docs/evidence/history/measure.txt`](docs/evidence/history/measure.txt).

```
load      1 at a time, 20 people, 1040 requests in 37.7 s (28 per second), 0 errors
operation              n    p50 ms   p95 ms   max ms
save one entry        600      14.1    128.9    560.8
read 30 entries       400       8.8     68.8    217.3
delete everything      20       8.2     64.3    123.3
load      10 at a time, 20 people, 1040 requests in 13.8 s (75 per second), 0 errors
save one entry        600     139.3    329.4    723.3
read 30 entries       400      83.6    199.4    259.0
delete everything      20      73.3    232.8    258.1
```

This is one run. It is not a capacity figure and not an AWS figure.

## Accessibility

`npx playwright test historyBackup` runs axe (WCAG 2.0 and 2.1, A and AA, all impact levels) on Settings with the copy off, with the
copy on, and on the open feedback sheet. Result: no violations. Axe does not replace a test with a screen reader.

## Container

`docker compose up -d --build db app`: migration `001_history.sql` applied, `/api/health` 200, `/api/history` reports `"available":true`.
Memory after the start of the test: app 79 MiB of 512, database 30 MiB of 256.

## Terraform (validated, never applied)

```
$ terraform -chdir=infra/aws fmt -check && echo "fmt: ok"
fmt: ok
$ terraform -chdir=infra/aws validate
Success! The configuration is valid.
```

Terraform 1.17.3, AWS provider 6.75.0. No `plan` and no `apply` ran: there is no AWS account in this work.

## Monthly cost

```
$ npm run cost
AWS public price list, region eu-west-2, read 2026-12-27
Fargate vCPU (0.25, always on)       182.5    0.04656        8.50   2026-12-10
Fargate memory (0.5 GB)                365    0.00511        1.87   2026-12-10
Application Load Balancer              730    0.02646       19.32   2026-12-10
Load balancer capacity (1 LCU)         730    0.00840        6.13   2026-12-10
Public IPv4 (2 balancer, 1 task)      2190    0.00500       10.95   2026-12-14
RDS db.t4g.micro PostgreSQL            730    0.01800       13.14   2026-12-18
RDS storage (20 GB gp3)                 20    0.13300        2.66   2026-12-18
TOTAL                                                      62.56
```

## Bugs found and fixed (each had a failing test first)

| Bug | Effect | Commit |
|---|---|---|
| The chat route logged the model's `failed_generation` | The person's words went into the server log, against the privacy page | `536e2df` |
| The client address was the first `X-Forwarded-For` entry | Behind a load balancer, a caller could avoid the rate limit. Now set with `STAY_TRUSTED_PROXY_HOPS` | `536e2df` |
| Supabase restore sent camelCase columns | "Undo" of a delete did not restore the cloud row | `c2cb916` |
| A second check-in on one day was inserted with the same id | The cloud row kept the old values | `c2cb916` |
