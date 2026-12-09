import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAV } from '../public/help.js';

// Static checks on public/app.js, read as text: no DOM needed.
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
// Comments may name the banned APIs (to say they are not used); code may not.
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

test('app.js never parses strings as HTML', () => {
  const banned = [/\.innerHTML\b/, /\.outerHTML\b/, /\binsertAdjacentHTML\b/, /\bdocument\.write(ln)?\b/, /\bDOMParser\b/];
  for (const re of banned) assert.doesNotMatch(code, re, `app.js matches ${re}`);
});

test('every sidebar icon exists in ICONS', () => {
  const block = code.match(/const ICONS = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'no `const ICONS = {` … `};` block in app.js');
  const keys = new Set([...block[1].matchAll(/^\s+['"]?([\w$-]+)['"]?\s*:\s*['"`]/gm)].map((m) => m[1]));
  for (const { items } of NAV) for (const [route, , icon] of items) assert.ok(keys.has(icon), `no icon ${icon} for ${route || 'overview'}`);
});

test('app.js takes NAV and TABS from help.js', () => {
  const imports = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/help\.js['"]/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]));
  for (const name of ['NAV', 'TABS']) assert.ok(imports.includes(name), `app.js does not import ${name} from ./help.js`);
});
