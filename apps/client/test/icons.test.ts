import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../src/office/sections.ts';
import { FA_ICONS } from '../src/ui/fa-icons.ts';

/** The UI uses Font Awesome icons (ui/Icon.tsx), never emoji. */

const SRC = join(import.meta.dirname, '../src');
// Pictographs, dingbats, misc technical (⌫ ⏳), stars and checks used as icons, emoji variation selector.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
// The ESC/POS transliteration table has to name the characters it replaces.
const ALLOWED = new Set(['lib/escpos.ts']);

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|css|html)$/.test(name) ? [path] : [];
  });

describe('icons', () => {
  it('no emoji in the app sources or translations', () => {
    const found = files(SRC)
      .filter((f) => !ALLOWED.has(relative(SRC, f).replaceAll('\\', '/')))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .flatMap((line, i) => (EMOJI.test(line) ? [`${relative(SRC, f)}:${i + 1}: ${line.trim().slice(0, 80)}`] : [])),
      );
    expect(found).toEqual([]);
  });

  it('every generated icon has a view box and a path; every section has an icon', () => {
    for (const [name, icon] of Object.entries(FA_ICONS)) {
      expect(icon.w, name).toBeGreaterThan(0);
      expect(icon.h, name).toBeGreaterThan(0);
      expect(icon.d, name).toMatch(/^M/);
    }
    for (const s of SECTIONS) expect(FA_ICONS[s.icon], s.id).toBeDefined();
  });
});
