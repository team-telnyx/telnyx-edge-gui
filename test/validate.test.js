import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as v from '../lib/validate.js';

// Points the Telnyx client at a local server that answers with a redirect.
let server, telnyx;
const seen = [];
before(async () => {
  server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    if (req.url.startsWith('/v2/compute/redirect')) { res.writeHead(302, { location: 'http://127.0.0.2:9/steal' }); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"data":[]}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.TELNYX_API_BASE = `http://127.0.0.1:${server.address().port}`;
  telnyx = await import('../lib/telnyx.js');
});
after(() => server.close());

const status = (fn) => { try { fn(); return 0; } catch (e) { return e.status; } };

test('edge ids: word characters only, never dot segments', () => {
  assert.equal(v.edgeId('fn_123-abc.def'), 'fn_123-abc.def');
  for (const bad of ['.', '..', '...', '', 'a/b', 'a b', 'a?b', 'x'.repeat(201), 42, null]) assert.equal(status(() => v.edgeId(bad)), 400, String(bad));
});

test('profile ids are 12 hex characters', () => {
  assert.equal(v.profileId('0123456789ab'), '0123456789ab');
  for (const bad of ['0123456789AB', '123', '../x', '0123456789abc']) assert.equal(status(() => v.profileId(bad)), 404);
});

test('str, int and oneOf check type, length and range', () => {
  assert.equal(v.str('abc', 'x', { max: 3 }), 'abc');
  assert.equal(status(() => v.str('abcd', 'x', { max: 3 })), 400);
  assert.equal(status(() => v.str(5, 'x')), 400);
  assert.equal(status(() => v.str('a\0b', 'x')), 400);
  assert.equal(v.str(undefined, 'x', { optional: true }), undefined);
  assert.equal(status(() => v.str(undefined, 'x')), 400);
  assert.equal(v.int('12', 'n', { max: 20 }), 12);
  assert.equal(v.int('', 'n', { def: 7 }), 7);
  for (const bad of ['1e3', '12abc', '-1', '21', '0x10']) assert.equal(status(() => v.int(bad, 'n', { min: 0, max: 20 })), 400, bad);
  assert.equal(v.oneOf(undefined, 'r', ['a'], 'a'), 'a');
  assert.equal(status(() => v.oneOf('b', 'r', ['a'])), 400);
});

test('request bodies must be plain JSON objects', () => {
  assert.deepEqual(v.body({ a: 1 }), { a: 1 });
  for (const bad of [[], null, 'x', 3]) assert.equal(status(() => v.body(bad)), 400);
});

test('API paths: /v2/ only, no traversal, encoded or not', () => {
  assert.equal(v.apiPath('/v2/compute/funcs/abc'), '/v2/compute/funcs/abc');
  assert.equal(v.apiPath('/v2/storage/kvs/k/keys/user%2F3'), '/v2/storage/kvs/k/keys/user%2F3');
  for (const bad of ['/v2/compute/../balance', '/v2/compute/%2e%2e/balance', '/v2/compute/%2E%2E/%2e%2e/v1', '/v2/compute/./x',
    '/v1/x', 'v2/x', '/v2//x', '/v2/x?y', '/v2/x#y', '/v2/x\\y', '/v2/x y', '/v2/a%2F..%2Fb', '/v2/%zz', '//evil.com/v2/x']) {
    assert.equal(status(() => v.apiPath(bad)), 400, bad);
  }
});

test('redact masks keys, bearer tokens and given secrets', () => {
  const out = v.redact('Bearer KEY0123ABCD_secretpart and KEY01234567890ABCDEF_abcdEFGH and mysecretvalue', ['mysecretvalue']);
  assert.ok(!out.includes('secretpart') && !out.includes('abcdEFGH') && !out.includes('mysecretvalue'), out);
});

test('sameToken compares in constant time and rejects empty values', () => {
  assert.equal(v.sameToken('abc', 'abc'), true);
  assert.equal(v.sameToken('abc', 'abd'), false);
  assert.equal(v.sameToken('', ''), false);
  assert.equal(v.sameToken(undefined, 'x'), false);
});

test('ipBucket folds IPv4-mapped addresses and groups IPv6 by /64', () => {
  assert.equal(v.ipBucket('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(v.ipBucket('2001:db8:1:2:aaaa::1'), v.ipBucket('2001:db8:1:2:bbbb:cccc:dddd:eeee'));
  assert.notEqual(v.ipBucket('2001:db8:1:2::1'), v.ipBucket('2001:db8:1:3::1'));
  assert.equal(v.ipBucket('::1'), '0:0:0:0::/64');
});

test('API base must be https, or http on loopback, and a bare origin', () => {
  assert.equal(telnyx.apiBase('https://api.telnyx.com/'), 'https://api.telnyx.com');
  assert.equal(telnyx.apiBase('http://127.0.0.1:9000'), 'http://127.0.0.1:9000');
  for (const bad of ['http://api.telnyx.com', 'https://user:pw@api.telnyx.com', 'https://api.telnyx.com/v2', 'https://x.com?a=1', 'ftp://x', 'nope']) {
    assert.throws(() => telnyx.apiBase(bad), undefined, bad);
  }
});

test('the Telnyx client never follows redirects and refuses bad paths', async () => {
  await assert.rejects(telnyx.call('KEY_TEST_0123456789', 'GET', '/v2/compute/redirect'), (e) => e.status === 502 && /redirect/.test(e.message));
  assert.equal(seen.filter((s) => s.url === '/steal').length, 0);
  await assert.rejects(telnyx.call('KEY_TEST_0123456789', 'GET', '/v2/compute/%2e%2e/balance'), (e) => e.status === 400);
  assert.ok(!seen.some((s) => s.url.includes('balance')), 'a refused path is never sent');
  const r = await telnyx.call('KEY_TEST_0123456789', 'GET', '/v2/compute/funcs', { query: { 'page[size]': 1, 'a&b': 'c#d' } });
  assert.equal(r.status, 200);
  assert.match(seen.at(-1).url, /page\[size\]=1&a%26b=c%23d$/);
});
