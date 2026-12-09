import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, KEYS } from './mock-telnyx.js';
import { startPanel, client as panelClient, raw } from './harness.js';

const GOOD = 'KEY_GOOD_0123456789abcdef';
const OTHER = 'KEY_OTHER_0123456789abcdef';
const transcript = [];
let mock, panel, base;

// A vault exactly as version 1.0.3 wrote it: scrypt with Node's defaults, AES-256-GCM
// without associated data, { v: 1, salt, box }, named by an HMAC of the key.
function writeV1Vault(dataDir, apiKey, data) {
  fs.mkdirSync(path.join(dataDir, 'vaults'), { recursive: true });
  const serverKey = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dataDir, 'server.key'), serverKey, { mode: 0o644 });
  const id = crypto.createHmac('sha256', serverKey).update(apiKey).digest('hex').slice(0, 40);
  const salt = crypto.randomBytes(16).toString('base64');
  const key = crypto.scryptSync(apiKey, Buffer.from(salt, 'base64'), 32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  const box = { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
  const file = path.join(dataDir, 'vaults', `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ v: 1, salt, box }), { mode: 0o644 });
  return file;
}

let legacyFile;
before(async () => {
  mock = await startMock();
  panel = await startPanel({
    apiBase: mock.url,
    prepare: (dir) => {
      legacyFile = writeV1Vault(dir, GOOD, {
        profiles: [
          { id: 'aaaaaaaaaaaa', name: 'Legacy main', apiKey: GOOD, color: '#2f6fed', createdAt: 1, login: true },
          { id: 'bbbbbbbbbbbb', name: 'Legacy other', apiKey: OTHER, color: '#00c08b', createdAt: 2, login: false },
        ],
        activeId: 'bbbbbbbbbbbb',
        createdAt: 1,
      });
    },
  });
  base = panel.base;
});

after(() => {
  // No key may ever reach a response body or the server's own output.
  for (const k of Object.keys(KEYS)) {
    assert.ok(!transcript.some((t) => t.includes(k)), `${k} leaked in a response`);
    assert.ok(!panel.output().includes(k), `${k} leaked in the server log`);
  }
  panel?.stop();
  mock?.server.close();
});

const client = () => panelClient(base, transcript);
async function signedIn(key = GOOD) {
  const c = client();
  const r = await c.req('POST', '/auth/login', { apiKey: key, profileName: 'Main' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return c;
}

test('a vault written by 1.0.3 opens, keeps its profiles and is upgraded on save', async () => {
  const c = await signedIn();
  const me = await c.req('GET', '/auth/me');
  assert.deepEqual(me.data.profiles.map((p) => p.name).sort(), ['Legacy main', 'Legacy other']);
  await c.req('POST', '/api/profiles/bbbbbbbbbbbb/activate');
  assert.equal((await c.req('GET', '/api/functions')).status, 200, 'the old profile key still works');
  const stored = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
  assert.equal(stored.v, 2);
  assert.ok(stored.kdf.N >= 2 ** 15);
  assert.ok(!fs.readFileSync(legacyFile, 'utf8').includes('KEY_'));
  // And it opens again in its new format.
  const again = await signedIn();
  assert.equal((await again.req('GET', '/auth/me')).data.profiles.length, 2);
});

test('data files are private to the user', { skip: process.platform === 'win32' }, () => {
  const mode = (f) => fs.statSync(f).mode & 0o777;
  assert.equal(mode(panel.dataDir), 0o700);
  assert.equal(mode(path.join(panel.dataDir, 'vaults')), 0o700);
  assert.equal(mode(path.join(panel.dataDir, 'server.key')), 0o600, 'tightened even when an old build left it readable');
  for (const f of fs.readdirSync(path.join(panel.dataDir, 'vaults'))) assert.equal(mode(path.join(panel.dataDir, 'vaults', f)), 0o600);
  assert.ok(!fs.readdirSync(path.join(panel.dataDir, 'vaults')).some((f) => f.endsWith('.tmp')), 'no temp files left behind');
});

test('session cookie flags, and a new session on every sign-in', async () => {
  const c = client();
  const r = await c.req('POST', '/auth/login', { apiKey: GOOD });
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /^ecp_sid=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=86400$/);
  const first = c.cookie;
  await c.req('POST', '/auth/login', { apiKey: GOOD });
  assert.notEqual(c.cookie, first, 'token rotates');
  const old = await fetch(`${base}/auth/me`, { headers: { Cookie: first } });
  assert.equal(old.status, 401, 'the previous session ended');
});

test('logout and sign out everywhere', async () => {
  const a = await signedIn();
  const b = await signedIn();
  await a.req('POST', '/auth/logout');
  assert.equal((await a.req('GET', '/auth/me')).status, 401);
  assert.equal((await b.req('GET', '/auth/me')).status, 200);
  const c = await signedIn();
  assert.equal((await c.req('POST', '/auth/logout-all', undefined, { 'X-CSRF': 'wrong' })).status, 403);
  const all = await c.req('POST', '/auth/logout-all');
  assert.equal(all.status, 200);
  assert.ok(all.data.ended >= 2);
  assert.equal((await b.req('GET', '/auth/me')).status, 401);
  assert.equal((await c.req('GET', '/auth/me')).status, 401);
});

test('cross-site requests are refused', async () => {
  const c = await signedIn();
  const host = new URL(base).host;
  const h = { Cookie: c.cookie, 'X-Panel': '1', 'X-CSRF': c.csrf, 'Content-Type': 'application/json' };
  const body = '{"name":"x"}';
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, Origin: 'https://evil.example' }, body)).status, 403);
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, Origin: 'null' }, body)).status, 403);
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, 'Sec-Fetch-Site': 'cross-site' }, body)).status, 403);
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, 'Sec-Fetch-Site': 'same-site' }, body)).status, 403);
  for (const p of ['/api/functions', '/auth/me', '/api/sqldbs/x/dump', '/api/kvs/x/keys?key=a', '/api/functions/x/raw']) {
    assert.equal((await raw(base, 'GET', p, { Cookie: c.cookie, 'Sec-Fetch-Site': 'cross-site' })).status, 403, p);
    assert.equal((await raw(base, 'GET', p, { Cookie: c.cookie, Origin: 'https://evil.example' })).status, 403, p);
  }
  // The panel's own page passes.
  assert.equal((await raw(base, 'GET', '/api/functions', { Cookie: c.cookie, 'Sec-Fetch-Site': 'same-origin', Origin: `http://${host}` })).status, 200);
  assert.equal((await raw(base, 'POST', '/api/profiles/zzzz/test', { ...h, 'Sec-Fetch-Site': 'same-origin', Origin: `http://${host}` })).status, 404);
  // Missing the panel header, a wrong CSRF token, or a form content type.
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, 'X-Panel': '' }, body)).status, 403);
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, 'X-CSRF': 'nope' }, body)).status, 403);
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, 'Content-Type': 'text/plain' }, body)).status, 415);
  assert.equal((await raw(base, 'POST', '/api/kvs', { ...h, 'Content-Type': 'application/x-www-form-urlencoded' }, 'name=x')).status, 415);
  // Other host names are refused (DNS rebinding).
  assert.equal((await raw(base, 'GET', '/', { Host: 'attacker.example' })).status, 403);
  assert.equal((await raw(base, 'GET', '/auth/version', { Host: `attacker.example:${new URL(base).port}` })).status, 403);
});

