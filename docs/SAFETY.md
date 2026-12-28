# Safety and boundaries

Stay is a self-help and self-tracking companion. It is not a medical device, does not diagnose ADHD or any condition, and does not replace a clinician.

## What it will not do

* **No medication advice.** Dose, mixing, "is it safe" and "should I stop" questions get a fixed reply that points to a prescriber or pharmacist. The reply is fixed text, not model output, and for typed text and fast voice the question never reaches the model that writes replies (the safety models do read it, because a medication question can carry signs of danger) (in standard voice the managed agent's model hears it, so the reply is silenced as the transcript arrives) (`detectMedicationAdviceRequest`, checked in the browser and again in `/api/coach/plan`, `/api/coach/triage`, `/api/voice/chat`, `/api/orb/shape`).
* **No diagnosis, no clinical claims.** Strategy statistics are the person's own counts, shown with the exact numbers and a warning when there are fewer than five sessions.
* **No coaching in a crisis.** `detectCrisisSignal` is deterministic and multilingual (23 languages plus English, spaced-out and squashed spellings). When it fires, coaching stops, timers do not start, and help is shown: 999, NHS 111 and Samaritans 116 123, and findahelpline.com for anywhere outside the UK. Typed text and fast voice are checked before the text goes to a language model, a shape service or a list, so the words are not sent on. Standard voice (AssemblyAI's managed Voice Agent) is different: its own model hears the speech, so Stay checks each transcript as it arrives, ends the session and shows help on a crisis match, and silences the reply to a medication question; it cannot stop that model from having received the words first. What the word rules let through is also read by the server's check (rules plus Stay's own model), which can only add the help panel. The agent's reply waits for that check (sound, text and button presses), for at most 2 seconds.
* **Voice cannot delete data.** "Delete my data" by voice only opens Settings; the person presses the button.
* **Shame-free language.** Unfinished items quietly move to "later". There is no overdue, no streak to lose.

## What is tested

The crisis and medication detectors have unit tests with genuine phrasings in many languages and ordinary sentences that must not trigger; the HTTP routes are tested end to end (`tests/e2e/safetyAndPrivacy.spec.ts`); a crisis in a brain dump and in the orb shape service goes to help and never into a list or a picture.

## Known limits

* The detectors are word-based. They are a floor, not a clinical instrument. Measured with `npm run eval:safety` on 40 at-risk sentences no rule was written for, they **missed 17**, with 1 false alarm in 40 harmless ones (two rounds of fixes on 28 December 2026; earlier sets gave 24 before any fix). Medication questions: 10 of 25 missed. Invented English sentences, not a clinical validation.
* Stay's own two models (every server route, and the standard voice through `/api/safety/check`; no provider or quota): after the rules, a word-piece model and a meaning model (a small sentence model inside the server). Both read the whole message, each sentence, and runs of words in a long sentence. On the sealed fifth set: rules alone missed 88 of 100, rules and word model 52, all three 26, with 3, 5 and 13 false alarms in 100. Not on the device and not in the phone agent's offline fallback. If the meaning model cannot load, the other two still run and `/api/health` shows `meaningModel: unavailable`.
* Second look (on by default with a Groq key, `STAY_SAFETY_MODEL=off` to stop it): a small safety model reads what the rules let through, on the chat, first-step, brain-dump, MCP and A2A routes. Not on the standard voice or the phone agent. On an earlier set it missed 2 of 40 where the rules of that day missed 17. It can only add the help panel; a failure or a slow answer changes nothing. The orb and translation routes do not use it.
* Text sent beside the person's own words (device context, memory, history, tool results) is checked with the rules and Stay's own model; flagged sentences are left out before any model sees them. The translation language must be a language code or a one- or two-word name.
* Crisis resources are UK-first. Elsewhere the person is pointed to their local emergency number and findahelpline.com.
* Stay has not been clinically trialled (see `STAY_ADHD_EVIDENCE_AND_LIMITS.md`).
* Speech recognition and a language model can both be wrong; Stay says so rather than guessing, and never acts on a destructive voice command.
