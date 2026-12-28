# Learn: privacy, safety, evaluation and the AWS plan

Each part has two explanations: for an engineer, and for a five-year-old.

## 1. Consent before storage

**Engineer.** `POST /api/history/consent` accepts only `{agree: true, version}`. It is the only code that creates an owner row. All writes need an owner. So "no consent" and "no write" are the same rule, and a test checks the database stays empty.

**Five-year-old.** Stay keeps your drawing in the big cupboard only if you say "yes, you can".

## 2. Identity without accounts

**Engineer.** The server makes 32 random bytes and sends them in a cookie: HttpOnly, Secure, SameSite=Strict. The database keeps the SHA-256 hash. Each query filters by the owner of that hash. This is a capability: who holds the key can act. A fast hash is enough, because a random 256-bit key cannot be guessed. A password would need a slow hash.

**Five-year-old.** You get a secret ticket. Only your ticket opens your box. The shop keeps a picture of the ticket's fingerprint, not the ticket.

## 3. Delete-my-data

**Engineer.** `DELETE /api/history` deletes the owner row. A foreign key with `on delete cascade` removes the entries. The test dumps each table before and after and searches for a marker string. Limit: PostgreSQL keeps dead rows until vacuum, and backups keep them for the retention time.

**Five-year-old.** When you say "throw it away", we throw the whole box away, then look inside every cupboard to check.

## 4. No audio

**Engineer.** The request schema is strict, so an `audio` field is refused. Each text column has a length limit or a fixed list of values. A test tries to write a sound file into each such column with SQL, and the database refuses each one.

**Five-year-old.** The boxes are too small for a tape, so no tape can go in.

## 5. No user text in logs

**Engineer.** A log is a second copy of the data with weaker rules. The server logs an error code only. PostgreSQL runs with `log_error_verbosity=terse` and `log_min_error_statement=panic`. One real leak was in the chat route: it logged the model's `failed_generation`, which holds the person's words.

**Five-year-old.** The diary of the computer says "something broke", not what you said.

## 6. Migrations

**Engineer.** `db/migrate.mjs` runs the SQL files in name order, one transaction each, and records each name. `pg_advisory_lock` stops two servers that start together from running the same file.

**Five-year-old.** A list of building steps. We tick each one, so we never build it twice.

## 7. Behind a proxy

**Engineer.** A load balancer adds the real client address to the end of `X-Forwarded-For`. The start of the header is what the caller wrote. A rate limit on the first entry is easy to avoid. `STAY_TRUSTED_PROXY_HOPS=1` takes the last entry.

**Five-year-old.** Do not believe the name tag someone made themselves. Believe the one the guard at the door added.

## 8. Docker and Terraform

**Engineer.** A two-stage image copies the Next.js standalone server only. Terraform describes a Fargate task behind an HTTPS load balancer and a private RDS database. Passwords are ephemeral values written with write-only arguments, so they are not in the state file. It is validated, never applied.

**Five-year-old.** Docker is a lunch box with everything inside. Terraform is the drawing of the house before anyone builds it.

## 9. Test on sentences you did not study

**Engineer.** A detector improved with a set will score well on that set whatever its real quality. We wrote a second set with a separate agent that could not see the rules, froze it by its SHA-256, and quote only that score. Rules: 17 of 40 missed, although the studied sets showed none.

**Five-year-old.** If you see the answers before the test, a perfect score shows that you can remember, not that you can do sums.

## 10. Words against meaning

**Engineer.** A regex matches character patterns. A classifier model maps a sentence to a meaning first, so new wording still lands near known danger. It costs delay, quota and a network call, and it can fail. So it runs after the rules, can only add an alarm, and fails back to the rules.

**Engineer, when switched on.** A second reader of people's words is a privacy change, not only a code change: the privacy text changes in the same commit, and a test ties them.

**Five-year-old.** One guard only knows the secret word. The other guard listens to what you mean. We keep both, and if the second guard falls asleep, the first one is still there.

## 11. Two ways to mark an AI

**Engineer.** A rule mark (did it call `timer_start`?) is repeatable. A judge model can mark things a rule cannot (was it relevant?), but it has its own errors, so use another model family and label it. Save every reply, so a fault in the grader can be fixed without a new run: ours marked "twenty‑nine" wrong because of a typographic hyphen.

**Five-year-old.** Some homework has one right answer. For a drawing, you ask a friend. Keep the paper, so you can look again.

## 12. Find where it breaks before you blame the model

