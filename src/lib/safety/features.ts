/**
 * Turns a sentence into numbers for the small local model (localModel.ts): pieces of 3 to 5 letters inside each word, and words
 * and word pairs, each counted in one of BUCKETS slots by a hash. The training script and the app must do this the same way, so
 * they both import it.
 */
export const BUCKETS = 1 << 15;

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % BUCKETS;
};

export function features(text: string): Map<number, number> {
  const words = text.normalize('NFKC').toLowerCase().replace(/[’‘']/g, '').match(/[\p{L}\p{N}]+/gu)?.slice(0, 200) ?? [];
  const counts = new Map<number, number>();
  const add = (k: string) => {
    const i = hash(k);
    counts.set(i, (counts.get(i) ?? 0) + 1);
  };
  words.forEach((w, n) => {
    add(`w:${w}`);
    if (n) add(`b:${words[n - 1]} ${w}`);
    const padded = ` ${w} `;
    for (let size = 3; size <= 5; size++) for (let i = 0; i + size <= padded.length; i++) add(`c:${padded.slice(i, i + size)}`);
  });
  // length 1, so a long message is not "more at risk" than a short one
  const norm = Math.hypot(...counts.values()) || 1;
  for (const [i, v] of counts) counts.set(i, v / norm);
  return counts;
}
