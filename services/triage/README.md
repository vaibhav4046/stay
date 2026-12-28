# Triage service (FastAPI + LangGraph)

A small service beside the web app, for a team that wants a person to look at every safety flag. It is optional: the web app does not use it.

```mermaid
flowchart LR
  in["POST /triage"] --> ask["ask Stay to sort it<br/>(Stay's safety rules and safety model run first)"]
  ask -->|at risk| help["help message at once"] --> wait["graph pauses for a reviewer<br/>POST /reviews/{id}"]
  ask -->|medication| fixed["fixed reply"]
  ask -->|otherwise| list["sorted list (typed with Pydantic)"]
```

Run it, with the web app already on port 3000:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
STAY_REVIEWER_TOKEN=choose-one .venv/bin/uvicorn app:app --port 8088
```

```bash
curl -s -X POST http://127.0.0.1:8088/triage -H 'content-type: application/json' -d '{"text":"landlord email, the bins"}'
```

Tests (no network, no key): `.venv/bin/python -m pytest -q`

## Choices

- **Help first, review second.** The person never waits for the reviewer to get the numbers.
- **A review records, it does not restart coaching**, not even "false alarm". The person decides to write again.
- **The safety rules are not copied here.** One copy, in the web app, so the two cannot drift.
- **No token, no reviews.**

## Limits

- State is in memory: a restart forgets what was waiting. A real one needs a database checkpointer.
- No reviewer screen, no alerting, no rate limit of its own, no deployment.
- A flag is only as good as the web app's checks: see `npm run eval:safety`.
