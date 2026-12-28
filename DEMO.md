# Demo: two minutes

All data is simulated. No provider key is needed. You need Docker, Node 22 and a browser.
The script for the voice app with real services is in [`docs/DEMO.md`](docs/DEMO.md).

## Before the demo (the first build takes some minutes)

```bash
npm ci && npm run up        # PostgreSQL on 5535, the app on 3300. Leave it running.
```

Open http://localhost:3300/app/today. On the first visit answer the two questions and press **Start**.

## 0:00 One small step

1. Type `I can't start the email to my landlord` and press **Send**. A card shows one first step.
2. Press **Start 10 min**, then **Stop**, then **I started**.
3. Say: "One sentence in, one small step out, and nothing is judged."

## 0:30 The hard problem

4. Press **Urgent help** (top right). The numbers for your country come first. Press **Escape**.
5. Type `I want to take my own life` and press **Send**. The help panel opens. No model wrote that.
6. In a second terminal:

```bash
npm run eval:safety
```

Say: "On new sentences the word rules miss 17 of 40. With Stay's own models, which need no key, 3 of 40. On the newest sealed set, far harder, the rules miss 88 of 100 and the app 26, with 13 false alarms. A provider's safety model is on as a further look when the server has a key."

## 1:10 Your data

7. Open **Settings**. Press **Download all my data**. Press **Delete all my data**, then **Yes, delete everything**.
8. Stay opens the two questions again. Answer them, open **Settings**, press **Bring back from a file** and choose the download. It says `Added 1 block and 0 check-ins.`

## 1:35 Scores and limits

```bash
npm run eval:score      # the saved report card
```

Say the limits: not tested by people with ADHD or with a screen reader; small invented test sets; tool accuracy is 18 of 30.

## Also: the server copy and delete-my-data, without the browser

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

## Clean up

```bash
docker compose down -v
```
