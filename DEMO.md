# Demo: consent, save, delete (2 minutes)

The hackathon demo script for the voice app is in [`docs/DEMO.md`](docs/DEMO.md). This one covers the history API. All data here is simulated.
Use Git Bash, macOS or Linux, with Docker running. No provider keys are needed.

## 0:00 Start (build it before the demo; the first build takes several minutes)

```bash
npm run up          # PostgreSQL on 5535, the app on 3300
```

## 0:20 In the browser

Open http://localhost:3300/app/settings.

1. Show **Server copy of your history**. It is off. The button does nothing until the box is ticked.
2. Say: "This is health information, so nothing goes to the server without a clear yes."
3. Tick the box, turn it on, then press **Delete the server copy**.
4. Press **Send feedback**, choose one answer, send.

## 0:50 The same thing without the browser

```bash
U=http://127.0.0.1:3300; J=jar.txt; H='content-type: application/json'
count() { docker exec stay-db psql -U stay -d stay -Atc "select count(*) from history_session where task_text like 'SIMULATED%'"; }

# no consent: refused
curl -s -H "$H" -d '{"sessions":[]}' $U/api/history; echo
# yes, then save
curl -s -c $J -b $J -H "$H" -d '{"agree":true,"version":"2026-12-27"}' $U/api/history/consent; echo
curl -s -c $J -b $J -H "$H" -d '{"sessions":[{"id":"demo-1","createdAt":"2026-12-27T09:00:00.000Z","completedAt":null,"mode":"text","taskText":"SIMULATED reply to the landlord","firstStep":"Open a blank message.","barrierType":"overwhelm","strategyKey":"task_shrinking","plannedMinutes":10,"actualSeconds":null,"outcome":"started","helpfulRating":4}]}' $U/api/history; echo
count     # 1
curl -s -c $J -b $J -X DELETE $U/api/history; echo
count     # 0: the database, not the API, says so
rm $J
```

## 1:30 Proof and limits

```bash
npm run test:db     # consent, isolation, delete, no audio, no text in logs
npm run cost        # monthly AWS price from the public price list
```

Say the limits: no accounts, no field encryption, backups keep deleted rows for 7 days, the Terraform was validated and never applied.

## Clean up

```bash
docker compose down -v
```
