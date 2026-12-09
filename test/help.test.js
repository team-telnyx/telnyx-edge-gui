import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELP, NAV, TABS, TOPICS } from '../public/help.js';

// `telnyx-edge logs <name>` is fine: helpText() escapes it. Real tags are not.
test('help text is plain text: no HTML tags or entities', () => {
  const texts = [
    ...Object.values(TOPICS).flatMap((t) => [t.scope, ...(t.doc || [])]),
    ...Object.values(HELP).flatMap((h) => h.sections.flatMap(([head, items]) => [head, ...items.flat()])),
  ];
  for (const s of texts) assert.doesNotMatch(s, /<\/?(a|b|i|em|strong|code|kbd|span|div|p|br|img|svg|script|style|iframe)\b|&[a-z]+;|javascript:/i, s);
});

test('every topic has help, and every help page has a topic', () => {
  for (const topic of Object.keys(TOPICS)) assert.ok(HELP[topic], `no help for ${topic}`);
  for (const key of Object.keys(HELP)) assert.ok(TOPICS[key.split('/')[0]], `no topic for ${key}`);
  for (const t of Object.values(TOPICS)) if (t.doc) assert.match(t.doc[1], /^https:\/\/developers\.telnyx\.com\//);
});

const route = (r) => r || 'overview';
const navRoutes = NAV.flatMap((g) => g.items.map(([r]) => route(r)));

test('every sidebar page has a topic and help', () => {
  for (const r of navRoutes) {
    assert.ok(TOPICS[r], `no topic for ${r}`);
    assert.ok(HELP[r], `no help for ${r}`);
  }
});

test('sidebar routes are unique', () => {
  assert.equal(new Set(navRoutes).size, navRoutes.length);
});

test('every tab list starts with the first tab', () => {
  for (const [kind, tabs] of Object.entries(TABS)) assert.equal(tabs[0][0], '', `${kind} does not start with ''`);
});

test('every tab has help', () => {
  for (const [kind, tabs] of Object.entries(TABS)) {
    for (const [sub] of tabs) {
      const key = sub ? `${kind}/detail/${sub}` : `${kind}/detail`;
      assert.ok(HELP[key], `no help for ${key}`);
    }
  }
});

test('every help key is a real page', () => {
  for (const key of Object.keys(HELP)) {
    if (navRoutes.includes(key) || key === 'sqldbs/detail/table') continue;
    const [kind, detail, sub, ...rest] = key.split('/');
    assert.equal(detail, 'detail', `${key} is not a page`);
    assert.equal(rest.length, 0, `${key} is not a page`);
    assert.ok(TABS[kind], `${key}: no tabs for ${kind}`);
    if (sub !== undefined) assert.ok(sub && TABS[kind].some(([t]) => t === sub), `${key}: no tab ${sub}`);
  }
});