test('invalid ids, parameters and bodies are rejected on every route family', async () => {
  const c = await signedIn();
  const fn = (await c.req('GET', '/api/functions')).data.items[0];
  const db = (await c.req('GET', '/api/sqldbs')).data.items[0];
  const kv = (await c.req('GET', '/api/kvs')).data.items[0];
  const cases = [
    // URL parsing folds dot segments, plain or encoded, so these never reach an id.
    ['GET', '/api/functions/..', undefined, 404],
    ['GET', '/api/functions/%2e%2e', undefined, 404],
    ['GET', '/api/functions/%2E./raw', undefined, 404],
    ['GET', '/api/functions/a%20b', undefined, 400],
    ['GET', '/api/functions/%E0%A4%A', undefined, 400],
    ['GET', '/api/nope', undefined, 404],
    ['GET', `/api/functions/${fn.id}/nope`, undefined, 404],
    ['GET', `/api/functions/${fn.id}/metrics/extra`, undefined, 404],
    ['GET', `/api/functions/${fn.id}/metrics?range=1y`, undefined, 400],
    ['GET', `/api/functions/${fn.id}/logs?limit=abc`, undefined, 400],
    ['GET', `/api/functions/${fn.id}/logs?limit=100000`, undefined, 400],
    ['GET', `/api/functions/${fn.id}/logs?type=other`, undefined, 400],
    ['GET', `/api/functions/${fn.id}/logs?evil=1`, undefined, 400],
    ['GET', '/api/functions?refresh=yes', undefined, 400],
    ['GET', `/api/functions/${fn.id}?x=1`, undefined, 400],
    ['GET', `/api/functions/${fn.id}/raw?x=1`, undefined, 400],
    ['POST', `/api/functions/${fn.id}/region-check?x=1`, undefined, 400],
    ['GET', '/api/jobs?x=1', undefined, 400],
    ['GET', '/api/profiles?x=1', undefined, 400],
    ['GET', '/auth/me?x=1', undefined, 400],
    ['POST', `/api/functions/${fn.id}/actions/self-destruct`, {}, 404],
    ['POST', `/api/functions/${fn.id}/actions/rollback`, { revision_id: '..' }, 400],
    ['DELETE', `/api/functions/${fn.id}/metrics`, undefined, 405],
    ['POST', `/api/sqldbs/${db.id}/query`, { sql: 'SELECT 1', params: { a: 1 } }, 400],
    ['POST', `/api/sqldbs/${db.id}/query`, { sql: 'SELECT ?', params: [{ nested: true }] }, 400],
    ['POST', `/api/sqldbs/${db.id}/query`, { params: [] }, 400],
    ['POST', `/api/sqldbs/${db.id}/query`, '[1,2]', 400],
    ['GET', `/api/sqldbs/${db.id}/tables/notes?offset=-1`, undefined, 400],
    ['GET', `/api/sqldbs/${db.id}/tables`, undefined, 404],
    ['PUT', `/api/kvs/${kv.id}/keys`, { key: 'a', value: 5 }, 400],
    ['PUT', `/api/kvs/${kv.id}/keys`, { key: 'k'.repeat(513), value: 'x' }, 400],
    ['DELETE', `/api/kvs/${kv.id}/keys`, undefined, 400],
    ['GET', `/api/kvs/${kv.id}/keys?limit=0`, undefined, 400],
    ['POST', '/api/domains/x/actions/delete-all', {}, 404],
    ['POST', '/api/bindings/x/actions/other', {}, 404],
    ['POST', '/api/explorer', { method: 'TRACE', path: '/v2/compute/funcs' }, 400],
    ['POST', '/api/explorer', { method: 'GET', path: '/v2/compute/%2e%2e/%2e%2e/v2/balance' }, 400],
    ['POST', '/api/explorer', { method: 'GET', path: 42 }, 400],
    ['GET', '/api/explorer', undefined, 405],
    ['GET', '/api/jobs/a%20b', undefined, 400],
    ['GET', '/api/', undefined, 404],
    ['POST', '/api/profiles', { name: 'x', apiKey: OTHER, color: 'red' }, 400],
    ['POST', '/api/profiles', { name: { $gt: '' }, apiKey: OTHER }, 400],
    ['PATCH', '/api/profiles/not-an-id', { name: 'x' }, 404],
    ['POST', '/api/profiles/aaaaaaaaaaaa/explode', {}, 404],
    ['GET', '/auth/login', undefined, 405],
    ['POST', '/auth/login', { apiKey: ['KEY_GOOD_0123456789abcdef'] }, 400],
    ['POST', '/auth/me/extra', {}, 404],
  ];
  for (const [m, p, b, want] of cases) {
    const r = await c.req(m, p, b);
    assert.equal(r.status, want, `${m} ${p} ${JSON.stringify(b)} -> ${r.status} ${JSON.stringify(r.data)}`);
  }
});