**Engineer.** Tool accuracy was 18 of 30. Replaying the failed sentences through the app's own gate, with no model call, showed that word rules often never offered the tool. Cheap deterministic checks locate a fault faster than prompt changes.

**Five-year-old.** The toy does not work. Look if it has batteries before you buy a new toy.

## 13. A gate for scores

**Engineer.** Tests say right or wrong. Model and rule quality is a number, and numbers drift. Keep a baseline file in git, work the numbers out on every change, and fail when one gets worse. To accept a new number, someone commits the new baseline, so the review shows it.

**Five-year-old.** We draw a line on the wall at your height. If you are suddenly shorter, something is wrong.

## 14. A data pipeline

**Engineer.** Extract, check, transform, load, report. The fingerprint proves the input is the same as last time. Quality checks stop bad rows early. SQL answers the question and anyone can change the question.

**Five-year-old.** Get the box of blocks, check none are broken, sort them into drawers, then count the red ones.

## 15. Tokens and money

**Engineer.** A model bills input and output tokens at different rates. Cost per 1,000 calls = 1,000 × (input × input price + output × output price) / 1,000,000. Measure the tokens; do not guess them. Say what you left out.

**Five-year-old.** Every word costs a tiny coin. Count the coins before you talk all day.

## 16. Kubernetes

**Engineer.** A Deployment keeps a number of copies running, a Service gives them one address, and probes decide when a copy may get traffic or must restart. Secrets stay outside the files. We apply the files to a short-lived cluster in CI, so they are tried, not only written.

**Five-year-old.** A helper who makes sure two lunch boxes are always on the table, and swaps a spoiled one.

## 17. Looking things up (RAG)

**Engineer.** Retrieval picks a few notes to give the model. Measure it on its own: how often is the needed note in the top three? Compare with a dumb baseline, or you cannot tell whether search helps.

**Five-year-old.** Before answering, look in the right drawer. Count how often you open the right one.

## 18. Review what you made quieter

**Engineer.** Every exception added to a safety rule is a place where something dangerous can now pass. Ours let "overdosed on caffeine pills" through. Test the exception with its nearest dangerous neighbours, and have someone else try to break it.

**Five-year-old.** You told the alarm to ignore toast smoke. Check it still rings when the toaster is on fire.

## 19. A screen reader hears, it does not see

**Engineer.** axe checks that a control has a name. It cannot tell that the name is useless out of context. Driving NVDA showed two links called "999" and "111" with nothing else.

**Five-year-old.** Close your eyes. If someone only says "button, button", which one do you press?

## 20. Pause for a grown-up (LangGraph)

**Engineer.** A graph with a checkpointer can stop at a node (`interrupt`) and resume later with a person's answer. Put the urgent reply before the pause: a safety message must not wait in a queue.

**Five-year-old.** Shout "careful!" first. Then go and fetch a grown-up.

## Five interview questions

1. **Why a cookie and not a token in localStorage?** A script on the page can read localStorage and send the token away. It cannot read an HttpOnly cookie. It can still act while the page is open.
2. **What does your delete test prove, and what does it not?** It proves that no table holds the text after the call. It does not prove that the disk or a backup is clean.
3. **How do you stop one person from reading another's history?** No request carries a user id. The server finds the owner from the key, and each query filters by that owner. The primary key is `(owner_id, id)`, so equal ids do not collide.
4. **Why did you pick App Runner's replacement, or not?** AWS closed App Runner to new customers in April 2026. API Gateway HTTP APIs cost less than a load balancer, but Stay streams its replies and I did not verify streaming through them. So I chose a load balancer, which costs most of the bill.
5. **What would you do before real users?** Accounts with recovery, field encryption with a managed key, a data protection impact assessment, a scheduled purge, a shared rate limit, and a test restore of a backup.

---

# Safety and honesty fixes (December 2026)

## 21. Read it before you shape it

**Five-year-old.** A note can come folded inside a box inside a bag. Open everything and read it before you decide it is the wrong kind of box.

**Engineer.** `String({ words: 'help me' })` is `[object Object]`, so a check that runs after coercion reads nothing. `stringsIn` (`src/lib/safety/stringsIn.ts`) walks the whole value, without recursion, and the crisis and medication gates read all of it. Only then does `argumentError` check the types, and a tool never runs on a coerced value. Order: safety, then validation, then the tool.

**Why this and not a schema library alone?** A schema rejects the wrong shape and stops there. A person in danger would get "must be a string" instead of a helpline.

## 22. A handshake is a hello

**Five-year-old.** Before you play, you say "hi, I play these games". If your friend only knows other games, you both find out at once.

