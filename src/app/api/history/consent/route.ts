import { NextRequest, NextResponse } from 'next/server';
import { z } from '@/lib/zod';
import { CONSENT_VERSION } from '@/lib/history/schema';
import { db, guarded, hashKey, historyConfigured, newKey, ownerOf, purgeExpired, setKeyCookie } from '@/lib/history/server';
import { readBoundedJson } from '@/lib/security/apiGuard';

export const runtime = 'nodejs';

const MAX_BYTES = 1024;
const BodySchema = z.object({ agree: z.literal(true), version: z.literal(CONSENT_VERSION) }).strict();

/** The only way an owner comes into being: the person said yes to the current text. */
export function POST(req: NextRequest) {
  return guarded(req, 'history', MAX_BYTES, async () => {
    const body = await readBoundedJson(req, MAX_BYTES);
    if (!body.ok) return body.response;
    if (!BodySchema.safeParse(body.data).success) return NextResponse.json({ error: 'Stay needs your yes to the current text.' }, { status: 400 });
    if (!historyConfigured()) return NextResponse.json({ error: 'This server does not keep history.' }, { status: 503 });

    const existing = await ownerOf(req);
    if (existing) return setKeyCookie(NextResponse.json({ consented: true }), existing.key);

    await purgeExpired();
    const key = newKey();
    await db().query('insert into history_owner (key_hash, consent_version) values ($1, $2)', [hashKey(key), CONSENT_VERSION]);
    return setKeyCookie(NextResponse.json({ consented: true }, { status: 201 }), key);
  });
}