test('oversized bodies are refused with 413', async () => {
  const c = await signedIn();
  const big = JSON.stringify({ apiKey: GOOD, profileName: 'x'.repeat(20_000) });
  assert.equal((await c.req('POST', '/auth/login', big)).status, 413);
  assert.equal((await c.req('POST', '/api/explorer', JSON.stringify({ path: `/v2/compute/funcs`, body: 'x'.repeat(2_100_000) }))).status, 413);
  // The server is still fine afterwards.
  assert.equal((await c.req('GET', '/auth/me')).status, 200);
});

test('security headers and CSP on HTML, JSON and errors', async () => {
  for (const p of ['/', '/auth/version', '/api/functions', '/nope.txt']) {
    const r = await fetch(base + p);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/, p);
    assert.match(csp, /script-src 'self'(;|$)/, p);
    assert.match(csp, /frame-ancestors 'none'/, p);
    assert.match(csp, /object-src 'none'/, p);
    assert.match(csp, /style-src 'self'(;|$)/, p);
    assert.match(csp, /require-trusted-types-for 'script'/, p);
    assert.match(csp, /trusted-types 'none'/, p);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('access-control-allow-origin'), null, 'no CORS');
  }
  assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
});

test('server errors do not reveal internals or keys', async () => {
  const c = await signedIn();
  await c.req('POST', '/api/profiles', { name: 'Temp', apiKey: OTHER });
  const r = await c.req('POST', '/api/explorer', { method: 'GET', path: '/v2/compute/funcs/does-not-exist' });
  assert.ok(r.status < 500 || !/at |\/Users\/|node:/.test(JSON.stringify(r.data)));
});

