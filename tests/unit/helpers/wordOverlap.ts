import type { VaultFile } from '@/lib/export/vault';

/** The lookup the app used before 28 December 2026, kept as the baseline that `npm run eval:retrieval` measures against. */
export function wordOverlapNotes(query: string, files: VaultFile[], limit = 3): string[] {
  const words = (s: string) => new Set(s.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
  const q = words(query);
  if (!q.size) return [];
  const scored: Array<{ score: number; line: string }> = [];
  for (const f of files) {
    for (const raw of f.content.split('\n')) {
      const line = raw.replace(/^[-#>\s]+/, '').trim();
      if (line.length < 12 || line.startsWith('---')) continue;
      const w = words(line);
      let hits = 0;
      for (const x of q) if (w.has(x)) hits++;
      if (hits) scored.push({ score: hits / Math.sqrt(w.size + 1), line: line.slice(0, 160) });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.line);
}
