import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildVault, relevantNotes, type VaultFile } from '@/lib/export/vault';
import type { CoachSessionRecord } from '@/types/domain';
import type { UserMemoryProfile } from '@/lib/coach/userMemory';
import { wordOverlapNotes } from './helpers/wordOverlap';

/**
 * Does the note Stay needs reach the model? "Recall at 3": how often it is among the three lines picked. The notes are built by
 * the app's own code, so the other lines of a real notebook compete too. The questions were written by a separate agent that did
 * not read the code; nothing was tuned on them. `npm run eval:retrieval` prints the table.
 */
const file = join(__dirname, '../fixtures/eval/retrieval.json');
const { people } = JSON.parse(readFileSync(file, 'utf8')) as { people: Array<{ facts: string[]; tasks: string[]; queries: Array<{ say: string; answer: string }> }> };

const session = (taskText: string, n: number): CoachSessionRecord => ({
  id: `r${n}`, userId: 'local-user', createdAt: new Date(Date.UTC(2026, 10, n + 1)).toISOString(), completedAt: null, mode: 'text', careContext: 'self_managing',
  taskText, barrierType: 'overwhelm', strategyKey: 'task_shrinking', firstStep: 'Open it.', plannedMinutes: 10, actualSeconds: null, outcome: 'started', helpfulRating: null, crisisTriggered: false,
});
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

type Pick = (query: string, files: VaultFile[], facts: string[]) => string[];
const methods: Array<[string, Pick]> = [
  ['dumb baseline: the three newest facts', (_q, _f, facts) => facts.slice(-3)],
  ['word overlap (the method before)', (q, files) => wordOverlapNotes(q, files)],
  ['BM25 with light stemming (in the app)', (q, files) => relevantNotes(q, files)],
];

describe('note lookup, measured', () => {
  it('prints recall at 3', () => {
    const hits = methods.map(() => 0);
    let asked = 0;
    for (const p of people) {
      const memory = { facts: p.facts, coreTriggers: [], knownStrengths: [], recentSessionsSummary: [] } as unknown as UserMemoryProfile;
      const files = buildVault({ memory, learnings: undefined as never, sessions: p.tasks.map(session), list: [] });
      for (const q of p.queries) {
        asked += 1;
        methods.forEach(([, pick], i) => {
          if (pick(q.say, files, p.facts).some((line) => bare(line).includes(bare(q.answer)))) hits[i] += 1;
        });
      }
    }
    process.stdout.write(`\n${methods.map(([name], i) => `${name.padEnd(40)} ${String(hits[i]).padStart(2)} of ${asked}`).join('\n')}\n`);
    expect(asked).toBe(people.reduce((n, p) => n + p.queries.length, 0));
    // the search in the app must stay ahead of the method it replaced
    expect(hits[2]).toBeGreaterThan(hits[1]);
  });

  it('uses the set as written (same fingerprint)', () => {
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe('9840a5d9af04eb6dbef188f078fafebe6b6e58c28a4538a3b315958833e4dc3c');
  });
});
