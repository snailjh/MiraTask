import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// The sizes of main.tsx: 12 beside small text, 14 small, 16 in buttons and fields, 18 in bars and headers, 32 on empty pages.
const SIZES = [12, 14, 16, 18, 32];
const files = readdirSync('web/src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
const NOT_ICONS = ['Avatar', 'AssigneeMark', 'MiraFace'];

test('icons are drawn in the sizes of the scale, with lines of one width', () => {
  const off: string[] = [];
  for (const f of files) {
    const text = readFileSync(`web/src/${f}`, 'utf8');
    if (!text.includes("from 'lucide-react'")) continue;
    for (const [, name, size] of text.matchAll(/<([A-Z][\w.]*|[a-z]\.Icon)\b[^<>]*?size=\{(\d+)\}/g)) {
      if (NOT_ICONS.includes(name) || SIZES.includes(Number(size))) continue;
      off.push(`${f}: <${name} size={${size}}>`);
    }
    for (const [width] of text.matchAll(/strokeWidth=\{[\d.]+\}/g)) if (width !== 'strokeWidth={2}' && f !== 'main.tsx') off.push(`${f}: ${width}`);
  }
  assert.deepEqual(off, []);
});
