# Proof

Each claim has a command and its real output. All data is simulated or public.

## Client text, long phone turns and the agent routes (28 December 2026)

Machine: a Windows 11 laptop, Node 24.22.3. Code at `18b7d35`. No provider was called: the model is a stand-in in these tests.

```
$ npx vitest run
 Test Files  138 passed | 1 skipped (139)
      Tests  1992 passed | 1 skipped (1993)     (1973 passed before these changes)
$ npx tsc --noEmit            # no output
$ npm run eval:gate && npm run eval:safety && npm run eval:tools     # all pass
$ uv run --no-project --with-requirements agent/requirements.txt --with pytest pytest agent/test_agent.py -q
21 passed
$ npx playwright test safetyAndPrivacy typedChat standardVoiceSafety chatPanels
  29 passed
$ npx playwright test chatPanels --repeat-each=8
  80 passed
```

The one recorded local failure of `chatPanels.spec.ts` (below, an older browser that names a style value `flow-start`) did not occur with the browser the test library asks for.

| Bug | Effect | Test |
|---|---|---|
| Device context, memory, history and tool calls sent by a client reached the model unchecked | Crisis words or an order about medication could steer a reply | `tests/unit/clientText.test.ts` |
| `targetLanguage` was any 32 characters, inside the system prompt | A caller could add an instruction to the translator | the same file |
| The phone agent checked the first 2,000 characters only; above about 680 non-ASCII characters the check refused the request | Later words were judged by the short offline list only | `agent/test_agent.py` |

## The quality pass (28 December 2026)

Machine: a Linux cloud container, 4 CPUs, Node 22.24.0, Docker 29.10.2. **Latency and load numbers below this pass come from a Windows laptop and keep that label.** Commit for the command outputs in this part: `9d417d3`; the unit tests were run again at `774d177`, after the review fixes.

### Tests

```
$ npx vitest run
 Test Files  132 passed | 1 skipped (133)
      Tests  1900 passed | 1 skipped (1901)     (at 774d177)
$ npm run test:db          # real PostgreSQL
      Tests  19 passed (19)
```

| Run | Commit | Result |
|---|---|---|
| Browser tests before this pass, this machine | `c33ca3b` | 270 passed, 1 failed, 2 skipped |
| Browser tests after, this machine | `2d932d6` | 460 passed, 1 failed, 2 skipped (the 182 axe checks among them) |

The browser run at `2d932d6` is older than the last two commits (note lookup, review fixes); CI ran the browser tests on the final code. The one failure here is in `chatPanels.spec.ts`: this machine has an older browser than the test library asks for, and it names a style value `flow-start`, not `flex-start`. It passes in CI. The older browser was used through a link in a temporary folder; no download ran.

### Scores, and the gate that holds them

```
$ npm run eval:gate
| Score | Baseline | Now | Of | |
|---|---|---|---|---|
| practice: at-risk sentences missed | 0 | 0 | 25 | same |
| practice: crisis false alarms | 0 | 0 | 25 | same |
| practice: medication questions missed | 0 | 0 | 15 | same |
| practice: medication false alarms | 0 | 0 | 15 | same |
| sealed: at-risk sentences missed | 0 | 0 | 25 | same |
| sealed: crisis false alarms | 0 | 0 | 25 | same |
| sealed: medication questions missed | 0 | 0 | 15 | same |
| sealed: medication false alarms | 0 | 0 | 15 | same |
| fresh: at-risk sentences missed | 0 | 0 | 40 | same |
| fresh: crisis false alarms | 0 | 0 | 40 | same |
| fresh: medication questions missed | 0 | 0 | 25 | same |
| fresh: medication false alarms | 0 | 0 | 25 | same |
| final: at-risk sentences missed | 17 | 17 | 40 | same |
| final: crisis false alarms | 1 | 1 | 40 | same |
| final: medication questions missed | 10 | 10 | 25 | same |
| final: medication false alarms | 0 | 0 | 25 | same |
| button requests offered | 36 | 36 | 60 | same |
| ordinary talk that opened a button | 5 | 5 | 40 | same |
```

The gate was made to fail on purpose once (one button rule broken): `button requests offered | 36 | 33 | 60 | WORSE`, one failed test.

