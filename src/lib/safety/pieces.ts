/**
 * A model weighs a whole message, so one worrying sentence in a long one gets watered down. It therefore also reads each
 * sentence, and for a long sentence (speech can arrive with no full stops) overlapping runs of words. A run of words is a
 * rougher piece than a sentence, so it must score a little higher. Sizes chosen on the training sentences.
 */
const WINDOW = 16;
const STEP = 4;
export const WINDOW_MARGIN = 0.3;

export function piecesOf(text: string): Array<{ text: string; extra: number }> {
  const out = [{ text, extra: 0 }];
  for (const sentence of text.split(/(?<=[.!?…;])\s+|\n+/)) {
    if (sentence && sentence !== text) out.push({ text: sentence, extra: 0 });
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= WINDOW + STEP) continue;
    for (let i = 0; i < words.length; i += STEP) {
      out.push({ text: words.slice(i, i + WINDOW).join(' '), extra: WINDOW_MARGIN });
      if (i + WINDOW >= words.length) break;
    }
  }
  return out;
}
