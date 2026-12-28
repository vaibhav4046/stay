import { NextRequest, NextResponse } from 'next/server';
import { z } from '@/lib/zod';
import { FEEDBACK_MAX } from '@/lib/history/schema';
import { db, guarded, historyConfigured, purgeExpired } from '@/lib/history/server';
import { detectCrisisOnServer } from '@/lib/safety/server';
import { readBoundedJson } from '@/lib/security/apiGuard';

export const runtime = 'nodejs';

const MAX_BYTES = 4096;
const BodySchema = z
  .object({ helpful: z.boolean(), message: z.string().max(FEEDBACK_MAX).refine((s) => !s.includes('\u0000')).optional() })
  .strict();

export function POST(req: NextRequest) {
  return guarded(req, 'feedback', MAX_BYTES, async () => {
    const body = await readBoundedJson(req, MAX_BYTES);
    if (!body.ok) return body.response;
    const parsed = BodySchema.safeParse(body.data);
    if (!parsed.success) return NextResponse.json({ error: 'Stay cannot save this feedback.' }, { status: 400 });
    const message = parsed.data.message?.trim() || null;
    // nobody reads feedback as it arrives, so words like these get help contacts at once and are not stored
    if (message && (await detectCrisisOnServer(message)).triggered) return NextResponse.json({ safety: 'crisis' });
    if (!historyConfigured()) return NextResponse.json({ error: 'This server does not take feedback.' }, { status: 503 });
    await purgeExpired();
    await db().query('insert into feedback (helpful, message) values ($1, $2)', [parsed.data.helpful, message]);
    return NextResponse.json({ saved: true }, { status: 201 });
  });
}
