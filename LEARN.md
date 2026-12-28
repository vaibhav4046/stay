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
