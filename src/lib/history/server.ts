/**
 * The server side of the optional history copy. There are no accounts: a person who agrees gets a random key in an HttpOnly cookie,
 * the database keeps only the hash of that key, and every query is limited to the owner the key names.
 *
 * Never log a request body, a query parameter or a database error message here: they can hold what the person said.
 */
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import pg from 'pg';
import { attachGuardHeaders, guardPaidRoute, type RateBucket } from '@/lib/security/apiGuard';

export const RETENTION_DAYS = 90;
export const MAX_SESSIONS_PER_OWNER = 1000;
const FEEDBACK_RETENTION_DAYS = 365;
const COOKIE = 'stay_history_key';

export const historyConfigured = () => Boolean(process.env.DATABASE_URL || process.env.PGHOST);

let pool: pg.Pool | null = null;
export function db(): pg.Pool {
  if (!pool) {
    // without DATABASE_URL, pg reads the standard PGHOST, PGUSER, PGPASSWORD, PGDATABASE and PGSSLMODE
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || undefined, max: 5, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    pool.on('error', (e) => logDbError(e)); // an idle connection that drops must not stop the server
  }
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = null;
}

function logDbError(e: unknown) {
  const err = e as { code?: string; name?: string };
  console.error('[stay] history_db_error', { code: err?.code ?? err?.name ?? 'unknown' });
}

/** Guard (same origin, size, rate), then the handler. A database failure becomes a plain 503 with nothing from the database in it. */
export async function guarded(req: NextRequest, bucket: RateBucket, maxBytes: number, handler: () => Promise<NextResponse>): Promise<NextResponse> {
  const guard = guardPaidRoute(req, bucket, { maxBytes });
  if (!guard.ok && guard.response) return guard.response;
  let res: NextResponse;
  try {
    res = await handler();
  } catch (e) {
    logDbError(e);
    res = NextResponse.json({ error: 'Stay could not reach its database. Try again.' }, { status: 503 });
  }
  res.headers.set('Cache-Control', 'no-store');
  return attachGuardHeaders(res, guard);
}

/** An empty key removes the cookie. */
export function setKeyCookie(res: NextResponse, key: string): NextResponse {
  const maxAge = key ? RETENTION_DAYS * 86_400 : 0;
  res.headers.append('Set-Cookie', `${COOKIE}=${key}; Path=/api/history; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`);
  return res;
}

export function readKey(req: NextRequest): string | null {
  const key = req.cookies.get(COOKIE)?.value;
  return key && /^[A-Za-z0-9_-]{43}$/.test(key) ? key : null;
}

export const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest();
export const newKey = () => crypto.randomBytes(32).toString('base64url');

/** The owner this request speaks for, or null. Each use restarts the 90 days; after them the owner is gone, purged or not. */
export async function ownerOf(req: NextRequest): Promise<{ id: string; key: string } | null> {
  const key = readKey(req);
  if (!key || !historyConfigured()) return null;
  await purgeExpired();
  const res = await db().query(
    'update history_owner set last_seen_at = now() where key_hash = $1 and last_seen_at > now() - make_interval(days => $2) returning id',
    [hashKey(key), RETENTION_DAYS],
  );
  return res.rowCount ? { id: res.rows[0].id as string, key } : null;
}

// ponytail: purge runs on traffic, at most hourly per server; a server that nobody calls purges nothing. Use a scheduled task if that matters.
let lastPurge = 0;
export async function purgeExpired(): Promise<void> {
  if (Date.now() - lastPurge < 3_600_000) return;
  lastPurge = Date.now();
  await db().query('delete from history_owner where last_seen_at <= now() - make_interval(days => $1)', [RETENTION_DAYS]);
  await db().query('delete from feedback where created_on <= current_date - $1::integer', [FEEDBACK_RETENTION_DAYS]);
}

export function resetPurgeThrottleForTests(): void {
  lastPurge = 0;
}
