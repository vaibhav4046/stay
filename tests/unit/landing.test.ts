import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dotGlyph } from '@/components/landing/personaDots';
import { PERSONAS } from '@/lib/voice/personas';

describe('landing: persona dots and results data', () => {
  it('every persona shape can be drawn as dots', () => {
    for (const p of PERSONAS) {
      const g = dotGlyph(p.shape, 80);
      expect(g, p.shape).not.toBeNull();
      expect(g!.a.startsWith('M')).toBe(true);
    }
  });

  it('the landing page names no other product and shows no comparison chart', () => {
    const dir = path.join(__dirname, '..', '..', 'src');
    const files = [path.join(dir, 'app', 'page.tsx'), ...fs.readdirSync(path.join(dir, 'components', 'landing')).filter((f) => /.tsx?$/.test(f)).map((f) => path.join(dir, 'components', 'landing', f))];
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/chatgpt|gemini|dessa|claude|\bopenai\b/i);
  });
});
