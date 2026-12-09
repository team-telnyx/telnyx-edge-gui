import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAV } from '../public/help.js';

// Static checks on public/app.js, read as text: no DOM needed.
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
// Comments may name the banned APIs (to say they are not used); code may not.
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const accessCode = stripComments(readFileSync(new URL('../public/access.js', import.meta.url), 'utf8'));

test('app.js and access.js never parse strings as HTML or write style attributes', () => {
  // The CSP (Trusted Types, style-src 'self') would block these at run time.
  const banned = [/\.innerHTML\b/, /\.outerHTML\b/, /\binsertAdjacentHTML\b/, /\bdocument\.write(ln)?\b/, /\bDOMParser\b/, /setAttribute\(\s*['"]style['"]/, /\beval\(/, /\bnew Function\b/];
  for (const [name, src] of [['app.js', code], ['access.js', accessCode]]) {
    for (const re of banned) assert.doesNotMatch(src, re, `${name} matches ${re}`);
  }
});

test('the Access & networking tab and the Networks page are wired in', async () => {
  const { TABS } = await import('../public/help.js');
  const { ACCESS_TAB } = await import('../public/access.js');
  assert.ok(TABS.functions.some(([k, label]) => k === ACCESS_TAB[0] && label === ACCESS_TAB[1]), 'TABS.functions lists ACCESS_TAB');
  assert.ok(NAV.some((g) => g.items.some(([r]) => r === 'networks')), 'Networks is in the sidebar');
  assert.match(code, /FUNCTION_TABS\.push\(\{\s*key: ACCESS_TAB\[0\]/);
  assert.match(code, /PAGES\.networks = /);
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

test('CloudFS credentials are masked outside the once-only token dialog', () => {
  const src = source;
  const line = src.match(/^const maskUrl = .*;$/m);
  assert.ok(line, 'maskUrl is defined on one line');
  const maskUrl = new Function(`${line[0]}; return maskUrl;`)();
  assert.equal(maskUrl('postgres://fs_user:s3cr3t-token@meta.example.com:5432/fs'), 'postgres://fs_user:••••@meta.example.com:5432/fs');
  assert.equal(maskUrl('postgres://meta.example.com/fs?user=a&password=s3cr3t&sslmode=require'), 'postgres://meta.example.com/fs?user=a&password=••••&sslmode=require');
  assert.equal(maskUrl('postgres://meta.example.com/fs'), 'postgres://meta.example.com/fs');
  // The detail and list pages only ever see the scrubbed record.
  assert.match(src, /const fsys = withoutSecrets\(/);
  assert.match(src, /kind === 'cloudfs' \? withoutSecrets\(x\)/);
});
