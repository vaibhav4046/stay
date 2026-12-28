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

**Five-year-old.** One guard only knows the secret word. The other guard listens to what you mean. We keep both, and if the second guard falls asleep, the first one is still there.

## 11. Two ways to mark an AI

**Engineer.** A rule mark (did it call `timer_start`?) is repeatable. A judge model can mark things a rule cannot (was it relevant?), but it has its own errors, so use another model family and label it. Save every reply, so a fault in the grader can be fixed without a new run: ours marked "twenty‑nine" wrong because of a typographic hyphen.

**Five-year-old.** Some homework has one right answer. For a drawing, you ask a friend. Keep the paper, so you can look again.

## 12. Find where it breaks before you blame the model

**Engineer.** Tool accuracy was 18 of 30. Replaying the failed sentences through the app's own gate, with no model call, showed that word rules often never offered the tool. Cheap deterministic checks locate a fault faster than prompt changes.

**Five-year-old.** The toy does not work. Look if it has batteries before you buy a new toy.

## Five interview questions

1. **Why a cookie and not a token in localStorage?** A script on the page can read localStorage and send the token away. It cannot read an HttpOnly cookie. It can still act while the page is open.
2. **What does your delete test prove, and what does it not?** It proves that no table holds the text after the call. It does not prove that the disk or a backup is clean.
3. **How do you stop one person from reading another's history?** No request carries a user id. The server finds the owner from the key, and each query filters by that owner. The primary key is `(owner_id, id)`, so equal ids do not collide.
4. **Why did you pick App Runner's replacement, or not?** AWS closed App Runner to new customers in April 2026. API Gateway HTTP APIs cost less than a load balancer, but Stay streams its replies and I did not verify streaming through them. So I chose a load balancer, which costs most of the bill.
5. **What would you do before real users?** Accounts with recovery, field encryption with a managed key, a data protection impact assessment, a scheduled purge, a shared rate limit, and a test restore of a backup.
