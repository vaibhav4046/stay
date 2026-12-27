'use client';

import { useCallback, useEffect, useState } from 'react';
import { backupState, deleteServerHistory, fetchServerHistory, resumeBackup, saveToServer, turnOnBackup, type ServerHistory } from '@/lib/history/client';
import { getLocalSessions, mergeSessions } from '@/lib/storage/repository';

const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;

/** The optional server copy of the history. Shown only on a server that has a database. */
export function HistoryBackup() {
  const [server, setServer] = useState<ServerHistory | null>(null);
  const [stuck, setStuck] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    // deletions still waiting go first, so that a copied-back list cannot bring a deleted entry with it
    await saveToServer([]);
    const found = await fetchServerHistory();
    setStuck(backupState() === 'delete_pending');
    setServer(found);
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!stuck && !server?.available && !server?.consented) return null;

  const run = async (job: () => Promise<string>) => {
    setBusy(true);
    try {
      setNote(await job());
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'That did not work. Try again.');
    }
    await refresh();
    setBusy(false);
  };

  // false when the server still has a copy but this browser lost its note of it (cleared storage): nothing new is sent then
  const sending = backupState() === 'on';

  const remove = () =>
    run(async () => {
      await deleteServerHistory();
      setAgreed(false);
      return 'The server copy is deleted. Your history on this device is unchanged.';
    });

  return (
    <section className="card p-5 sm:p-6" aria-labelledby="backup-title" data-testid="history-backup">
      <h2 id="backup-title" className="card-title">Server copy of your history</h2>
      {stuck ? (
        <>
          <p className="text-ink-2 mt-2 text-[0.95rem]">Stay could not delete the server copy. Nothing new is sent to it.</p>
          <button type="button" className="btn btn-danger mt-4" disabled={busy} onClick={remove} data-testid="backup-retry">
            Try the delete again
          </button>
        </>
      ) : server?.consented ? (
        <>
          <p className="text-ink-2 mt-2 text-[0.95rem]" data-testid="backup-count">
            {sending ? 'On.' : 'Not sending new entries.'} The server holds {entries(server.sessions.length)} for this browser.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const back = mergeSessions(server.sessions);
                  resumeBackup();
                  return `${entries(back)} copied back to this device.`;
                })
              }
              data-testid="backup-restore"
            >
              {sending ? 'Copy back to this device' : 'Copy back and keep it up to date'}
            </button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={remove} data-testid="backup-delete">
              Delete the server copy
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-ink-2 mt-2 text-[0.95rem]">
            Off unless you turn it on. Then Stay sends your History list to this site&apos;s server: for each block the task, the first step,
            what was in the way, the approach, the times and how it went. This can be health information, and the person who runs the server
            can read it.
          </p>
          <p className="text-ink-2 mt-2 text-[0.95rem]">
            Stay does not send audio, your care context, check-ins or memory. The copy belongs to this browser and does not sync to other
            devices. You can delete it here at any time. Stay also deletes it after 90 days with no visit.
          </p>
          <label className="mt-4 flex min-h-11 items-start gap-3 cursor-pointer">
            <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[#8FD3FF]" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="backup-agree" />
            <span>I agree that Stay saves my history on its server.</span>
          </label>
          <button
            type="button"
            className="btn btn-primary mt-3"
            disabled={!agreed || busy}
            onClick={() =>
              run(async () => {
                await turnOnBackup(getLocalSessions());
                return 'The server copy is on.';
              })
            }
            data-testid="backup-on"
          >
            Turn on the server copy
          </button>
        </>
      )}
      <p className="meta mt-3" role="status">{note}</p>
    </section>
  );
}
