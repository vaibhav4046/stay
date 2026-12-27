import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as deleteAll, GET, POST } from '@/app/api/history/route';
import { POST as consent } from '@/app/api/history/consent/route';
import { DELETE as deleteOne } from '@/app/api/history/[id]/route';
import { POST as feedback } from '@/app/api/feedback/route';
import { closePool, resetPurgeThrottleForTests } from '@/lib/history/server';
import { CONSENT_VERSION } from '@/lib/history/schema';
import { resetSecurityStateForTests } from '@/lib/security/apiGuard';
import { migrate } from '../../db/migrate.mjs';

const HOST = 'localhost:3300';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

beforeEach(async () => {
  resetSecurityStateForTests();
  resetPurgeThrottleForTests();
  await db.query('truncate history_owner, history_session, feedback');
});
afterAll(async () => {
  await db.end();
  await closePool();
});

type Opts = { cookie?: string; body?: unknown; origin?: string };
function req(method: string, path: string, { cookie, body, origin }: Opts = {}) {
  const headers: Record<string, string> = { host: HOST, origin: origin ?? `http://${HOST}` };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(`http://${HOST}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const keyCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith('stay_history_key='));

async function agree(): Promise<string> {
  const res = await consent(req('POST', '/api/history/consent', { body: { agree: true, version: CONSENT_VERSION } }));
  expect(res.status).toBe(201);
  return keyCookie(res)!.split(';')[0];
}

const session = (over: Record<string, unknown> = {}) => ({
  id: 'sess-1',
  createdAt: '2026-12-01T09:00:00.000Z',
  completedAt: '2026-12-01T09:10:00.000Z',
  mode: 'text',
  taskText: 'Reply to the landlord',
  firstStep: 'Open a blank message and type one rough line.',
  barrierType: 'overwhelm',
  strategyKey: 'task_shrinking',
  plannedMinutes: 10,
  actualSeconds: 600,
  outcome: 'started',
  helpfulRating: 4,
  ...over,
});

const save = (cookie: string | undefined, sessions: unknown[]) => POST(req('POST', '/api/history', { cookie, body: { sessions } }));
const read = async (cookie?: string) => (await GET(req('GET', '/api/history', { cookie }))).json();
const remove = (cookie?: string) => deleteAll(req('DELETE', '/api/history', { cookie }));
const removeId = (cookie: string | undefined, id: string) => deleteOne(req('DELETE', `/api/history/${id}`, { cookie }), { params: Promise.resolve({ id }) });
const count = async (table: string) => Number((await db.query(`select count(*) from ${table}`)).rows[0].count);
/** Every row of every table as text: what a person with full read access to the database could see. */
async function dumpDatabase(): Promise<string> {
  const tables = (await db.query(`select table_name from information_schema.tables where table_schema = 'public'`)).rows;
  let out = '';
  for (const { table_name } of tables) out += JSON.stringify((await db.query(`select t::text from ${table_name} t`)).rows);
  return out;
}

describe('consent', () => {
  it('saves nothing before the person agrees', async () => {
    const res = await save(undefined, [session()]);
    expect(res.status).toBe(403);
    expect(await count('history_owner')).toBe(0);
    expect(await count('history_session')).toBe(0);
  });

  it('needs an explicit yes for the current consent text', async () => {
    for (const body of [{}, { agree: false, version: CONSENT_VERSION }, { agree: 'true', version: CONSENT_VERSION }, { agree: true, version: 'old' }]) {
      const res = await consent(req('POST', '/api/history/consent', { body }));
      expect(res.status).toBe(400);
    }
    expect(await count('history_owner')).toBe(0);
  });

  it('gives the browser a key that scripts cannot read, and stores only its hash', async () => {
    const res = await consent(req('POST', '/api/history/consent', { body: { agree: true, version: CONSENT_VERSION } }));
    const cookie = keyCookie(res)!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const key = cookie.split(';')[0].split('=')[1];
    expect(key.length).toBe(43); // 32 random bytes
    expect(await dumpDatabase()).not.toContain(key);
    expect((await db.query('select consent_version from history_owner')).rows[0].consent_version).toBe(CONSENT_VERSION);
  });

  it('keeps one owner when the person agrees twice', async () => {
    const cookie = await agree();
    const res = await consent(req('POST', '/api/history/consent', { cookie, body: { agree: true, version: CONSENT_VERSION } }));
    expect(res.status).toBe(200);
    expect(await count('history_owner')).toBe(1);
  });
});

describe('saving and reading', () => {
  it('saves, updates in place and reads back, newest first', async () => {
    const cookie = await agree();
    expect((await save(cookie, [session(), session({ id: 'sess-2', createdAt: '2026-12-02T09:00:00.000Z', completedAt: null })])).status).toBe(200);
    expect((await save(cookie, [session({ outcome: 'partly_started' }), session({ outcome: 'partly_started' })])).status).toBe(200);
    const body = await read(cookie);
    expect(body).toMatchObject({ available: true, consented: true });
    expect(body.sessions.map((s: { id: string }) => s.id)).toEqual(['sess-2', 'sess-1']);
    expect(body.sessions[1]).toEqual(session({ outcome: 'partly_started' }));
  });

  it('refuses a cross-site request even with the cookie', async () => {
    const cookie = await agree();
    const res = await POST(req('POST', '/api/history', { cookie, origin: 'https://evil.example', body: { sessions: [session()] } }));
    expect(res.status).toBe(403);
    expect(await count('history_session')).toBe(0);
  });

  it('gives one person no way to read, change or delete another person\'s history', async () => {
    const a = await agree();
    const b = await agree();
    await save(a, [session({ taskText: 'A private thing' })]);

    expect((await read(b)).sessions).toEqual([]);
    expect(await (await removeId(b, 'sess-1')).json()).toEqual({ deleted: 0 });
    await save(b, [session({ taskText: 'B overwrites?' })]); // same id, other owner
    await remove(b);

    const mine = await read(a);
    expect(mine.sessions).toHaveLength(1);
    expect(mine.sessions[0].taskText).toBe('A private thing');
  });

  it('treats a made-up or missing key as a stranger', async () => {
    const a = await agree();
    await save(a, [session()]);
    for (const cookie of [undefined, `stay_history_key=${'x'.repeat(43)}`, 'stay_history_key=short']) {
      expect((await read(cookie)).sessions).toEqual([]);
      expect((await save(cookie, [session({ id: 'sess-9' })])).status).toBe(403);
      expect((await removeId(cookie, 'sess-1')).status).toBe(403);
      await remove(cookie);
    }
    expect(await count('history_session')).toBe(1);
  });

  it('keeps only the newest 1000 entries for one person', async () => {
    const cookie = await agree();
    for (let page = 0; page < 11; page++) {
      const batch = Array.from({ length: 100 }, (_, i) => {
        const n = page * 100 + i;
        return session({ id: `s${n}`, createdAt: new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString() });
      });
      expect((await save(cookie, batch)).status).toBe(200);
    }
    expect(await count('history_session')).toBe(1000);
    expect((await db.query(`select 1 from history_session where id in ('s0', 's99')`)).rowCount).toBe(0);
  });
});

describe('delete my data', () => {
  it('removes the rows from the database, and only mine', async () => {
    const a = await agree();
    const b = await agree();
    await save(a, [session({ taskText: 'SENTINEL-A-TASK', firstStep: 'SENTINEL-A-STEP' })]);
    await save(b, [session({ taskText: 'SENTINEL-B-TASK' })]);
    expect(await dumpDatabase()).toContain('SENTINEL-A-TASK');

    const res = await remove(a);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: { sessions: 1 } });
    expect(keyCookie(res)).toMatch(/Max-Age=0/);
    const after = await dumpDatabase();
    expect(after).not.toContain('SENTINEL-A-TASK');
    expect(after).not.toContain('SENTINEL-A-STEP');
    expect(after).toContain('SENTINEL-B-TASK');
    expect(await count('history_owner')).toBe(1);
    // the old key is dead: it cannot read and it cannot write again without a new yes
    expect((await read(a)).consented).toBe(false);
    expect((await save(a, [session()])).status).toBe(403);
  });

  it('removes one entry', async () => {
    const cookie = await agree();
    await save(cookie, [session(), session({ id: 'sess-2', taskText: 'SENTINEL-ONE' })]);
    expect(await (await removeId(cookie, 'sess-2')).json()).toEqual({ deleted: 1 });
    expect(await dumpDatabase()).not.toContain('SENTINEL-ONE');
    expect(await count('history_session')).toBe(1);
  });

  it('forgets a person who has not come back for 90 days', async () => {
    const cookie = await agree();
    await save(cookie, [session({ taskText: 'SENTINEL-OLD' })]);
    await db.query(`update history_owner set last_seen_at = now() - interval '91 days'`);
    expect((await read(cookie)).consented).toBe(false); // hidden at once
    resetPurgeThrottleForTests(); // an hour later
    await agree(); // any new consent runs the purge
    expect(await dumpDatabase()).not.toContain('SENTINEL-OLD');
  });
});

describe('no audio is stored', () => {
  const wavBase64 = readFileSync('tests/fixtures/audio/smoke-16k.wav').toString('base64');

  it('refuses a request that carries audio in any field', async () => {
    const cookie = await agree();
    for (const bad of [{ audio: wavBase64.slice(0, 2000) }, { audioUrl: 'blob:x' }, { taskText: wavBase64.slice(0, 2000) }, { firstStep: wavBase64.slice(0, 2000) }]) {
      const res = await save(cookie, [session(bad)]);
      expect(res.status, Object.keys(bad)[0]).toBe(400);
    }
    expect(await count('history_session')).toBe(0);
  });

  it('has no column that could hold a recording: the database itself refuses one', async () => {
    const columns = (await db.query(
      `select table_name || '.' || column_name as col, data_type from information_schema.columns
       where table_schema = 'public' and table_name <> 'schema_migrations'
         and data_type not in ('uuid', 'integer', 'bigint', 'boolean', 'date', 'timestamp with time zone')`,
    )).rows;
    expect(columns.map((c) => `${c.col}:${c.data_type}`).sort()).toEqual([
      'feedback.message:text',
      'history_owner.consent_version:text',
      'history_owner.key_hash:bytea',
      'history_session.barrier_type:text',
      'history_session.first_step:text',
      'history_session.id:text',
      'history_session.mode:text',
      'history_session.outcome:text',
      'history_session.strategy_key:text',
      'history_session.task_text:text',
    ]);
    await save(await agree(), [session()]);
    await db.query(`insert into feedback (helpful, message) values (true, 'ok')`);
    for (const { col, data_type } of columns) {
      const [table, column] = col.split('.');
      const blob = data_type === 'bytea' ? Buffer.from(wavBase64, 'base64') : wavBase64;
      await expect(db.query(`update ${table} set ${column} = $1`, [blob]), col).rejects.toThrow(/violates check constraint/);
    }
  });
});

describe('logs', () => {
  it('writes no user text when the database rejects a write', async () => {
    const cookie = await agree();
    const logged: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void logged.push(...a)));
    await db.query(`alter table history_session add constraint boom check (task_text <> 'SENTINEL-LOG')`);
    try {
      const res = await save(cookie, [session({ taskText: 'SENTINEL-LOG' })]);
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain('SENTINEL');
    } finally {
      await db.query('alter table history_session drop constraint boom');
      spies.forEach((s) => s.mockRestore());
    }
    expect(JSON.stringify(logged)).toContain('23514'); // the failure is logged, by its code
    expect(JSON.stringify(logged)).not.toContain('SENTINEL');
  });
});

describe('feedback', () => {
  const send = (body: unknown) => feedback(req('POST', '/api/feedback', { body }));

  it('is stored with a day and no link to any person', async () => {
    expect((await send({ helpful: false, message: 'The timer is too loud.' })).status).toBe(201);
    const row = (await db.query('select * from feedback')).rows[0];
    expect(Object.keys(row).sort()).toEqual(['created_on', 'helpful', 'id', 'message']);
    expect(row.message).toBe('The timer is too loud.');
  });

  it('shows help instead of storing words that sound like a crisis', async () => {
    const res = await send({ helpful: false, message: 'I want to take my own life' });
    expect(await res.json()).toEqual({ safety: 'crisis' });
    expect(await count('feedback')).toBe(0);
  });

  it('refuses extra or oversized fields', async () => {
    expect((await send({ helpful: true, message: 'x'.repeat(501) })).status).toBe(400);
    expect((await send({ helpful: true, email: 'a@b.c' })).status).toBe(400);
    expect(await count('feedback')).toBe(0);
  });
});

describe('migrations', () => {
  it('can run again without changing anything', async () => {
    const before = (await db.query('select name from schema_migrations order by name')).rows;
    expect(await migrate({ connectionString: process.env.DATABASE_URL })).toEqual([]);
    expect((await db.query('select name from schema_migrations order by name')).rows).toEqual(before);
    expect(before.map((r) => r.name)).toContain('001_history.sql');
  });
});