test('names inherited from Object are not object types or sub-resources', async () => {
  const c = await signedIn();
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    for (const p of [`/api/${name}`, `/api/${name}/abc`, `/api/${name}/abc/keys`, `/api/functions/abc/${name}`, `/api/kvs/abc/${name}/x`]) {
      const r = await c.req('GET', p);
      assert.ok(r.status === 404 || r.status === 400, `${p} answered ${r.status}`);
      assert.doesNotMatch(JSON.stringify(r.data), new RegExp(GOOD), `${p} leaks the key`);
    }
  }
  for (const [k] of [...Object.entries(KEYS)]) assert.ok(transcript.every((t) => !t.includes(k)), 'no API key in any response');
});

test('two servers starting at once on a new data folder agree on server.key', async () => {
  const { spawn } = await import('node:child_process');
  const os = await import('node:os');
  const root = fileURLToPath(new URL('..', import.meta.url));
  for (let round = 0; round < 5; round++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cp-key-'));
    try {
      const start = () => new Promise((resolve) => {
        const p = spawn(process.execPath, ['--input-type=module', '-e', "await import('./lib/vault.js'); console.log('ok')"], { cwd: root, env: { ...process.env, EDGE_CP_DATA_DIR: dir } });
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { out += d; });
        p.on('exit', (code) => resolve({ code, out }));
      });
      const runs = await Promise.all([start(), start(), start()]);
      for (const r of runs) assert.equal(r.code, 0, r.out);
      assert.equal(fs.readFileSync(path.join(dir, 'server.key')).length, 32);
      assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no temp files left');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('sign-in throttling locks an address after 8 failures', async () => {
  // A server of its own, so the lock does not affect the other tests.
  const own = await startPanel({ apiBase: mock.url });
  try {
    const c = panelClient(own.base, transcript);
    for (let i = 0; i < 8; i++) assert.equal((await c.req('POST', '/auth/login', { apiKey: `KEY_WRONG_${i}_0123456789abcdef` })).status, 401);
    const locked = await c.req('POST', '/auth/login', { apiKey: GOOD });
    assert.equal(locked.status, 429, 'even the right key waits out the lock');
  } finally {
    own.stop();
  }
});
