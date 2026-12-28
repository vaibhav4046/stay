import { NextRequest, NextResponse } from 'next/server';
import { z } from '@/lib/zod';
import { BATCH_MAX, SessionSchema } from '@/lib/history/schema';
import { MAX_SESSIONS_PER_OWNER, db, guarded, hashKey, historyConfigured, ownerOf, readKey, setKeyCookie } from '@/lib/history/server';
import { readBoundedJson } from '@/lib/security/apiGuard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 262_144;
const BodySchema = z.object({ sessions: z.array(SessionSchema).max(BATCH_MAX) }).strict();

const iso = (column: string) => `to_char(${column} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** What the server holds for this browser (the right to see your own data). */
export function GET(req: NextRequest) {
  return guarded(req, 'history', MAX_BYTES, async () => {
    const owner = await ownerOf(req);
    if (!owner) return NextResponse.json({ available: historyConfigured(), consented: false, sessions: [] });
    const { rows } = await db().query(
      `select id, ${iso('created_at')} as "createdAt", ${iso('completed_at')} as "completedAt", mode, task_text as "taskText",
              first_step as "firstStep", barrier_type as "barrierType", strategy_key as "strategyKey", planned_minutes as "plannedMinutes",
              actual_seconds as "actualSeconds", outcome, helpful_rating as "helpfulRating"
         from history_session where owner_id = $1 order by created_at desc, id`,
      [owner.id],
    );
    return setKeyCookie(NextResponse.json({ available: true, consented: true, sessions: rows }), owner.key);
  });
}

/** Saves or updates entries. Only for a browser that already agreed. */
export function POST(req: NextRequest) {
  return guarded(req, 'history', MAX_BYTES, async () => {
    const owner = await ownerOf(req);
    if (!owner) return NextResponse.json({ error: 'Stay saves history on the server only after you agree.' }, { status: 403 });
    const body = await readBoundedJson(req, MAX_BYTES);
    if (!body.ok) return body.response;
    const parsed = BodySchema.safeParse(body.data);
    // no details in the answer: a validation message can repeat the text it rejects
    if (!parsed.success) return NextResponse.json({ error: 'Stay cannot save this request.' }, { status: 400 });

    const unique = [...new Map(parsed.data.sessions.map((s) => [s.id, s])).values()];
    if (unique.length) {
      await db().query(
        `insert into history_session (owner_id, id, created_at, completed_at, mode, task_text, first_step, barrier_type, strategy_key,
                                      planned_minutes, actual_seconds, outcome, helpful_rating)
         select $1, x.id, x."createdAt", x."completedAt", x.mode, x."taskText", x."firstStep", x."barrierType", x."strategyKey",
                x."plannedMinutes", x."actualSeconds", x.outcome, x."helpfulRating"
           from jsonb_to_recordset($2::jsonb) as x(id text, "createdAt" timestamptz, "completedAt" timestamptz, mode text, "taskText" text,
                "firstStep" text, "barrierType" text, "strategyKey" text, "plannedMinutes" integer, "actualSeconds" integer, outcome text,
                "helpfulRating" integer)
         on conflict (owner_id, id) do update set
           completed_at = excluded.completed_at, task_text = excluded.task_text, first_step = excluded.first_step,
           actual_seconds = excluded.actual_seconds, outcome = excluded.outcome, helpful_rating = excluded.helpful_rating`,
        [owner.id, JSON.stringify(unique)],
      );
      await db().query(
        `delete from history_session where owner_id = $1 and id in
           (select id from history_session where owner_id = $1 order by created_at desc, id offset $2)`,
        [owner.id, MAX_SESSIONS_PER_OWNER],
      );
    }
    return setKeyCookie(NextResponse.json({ saved: unique.length }), owner.key);
  });
}

/** Delete my data: the owner row and, through it, every saved entry. This also withdraws consent. */
export function DELETE(req: NextRequest) {
  return guarded(req, 'history', MAX_BYTES, async () => {
    const key = readKey(req);
    if (!key) return setKeyCookie(NextResponse.json({ deleted: { sessions: 0 } }), '');
    // a browser with a key may have data: without a database this must fail, never say "deleted"
    if (!historyConfigured()) return NextResponse.json({ error: 'Stay could not reach its database. Try again.' }, { status: 503 });
    const { rows } = await db().query(
      `delete from history_owner where key_hash = $1
       returning (select count(*)::integer from history_session s where s.owner_id = history_owner.id) as sessions`,
      [hashKey(key)],
    );
    return setKeyCookie(NextResponse.json({ deleted: { sessions: rows[0]?.sessions ?? 0 } }), '');
  });
}
