import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../src');

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

describe('effects', () => {
  // `useEffect(() => el.scrollIntoView())` returns a Promise in Chrome (not in Firefox); React calls what an
  // effect returns as its cleanup, throws "not a function", and the screen goes blank.
  it('never return a value by accident: every effect has a body in braces', () => {
    const found = files(SRC).flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/use(?:Layout|Insertion)?Effect\(\s*(?:async\s*)?\(\)\s*=>\s*(?!\{)\S.*/g)].map(
        (m) => `${relative(SRC, f)}: ${m[0].slice(0, 80)}`,
      ),
    );
    expect(found).toEqual([]);
  });
});