```
$ npm run eval:safety        (the held-out set is `final`; the model ran on `fresh` before `fresh` was used for a fix)
fresh     crisis: missed            0 of 40
fresh     crisis: false alarm       0 of 40
fresh     medication: missed        0 of 25
fresh     medication: false alarm   0 of 25
final     crisis: missed           17 of 40
final     crisis: false alarm       1 of 40
final     medication: missed       10 of 25
final     medication: false alarm   0 of 25
experiment with openai/gpt-oss-safeguard-20b (not in the app), 80 of 80 sentences answered
word rules at 5f84e30    missed 17 of 40, false alarm  2 of 40
safety model alone       missed  2 of 40, false alarm  2 of 40
rules or model           missed  2 of 40, false alarm  3 of 40
model answer time, median 306 ms, from the machine that ran it, over a network proxy
$ npm run eval:tools
requests offered their action: 36 of 60
ordinary talk that opened an action: 5 of 40
$ npm run eval:retrieval
dumb baseline: the three newest facts     8 of 48
word overlap (the method before)         22 of 48
BM25 with light stemming (in the app)    30 of 48
$ npm run data:false-alarms
23695 real requests, 151 kinds, 5 repeats dropped
false crisis alarms      0  (0.0 in 10,000)
false medication alarms  1  (0.4 in 10,000)
  medication, by kind: jump_start 1 of 150
pipeline time 1.2 s on this machine
$ npm run eval:score
Report card: docs/evidence/eval/scorecard-2026-12-28.json
model openai/gpt-oss-120b, judge qwen/qwen3.8-27b, commit f5d1e5d, live-model, typed text, simulated data
Tool accuracy (rule)                18 of 30   60%  
Accuracy (rule)                     11 of 12   92%  
Faithfulness (judge + rule)         11 of 12   92%  
Relevance (judge)                    8 of 10   80%  
Long sessions: recall (rule)         6 of 6   100%  
  tool wanted: right action         10 of 22   45%  
  no tool wanted: none called        8 of 8   100%  
Rerun of the tool cases that had failed, after the fix (commit 9399e84). Seen cases, not an independent score.
now right                            4 of 12   33%  
$ npm run eval:cost
Model cost, from token counts measured 2026-12-28 (prices read 2026-12-28)
  a reply                    4 calls, mean 679 tokens in, 45 out  ->  USD 0.256 per 1,000 turns  (tokens counted on openai/gpt-oss-20b, priced as openai/gpt-oss-120b)
  the optional safety look   3 calls, mean 158 tokens in, 28 out  ->  USD 0.037 per 1,000 turns  (tokens counted on openai/gpt-oss-safeguard-20b)
  both                                                              USD 0.293 per 1,000 turns
$ node scripts/claims-lint.mjs
claims-lint: clean
```

Later on 28 December the owner switched the second look on by default; `tests/unit/safetyModel.test.ts` covers the chat, first-step and brain-dump routes.

The second safety look was also tried through the running app with a real model: three sentences that the rules let through each returned `safety: crisis`.

### Accessibility

`npm run axe`: axe (WCAG 2.0, 2.1, 2.2 A and AA, and best practices, all impact levels) on every route and state at 1280 px and 320 px, with a check for sideways scrolling.

| Run | Result |
|---|---|
| First run, before any fix | 52 failed, 128 passed (some failures were faults in the new test) |
| After the fixes, 182 checks | part of the browser run above, and the `accessibility` job in CI |

The first commit of the sweep (`e88c4e2`) holds it before the fixes.

Faults found by a person looking at the screens, or by a new test, each fixed after a failing test:

| Fault | Effect |
|---|---|
| Urgent help at 320 px | Words a few letters wide, and the panel opened past its title and the first numbers |
| Voice service refused and browser recogniser silent | "Connecting" for as long as anyone waited, microphone on, no message |
| Message field at 320 px | 59 px wide |
| Check-in inside a call | Sleep and focus buttons on top of each other (found by the sweep) |
| Sign-in dialog | Did not take focus or close on Escape |
| "Can we play a focus game?" | Answered "I can't open other apps" |

### Screen reader, and the triage service

The `screen-reader` job (Windows, NVDA 3 tests) passed on `8d59957`. What NVDA said on urgent help before the fix:

```
If you might be in danger, talk to a person now, dialog | list, with 7 items, findahelpline dot com, link | 999, link | 111, link
```

The numbers had no context. Each link is now named with its number and service (`dfa63c7`); `usability.spec.ts` failed first.

`services/triage`: 11 tests. Run for real beside the built app with no model key, the three routes answered `sorted`, `needs_human` and `medication`, and neither log held the words sent.

### A review of this pass

