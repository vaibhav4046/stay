/**
 * The browser side of the optional server copy. Off until the person turns it on. The key itself is an HttpOnly cookie, so this file
 * only remembers whether a copy may exist, and which single deletions have not reached the server yet.
 */
import { BATCH_MAX, CONSENT_VERSION, toServerSession, type ServerSession } from './schema';
import type { CoachSessionRecord } from '@/types/domain';

/** Survives the local wipe of "delete all my data" until the server confirms: it is the reminder that a copy still exists. */
export const BACKUP_KEY = 'stay_history_backup';
const PENDING_KEY = 'stay_history_pending_delete';

export type BackupState = 'off' | 'on' | 'delete_pending';

const storage = () => (typeof window === 'undefined' ? null : window.localStorage);
export function backupState(): BackupState {
  const v = storage()?.getItem(BACKUP_KEY);
  return v === 'on' || v === 'delete_pending' ? v : 'off';
}

function pending(): string[] {
  try {
    return JSON.parse(storage()?.getItem(PENDING_KEY) || '[]') as string[];
  } catch {
    return [];
  }
}
const setPending = (ids: string[]) => storage()?.setItem(PENDING_KEY, JSON.stringify([...new Set(ids)]));

/** One request chain, so that "delete" followed by "undo" reaches the server in that order. */
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.then(job, job);
  chain = next.catch(() => {});
  return next;
}

const send = (method: string, url: string, body?: unknown) =>
  fetch(url, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });

/** Sends waiting deletions, then these entries. Does nothing when the copy is off. Failures wait for the next call. */
async function push(records: CoachSessionRecord[]): Promise<void> {
  if (backupState() !== 'on') return;
  for (const id of pending()) {
    const res = await send('DELETE', `/api/history/${encodeURIComponent(id)}`);
    if (!res.ok && res.status !== 403) return;
    setPending(pending().filter((other) => other !== id));
  }
  const entries = records.map(toServerSession).filter((s): s is ServerSession => s !== null);
  for (let i = 0; i < entries.length; i += BATCH_MAX) {
    const res = await send('POST', '/api/history', { sessions: entries.slice(i, i + BATCH_MAX) });
    // 403: the server no longer knows this browser (90 days idle). Saving again needs a new yes.
    if (res.status === 403) storage()?.removeItem(BACKUP_KEY);
    if (!res.ok) return;
  }
}

export function saveToServer(records: CoachSessionRecord[]): Promise<void> {
  if (backupState() !== 'on') return Promise.resolve();
  const restored = new Set(records.map((r) => r.id));
  if (pending().some((id) => restored.has(id))) setPending(pending().filter((id) => !restored.has(id)));
  return queued(() => push(records)).catch(() => {});
}

export function removeFromServer(id: string): Promise<void> {
  if (backupState() !== 'on') return Promise.resolve();
  setPending([...pending(), id]);
  return queued(() => push([])).catch(() => {});
}

/** The yes. Throws when the server did not record it, and then nothing was sent. */
export async function turnOnBackup(records: CoachSessionRecord[]): Promise<void> {
  const res = await send('POST', '/api/history/consent', { agree: true, version: CONSENT_VERSION });
  if (!res.ok) throw new Error('Stay could not turn on the server copy. Try again.');
  storage()?.setItem(BACKUP_KEY, 'on');
  await saveToServer(records);
}

/** The server copy was found and the person asked for it back: keep it up to date from now on. */
export function resumeBackup(): void {
  storage()?.setItem(BACKUP_KEY, 'on');
}

/** Deletes the whole server copy. Throws if the server did not confirm; `status` is set when the server answered. */
export function deleteServerHistory(): Promise<void> {
  if (backupState() === 'on') storage()?.setItem(BACKUP_KEY, 'delete_pending');
  return queued(async () => {
    const res = await send('DELETE', '/api/history');
    if (!res.ok) {
      // the server answered with an error, so it may hold a copy that this device had no note of: remember it, and send nothing
      storage()?.setItem(BACKUP_KEY, 'delete_pending');
      throw Object.assign(new Error('The server copy could not be deleted.'), { status: res.status });
    }
    storage()?.removeItem(BACKUP_KEY);
    storage()?.removeItem(PENDING_KEY);
  });
}

export interface ServerHistory {
  available: boolean;
  consented: boolean;
  sessions: ServerSession[];
}

/** Null when this server cannot be asked. */
export async function fetchServerHistory(): Promise<ServerHistory | null> {
  try {
    const res = await fetch('/api/history');
    return res.ok ? ((await res.json()) as ServerHistory) : null;
  } catch {
    return null;
  }
}
