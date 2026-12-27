import { NextRequest, NextResponse } from 'next/server';
import { db, guarded, ownerOf, setKeyCookie } from '@/lib/history/server';

export const runtime = 'nodejs';

/** Deletes one entry of this owner. Someone else's id deletes nothing, and the answer does not say whether it exists. */
export function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return guarded(req, 'history', 1024, async () => {
    const owner = await ownerOf(req);
    if (!owner) return NextResponse.json({ error: 'No server copy for this browser.' }, { status: 403 });
    const res = await db().query('delete from history_session where owner_id = $1 and id = $2', [owner.id, (await params).id]);
    return setKeyCookie(NextResponse.json({ deleted: res.rowCount ?? 0 }), owner.key);
  });
}