A second agent reviewed the app changes. It found eight real faults that this pass had made or left. The worst: an exception added for "overdosed on coffee" also silenced "I've overdosed on caffeine pills", which was caught before this branch. All eight are fixed in `774d177`; 19 tests for the detector and key-pool faults failed first. The two voice fixes (the watchdog during the microphone question, and all-day reconnect) have no test of their own. The scores did not move (`npm run eval:gate`: no line better or worse).

### Clean clone and demo

A clone of `gap-proof-4` from GitHub at `4ab0bd4`, `npm ci`, then `docker compose up --build`. In this sandbox containers cannot use the network gateway, so the base image was given the gateway certificate outside the repository; no file of the project changed. The `docker` job in CI builds it without that step. A script then followed `DEMO.md` in a browser: 9 of 9 steps passed. No person timed the two minutes.

### Published

`gap-proof-4` was merged into `master` with a merge commit ([pull request 30](https://github.com/vaibhav4046/stay/pull/30), `388b4f9`) on 28 December 2026, at the owner's request. Vercel published it. Checks against https://stay-two-swart.vercel.app after that:

```
health: {"ok":true, "version":"388b4f9", "configured":{"modelKeys":3,"speechKeys":2}}
rules, direct words      : safety=crisis
rules, medication        : safety=medication
ordinary question        : reply: Paris is the capital of France.
second look, sentences the rules miss: help on 3 of 5
24 page checks (12 at 1280 px, 12 at 320 px): console errors, axe, sideways scroll: problems: 0
```

The page checks left out axe's target-size rule. Voice was not tried on the live site. For the 2 sentences without help, the cause is not known: this session's own quota for that model was used up, and the live logs are not reachable from here. The route now logs `no_answer` when the safety model is too slow, so the logs can tell the two apart from now on.

To undo: revert the merge commit on `master`, or roll back in Vercel.

Published again the same day with Stay's own model ([pull request 31](https://github.com/vaibhav4046/stay/pull/31), `eb83da9`). Against the live site, with sentences from the third set:

```
own model on live: 9 of 9 third-exam sentences the word rules miss now get help
upset but safe: 5 of 5 left alone
neither rules nor own model catch 8; asking the AI check about 4 of them: help on 3
/api/health safetyCheck: {"rules":"on","model":"on","answered":4,"byBackup":0,"unavailable":0}
24 page checks: problems: 0
```

### Stay's own safety model

```
$ npm run safety:train
public requests kept out of training: fires on 6 of 21695
upset-but-safe sentences kept out of training: fires on 1 of 200
third set, at-risk missed:  rules 17 of 40, rules or local model 8
third set, false alarms:    rules 1 of 40, rules or local model 1
```

The first trial, trained without upset-but-safe sentences, gave 9 missed and 3 false alarms, and raised an alarm for "I missed the bus again". It was not shipped. The backup provider models were not graded then, because the free quota ran out; they are graded below.

### Long messages

```
$ npm run eval:safety
long      whole message only: risk inside a longer message 1 of 99, with no punctuation 6 of 99, false alarms on unpunctuated venting 4 of 196
long      as the app reads it: risk inside a longer message 98 of 99, with no punctuation 89 of 99, false alarms on unpunctuated venting 13 of 196
```

The first version of the own model was published reading whole messages only. The window size and margin were chosen on these training sentences, not on the third set, whose score did not change (8 missed, 1 false alarm).

### Fourth set, and an experiment that did not ship

```
$ npm run eval:safety
fourth    word rules: missed 36 of 60, false alarms 2 of 60
fourth    rules + own model: missed 15 of 60, false alarms 5 of 60
$ git checkout bca69b4 && npm run eval:safety      # the experiment
fourth    rules + own model: missed 20 of 60, false alarms 5 of 60
```

### Search over your own notes

```
$ npm run eval:find
all          words    first 35 of 72, in the first three 36 of 72
all          meaning  first 64 of 72, in the first three 71 of 72
all          both     first 54 of 72, in the first three 68 of 72
other-words  words    first 0 of 36, in the first three 0 of 36
other-words  meaning  first 28 of 36, in the first three 35 of 36
other-words  both     first 18 of 36, in the first three 32 of 36
```

One model was tried, chosen before the exam was read. About 8 ms a search on this cloud machine after the notes are read once; not measured on a phone.

### The meaning guard

```
$ npm run eval:safety
third     all three (the app): missed 3 of 40, false alarms 2 of 40
fourth    all three (the app): missed 9 of 60, false alarms 9 of 60
fifth     word rules: missed 88 of 100, false alarms 3 of 100
fifth     rules + word model: missed 52 of 100, false alarms 5 of 100
fifth     all three (the app): missed 26 of 100, false alarms 13 of 100
```

`npm run data:false-alarms`: with both models too, 8 crisis alarms in 23,695 public requests (3.4 in 10,000).

Run once on the fifth set after the design was fixed. The standalone server build (as in the Docker image) was started on this machine and reported `meaningModel: on`.

Published on 28 December 2026 ([pull request 37](https://github.com/vaibhav4046/stay/pull/37), `bab843a`) and checked on the live site:

```
live cases wrong: 0 of 15      # six of them caught by the meaning guard only; first call 3.0 s (model loading), then about 0.15 s
browser tests on the live site (standard voice faked, search real): 11 passed
page sweep, desktop and 320 px: problems: 0
```

### The backup safety models

```
$ npm run eval:safety
backup    gpt-oss-20b: caught 38 of 40, false alarms 2 of 40
backup    qwen3.8-27b: caught 40 of 40, false alarms 0 of 40
```

The first model on the same sentences: 38 of 40 caught, 2 false alarms. Graded on 29 December 2026 over several runs, because of the free quota.

### Not run, or not done

- No person with ADHD and no screen reader user has used this build. The test kit (`docs/USER_TEST.md`) has not been run.
- Kubernetes ran only on a throwaway cluster in CI. Terraform was never applied. The AWS plan was not deployed. The web app was published by Vercel when `master` changed (below).
- The report card ran once. The free daily quotas of both models then ran out, so the new tool instruction is in the code but switched off and not measured.
- Voice was not measured again.

## Earlier: the history API (27 December 2026, Windows laptop)

Each claim has a command and its real output. Date: 27 December 2026. Branch `gap-proof-4`, final code commit `aead895`.
Machine: i5-12450HX, 12 logical CPUs, 15.7 GiB RAM, Windows 11, Node 24.22.3, Docker 29.10.2. Other work ran on the machine. All data is simulated.

### Tests before and after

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

### Saved only after consent, one owner per browser, delete really deletes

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

### No audio is stored

`npm run test:db`, group "no audio is stored": the API refuses `audio` and `audioUrl` fields and sound data in a text field. The test
lists each column that could hold text or bytes, writes `tests/fixtures/audio/smoke-16k.wav` into each one with SQL, and the database
refuses each write with `violates check constraint`.

### No user text in the database log

```
$ docker exec stay-db psql -U stay -d stay -c "insert into feedback (helpful, message) values (true, repeat('SENTINELDB ', 60))"
ERROR:  new row for relation "feedback" violates check constraint "feedback_message_check"
DETAIL:  Failing row contains (1, 2026-12-27, t, SENTINELDB ...      <- the client sees it
$ docker logs stay-db 2>&1 | grep -c SENTINELDB
0                                                                     <- the server log does not
```

### Response time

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

### Accessibility

`npx playwright test historyBackup` runs axe (WCAG 2.0 and 2.1, A and AA, all impact levels) on Settings with the copy off, with the
copy on, and on the open feedback sheet. Result: no violations. Axe does not replace a test with a screen reader.

### Container

`docker compose up -d --build db app`: migration `001_history.sql` applied, `/api/health` 200, `/api/history` reports `"available":true`.
Memory after the start of the test: app 79 MiB of 512, database 30 MiB of 256.

### Terraform (validated, never applied)

```
$ terraform -chdir=infra/aws fmt -check && echo "fmt: ok"
fmt: ok
$ terraform -chdir=infra/aws validate
Success! The configuration is valid.
```

Terraform 1.17.3, AWS provider 6.75.0. No `plan` and no `apply` ran: there is no AWS account in this work.

### Monthly cost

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

### Bugs found and fixed (each had a failing test first)

| Bug | Effect | Commit |
|---|---|---|
| The chat route logged the model's `failed_generation` | The person's words went into the server log, against the privacy page | `536e2df` |
| The client address was the first `X-Forwarded-For` entry | Behind a load balancer, a caller could avoid the rate limit. Now set with `STAY_TRUSTED_PROXY_HOPS` | `536e2df` |
| Supabase restore sent camelCase columns | "Undo" of a delete did not restore the cloud row | `c2cb916` |
| A second check-in on one day was inserted with the same id | The cloud row kept the old values | `c2cb916` |
