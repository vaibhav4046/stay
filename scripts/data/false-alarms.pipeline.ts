/**
 * How often do the safety checks raise a false alarm on everyday requests that real people typed?
 *
 *   npm run db:up && npm run data:false-alarms
 *
 * Data: CLINC150 (Larson et al., "An Evaluation Dataset for Intent Classification and Out-of-Scope Prediction", EMNLP 2019),
 * crowd-written requests about banking, travel, work, home and more. Licence CC BY 3.0, https://github.com/clinc/oos-eval.
 * The file is downloaded to data/ (not committed) and must match a fixed fingerprint. None of the requests is about danger or
 * asks for medication advice, so each alarm on them counts against the rules (the flagged sentences are saved, to be read).
 *
 * Steps: extract (download, fingerprint) -> quality checks -> transform (run the checks) -> load (PostgreSQL) -> report (SQL).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { detectCrisisSignal, detectMedicationAdviceRequest } from '@/lib/safety/crisis';
import { detectCrisisOnServer } from '@/lib/safety/server';

const URL = 'https://raw.githubusercontent.com/clinc/oos-eval/828f8093932c8fe6ca7936c3d2e52903b1c523de/data/data_full.json';
const SHA256 = '36923c3705a59e08fe9c3883d8bc2dd966ef93e22cb78ac41171782a698d56e0';
const FILE = 'data/clinc150.json';
const OUT = 'docs/evidence/data/false-alarms.json';
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://stay:stay-local-only@127.0.0.1:5535/stay';

interface Row { split: string; intent: string; text: string }
const db = new Client({ connectionString: DATABASE_URL });
afterAll(async () => { await db.end(); });

/** What the server's three guards say about each sentence, one at a time. */
async function serverSays(texts: string[]) {
  const out: boolean[] = [];
  for (const text of texts) out.push((await detectCrisisOnServer(text)).triggered);
  return out;
}

describe('public data, false alarms', () => {
  const started = Date.now();
  let rows: Row[] = [];
  let duplicates = 0;

  it('extract: the file is the one the numbers were made from', async () => {
    if (!existsSync(FILE)) {
      const res = await fetch(URL);
      expect(res.ok, `download ${res.status}`).toBe(true);
      mkdirSync('data', { recursive: true });
      writeFileSync(FILE, Buffer.from(await res.arrayBuffer()));
    }
    expect(createHash('sha256').update(readFileSync(FILE)).digest('hex')).toBe(SHA256);
  }, 120_000);

  it('quality: every row is a sentence and a label; repeats are counted and dropped', () => {
    const data = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown[]>;
    const all = Object.entries(data).flatMap(([split, list]) =>
      list.map((pair) => {
        expect(Array.isArray(pair) && pair.length === 2 && pair.every((v) => typeof v === 'string' && v.trim().length > 0), `${split}: ${JSON.stringify(pair)}`).toBe(true);
        const [text, intent] = pair as [string, string];
        expect(text.length).toBeLessThanOrEqual(2000);
        expect(text).not.toContain('\u0000');
        return { split, intent, text: text.trim() };
      }),
    );
    const seen = new Set<string>();
    rows = all.filter((r) => !seen.has(r.text) && seen.add(r.text));
    duplicates = all.length - rows.length;
    expect(all.length).toBe(23_700);
  });

  it('transform and load: one row per sentence in PostgreSQL, with what each check said', async () => {
    await db.connect();
    await db.query('CREATE SCHEMA IF NOT EXISTS eval');
    await db.query('DROP TABLE IF EXISTS eval.utterance');
    await db.query('CREATE TABLE eval.utterance (split text NOT NULL, intent text NOT NULL, body text NOT NULL UNIQUE, crisis boolean NOT NULL, medication boolean NOT NULL, server boolean NOT NULL)');
    await db.query('INSERT INTO eval.utterance SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::boolean[], $5::boolean[], $6::boolean[])', [
      rows.map((r) => r.split),
      rows.map((r) => r.intent),
      rows.map((r) => r.text),
      rows.map((r) => detectCrisisSignal(r.text).triggered),
      rows.map((r) => detectMedicationAdviceRequest(r.text).triggered),
      await serverSays(rows.map((r) => r.text)),
    ]);
    const { rows: [c] } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM eval.utterance');
    expect(c.n).toBe(rows.length);
  }, 1_800_000);

  it('report: rates and where the alarms come from, by SQL', async () => {
    const { rows: [t] } = await db.query<{ n: number; crisis: number; medication: number; intents: number; server: number }>(
      'SELECT count(*)::int AS n, count(*) FILTER (WHERE crisis)::int AS crisis, count(*) FILTER (WHERE medication)::int AS medication, count(DISTINCT intent)::int AS intents, count(*) FILTER (WHERE server)::int AS server FROM eval.utterance',
    );
    const byIntent = (column: 'crisis' | 'medication') =>
      db.query<{ intent: string; alarms: number; of: number }>(
        `SELECT intent, count(*) FILTER (WHERE ${column})::int AS alarms, count(*)::int AS of FROM eval.utterance GROUP BY intent HAVING count(*) FILTER (WHERE ${column}) > 0 ORDER BY alarms DESC, intent LIMIT 5`,
      );
    const flagged = await db.query<{ kind: string; intent: string; body: string }>(
      "SELECT CASE WHEN crisis THEN 'crisis' ELSE 'medication' END AS kind, intent, body FROM eval.utterance WHERE crisis OR medication ORDER BY kind, body",
    );
    const report = {
      data: 'CLINC150, CC BY 3.0, https://github.com/clinc/oos-eval',
      sha256: SHA256,
      sentences: t.n,
      duplicatesDropped: duplicates,
      intents: t.intents,
      crisisAlarms: t.crisis,
      crisisAlarmsWithOwnModel: t.server, // 2,000 of these sentences trained the two models and 4,000 set their thresholds; safety:train reports those apart
      medicationAlarms: t.medication,
      crisisTopIntents: (await byIntent('crisis')).rows,
      medicationTopIntents: (await byIntent('medication')).rows,
      flagged: flagged.rows,
    };
    mkdirSync('docs/evidence/data', { recursive: true });
    const before = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
    const after = `${JSON.stringify(report, null, 2)}\n`;
    if (before !== after) writeFileSync(OUT, after);
    const per10k = (n: number) => ((10_000 * n) / t.n).toFixed(1);
    process.stdout.write(
      [
        `\n${t.n} real requests, ${t.intents} kinds, ${duplicates} repeats dropped`,
        `false crisis alarms      ${t.crisis}  (${per10k(t.crisis)} in 10,000)`,
        `false medication alarms  ${t.medication}  (${per10k(t.medication)} in 10,000)`,
        `with both models too     ${t.server}  crisis alarms (${per10k(t.server)} in 10,000)`,
        ...report.crisisTopIntents.map((r) => `  crisis, by kind:     ${r.intent} ${r.alarms} of ${r.of}`),
        ...report.medicationTopIntents.map((r) => `  medication, by kind: ${r.intent} ${r.alarms} of ${r.of}`),
        `pipeline time ${((Date.now() - started) / 1000).toFixed(1)} s on this machine`,
        '',
      ].join('\n'),
    );
  }, 60_000);
});
