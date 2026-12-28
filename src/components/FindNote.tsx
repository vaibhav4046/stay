'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCrisisPanel } from '@/components/CrisisHelpPanel';
import { collectNotes, type Note } from '@/lib/search/notes';
import { byMeaning, byScore, byWords, candidates } from '@/lib/search/rank';
import { loadModels, type Models } from '@/lib/search/browser';
import { crisisMessage, detectCrisisSignal } from '@/lib/safety/crisis';
import type { CoachSessionRecord } from '@/types/domain';

const CHOICE = 'stay_find_meaning';
const SHOWN = 5;

export function FindNote({ sessions }: { sessions: CoachSessionRecord[] }) {
  const { openCrisisPanel } = useCrisisPanel();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'words' | 'loading' | 'meaning' | 'failed'>('words');
  const [found, setFound] = useState<Note[]>([]);
  const models = useRef<Models | null>(null);
  const vectors = useRef<{ notes: Note[]; list: Float32Array[] } | null>(null);
  const notes = useMemo(() => collectNotes(sessions), [sessions]);

  const useMeaning = useCallback(async () => {
    setMode('loading');
    try {
      models.current = await loadModels();
      localStorage.setItem(CHOICE, '1');
      setMode('meaning');
    } catch {
      setMode('failed');
    }
  }, []);

  useEffect(() => {
    if (localStorage.getItem(CHOICE) === '1') void useMeaning();
  }, [useMeaning]);

  useEffect(() => {
    const q = query.trim();
    if (!q) return setFound([]);
    let stale = false;
    const timer = setTimeout(async () => {
      let order = byWords(q, notes.map((n) => n.text));
      if (mode === 'meaning' && models.current) {
        const { embed, rerank } = models.current;
        try {
          if (vectors.current?.notes !== notes) vectors.current = { notes, list: await embed(notes.map((n) => n.text)) };
          const pool = candidates(byMeaning((await embed([q]))[0], vectors.current.list), order);
          order = byScore(pool, await rerank(q, pool.map((i) => notes[i].text)));
        } catch {
          if (!stale) setMode('failed');
        }
      }
      if (!stale) setFound(order.slice(0, SHOWN).map((i) => notes[i]));
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, notes, mode]);

  return (
    <section className="card p-5 sm:p-6 mb-6" aria-labelledby="find-title">
      <h2 id="find-title" className="card-title">Find something you wrote</h2>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (detectCrisisSignal(query).triggered) openCrisisPanel(crisisMessage());
        }}
      >
        <input
          type="search"
          className="field mt-3 w-full"
          aria-label="Find something you wrote"
          placeholder="Where did I put that thought?"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>
      <p className="mt-2 text-sm text-ink-2" data-testid="find-mode" role="status">
        {mode === 'meaning' && 'Searching by meaning, on this device.'}
        {mode === 'words' && 'Searching by words.'}
        {mode === 'loading' && 'Getting the meaning search ready…'}
        {mode === 'failed' && 'Meaning search could not load. Searching by words.'}
      </p>
      {(mode === 'words' || mode === 'failed') && (
        <button type="button" className="btn btn-secondary mt-2 text-sm" onClick={() => void useMeaning()}>
          Search by meaning too (one 60 MB download)
        </button>
      )}
      {query.trim() && (
        <ul className="mt-3 flex flex-col gap-2" data-testid="find-results" aria-live="polite">
          {found.map((n, i) => (
            <li key={`${n.from}-${n.at ?? ''}-${i}`} className="rounded-xl border border-ink/10 p-3">
              <p className="text-ink break-words">{n.text}</p>
              <p className="meta mt-1">
                {n.from}
                {n.at ? ` · ${new Date(n.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
              </p>
            </li>
          ))}
          {!found.length && <li className="text-ink-2">{mode === 'meaning' ? 'Nothing to search yet.' : 'No note uses those words.'}</li>}
        </ul>
      )}
    </section>
  );
}