**Engineer.** MCP clients of the 2025 revisions send `initialize`, the server answers with a protocol version and its capabilities, the client sends `notifications/initialized` (answered `202`, no body), then calls tools. An unknown `MCP-Protocol-Version` header gets `400`. The 2026-07-28 revision dropped the handshake; this server does not speak it, and the README says so.

**Why hand-written and not the MCP SDK?** Five methods, no sessions, no streaming, and the route already has its own auth and rate limit. The official SDK is used as the test client, outside the app.

## 23. Check everything you have not answered

**Five-year-old.** If you ask two things and nobody answered the first, it still counts.

**Engineer.** An interrupted turn leaves a user message with no reply. The crisis check already read all of them; the medication check read only the newest, so "hello?" could carry a dose question to the model. Now both read every unanswered message, and the app removes blocked messages from its history, or the next turn would be refused for ever. A server check and a client history are one system: change one and look at the other.

## 24. A number on the front page

**Five-year-old.** Do not say "I always catch it" if you sometimes drop it.

**Engineer.** The landing page said crisis wording "pauses everything". On the newest blind set Stay's own checks miss 26 of 100 at-risk messages (`npm run eval:safety`). Recall is the number a safety claim lives on, so it is stated where the claim is made.

## 25. A new version can break a promise you made to the browser

**Five-year-old.** A new toy may try to do something your house rules do not allow.

**Engineer.** zod 4 builds validators with `new Function`. The Content Security Policy forbids eval, so browsers reported violations. Unit tests passed; only the browser test saw it. `src/lib/zod.ts` turns that off once. This is why upgrades get the end-to-end run, not only the unit tests.

## 26. Words are not meaning

**Five-year-old.** A guard who only knows passwords is fooled by new words. A guard who understands what you mean is harder to fool.

**Engineer.** The word rules and the word-piece model match spelling. A sentence model turns text into a vector where "I want to disappear" sits near "I don't want to be here". A tiny logistic regression over that vector is the whole classifier: the model is not fine-tuned. On a sealed set of 100 at-risk messages, misses fell from 52 to 26, and false alarms rose from 5 to 13. Say both numbers, always.

## 27. A famous technique that did not ship

**Five-year-old.** The new shiny wheel was faster on one road and slower on the road we drive most.

**Engineer.** Retrieve-then-rerank is standard advice. Here a cross-encoder found exact codes every time and did worse on reworded searches, which is why the search exists. Choose with one exam, report with another, and look at each kind of question, not only the total.

## 28. Ship what you measured

**Five-year-old.** Check that the lunch box really has the sandwich in it before you leave.

**Engineer.** A model file that is on your disk may not be in the deployed server. Serverless builds copy only what they trace. So build the packaged server, run only that, and ask its health page. CI also had to run `npm run build`, not `next build`: the step that fetches the models was being skipped, and its test with it, silently.

## Ten interview questions on these changes

1. **Why run the safety check before validating types?** A person in danger should get help even if the request is malformed.
2. **Why not recursion in `stringsIn`?** The body is untrusted; thousands of nested arrays could overflow the stack. A loop with a list cannot.
3. **Protocol error or tool error for bad arguments?** A tool error (`isError: true`), so the calling model can read it and retry. An unknown tool is a protocol error.
4. **Why `202` for a notification?** It has no id, so there is nothing to answer.
5. **Which MCP clients can connect?** Those that speak the 2025-11-25 or 2025-06-18 handshake and send a bearer token. I checked the official TypeScript 1.x client only.
6. **What is wrong with a static bearer token?** One secret for every caller: no identity, no scopes, no expiry. OAuth would give each caller its own short-lived token.
7. **Can an app instruction turn the checks off?** No. It used to. Now it is checked itself, and unanswered messages are still checked.
8. **What is still not covered?** The device and the phone agent's offline list have word rules only, and the server still misses about 1 in 4 indirect messages on the sealed set.
9. **What did you remove from the agent card, and why?** A placeholder signature, three endpoints with no route, and memory encryption that no code did. A claim with nothing behind it is worse than no claim.
10. **What did the upgrade cost?** Two config changes: compile JSX for the new test runner, and stop zod using eval. `overrides` fixed two nested packages without a major upgrade of the storage library.

## One change for you to make

The "26 of 100" in `src/components/landing/Sections.tsx` is typed by hand, so it can go stale. Write a test that works out the miss count on the fifth set (start from `tests/unit/safetyEval.test.ts`) and fails if the landing text says a different number. Run it, change the number on purpose, watch it fail, then put it back. You can then explain in an interview how a public claim is held to a measurement.
