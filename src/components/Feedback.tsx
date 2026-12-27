'use client';

import { useEffect, useState } from 'react';
import { Sheet } from '@/components/Sheet';
import { useCrisisPanel } from '@/components/CrisisHelpPanel';
import { fetchServerHistory } from '@/lib/history/client';
import { FEEDBACK_MAX } from '@/lib/history/schema';
import { detectCrisisSignal } from '@/lib/safety/crisis';

/** A yes or no and, if wanted, a sentence. Shown only on a server that has a database to keep it in. */
export function Feedback() {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [helpful, setHelpful] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const { openCrisisPanel } = useCrisisPanel();

  useEffect(() => {
    void fetchServerHistory().then((s) => setAvailable(Boolean(s?.available)));
  }, []);
  if (!available) return null;

  const close = () => {
    setOpen(false);
    setStatus('idle');
  };

  const send = async () => {
    // nobody reads feedback as it arrives: words like these get help now and are not sent
    if (detectCrisisSignal(message).triggered) {
      setOpen(false);
      openCrisisPanel();
      return;
    }
    setStatus('sending');
    try {
      const res = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ helpful, message }) });
      if (!res.ok) return setStatus('failed');
      setMessage('');
      setHelpful(null);
      setStatus('sent');
    } catch {
      setStatus('failed');
    }
  };

  return (
    <section className="card p-5 sm:p-6" aria-labelledby="feedback-title">
      <h2 id="feedback-title" className="card-title">Feedback</h2>
      <p className="text-ink-2 mt-2 text-[0.95rem]">Tell the people who run this site if Stay helps.</p>
      <button type="button" className="btn btn-secondary mt-4" onClick={() => setOpen(true)} data-testid="feedback-open">
        Send feedback
      </button>
      {open && (
        <Sheet title="Feedback" onClose={close}>
          {status === 'sent' ? (
            <p role="status" data-testid="feedback-sent">Sent. Thank you.</p>
          ) : (
            <>
              <div role="group" aria-label="Does Stay help?" className="flex flex-wrap gap-2">
                <button type="button" className="chip" aria-pressed={helpful === true} onClick={() => setHelpful(true)} data-testid="feedback-yes">
                  It helps
                </button>
                <button type="button" className="chip" aria-pressed={helpful === false} onClick={() => setHelpful(false)} data-testid="feedback-no">
                  It does not help
                </button>
              </div>
              <label className="label mt-4 block" htmlFor="feedback-message">What should change? (optional)</label>
              <textarea
                id="feedback-message"
                className="mt-2 w-full rounded-xl border border-line bg-canvas p-3 text-ink"
                rows={4}
                maxLength={FEEDBACK_MAX}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                data-testid="feedback-message"
              />
              <p className="meta mt-2">Do not include health details. Feedback is not linked to you, so delete-my-data cannot remove it.</p>
              <button type="button" className="btn btn-primary mt-4" disabled={helpful === null || status === 'sending'} onClick={send} data-testid="feedback-send">
                Send
              </button>
              {status === 'failed' && <p className="meta mt-3" role="alert">Stay could not send this. Try again.</p>}
            </>
          )}
        </Sheet>
      )}
    </section>
  );
}
