import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock, cloudfsRecord } from './mock-telnyx.js';

// lib/telnyx.js reads TELNYX_API_BASE at import, so the mock starts first.
const mock = await startMock();
process.env.TELNYX_API_BASE = mock.url;
const edge = await import('../lib/edge.js');

const GOOD = 'KEY_GOOD_0123456789abcdef';
const P = { id: 'p1', apiKey: GOOD };
const acct = mock.accounts['acct-a'];
const fnByName = (n) => acct.funcs.find((f) => f.name === n);
const callsTo = (method, re) => acct.calls.filter((c) => c.method === method && re.test(c.path));
const lastCall = (method, re) => callsTo(method, re).at(-1);
const SKIP = 'needs the headers option in lib/telnyx.js call()';

// Skip the Idempotency-Key tests only while call() cannot send extra headers. Once it can,
// they must pass: a later change that drops the header fails them instead of skipping.
const { call } = await import('../lib/telnyx.js');
await call(GOOD, 'GET', '/v2/compute/funcs', { headers: { 'X-Header-Probe': '1' } });
const CALL_SENDS_HEADERS = acct.calls.at(-1).headers?.['x-header-probe'] === '1';

let proc, base, dataDir;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cp-features-'));
  const port = 40000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.dirname(path.dirname(fileURLToPath(import.meta.url))),
    env: { ...process.env, PORT: String(port), TELNYX_API_BASE: mock.url, EDGE_CP_DATA_DIR: dataDir, EDGE_CP_POLL_MS: '40' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => proc.stdout.on('data', (d) => { if (String(d).includes('Control Panel on')) resolve(); }));
});

after(() => { proc?.kill(); mock.server.close(); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }); });

// ---------- lib/edge.js against the mock ----------

test('ship inspection: alone and in functionDetail', async () => {
  const ok = await edge.functionShipInspection(P, fnByName('hello').id);
  assert.equal(ok.record_type, 'build_log_inspection');
  assert.equal(ok.stage, 'none');
  const broken = await edge.functionShipInspection(P, fnByName('broken').id);
  assert.equal(broken.stage, 'build');
  assert.match(broken.snippet, /undefined: handler/);

  const d = await edge.functionDetail(P, fnByName('broken').id);
  assert.equal(d.shipInspection.stage, 'build');
  assert.equal(d.shipInspectionError, null);

  // Never shipped: 404 upstream, null here.
  const fresh = await edge.create(P, 'functions', { name: 'never-shipped' });
  assert.equal(await edge.functionShipInspection(P, fresh._id), null);
  const fd = await edge.functionDetail(P, fresh._id);
  assert.equal(fd.shipInspection, null);
  assert.equal(fd.shipInspectionError, null);
  await edge.remove(P, 'functions', fresh._id);
});

test('cloudfs: a kind with cursor pages', async () => {
  assert.equal(edge.KINDS.cloudfs.path, '/v2/storage/cloudfs');
  assert.deepEqual(Object.keys(edge.KINDS).slice(0, 4), ['functions', 'sqldbs', 'kvs', 'cloudfs']);
  const extra = Array.from({ length: 300 }, (_, i) => cloudfsRecord(`bulk-${i}`));
  acct.cloudfs.push(...extra);
  try {
    const before = acct.calls.length;
    const items = await edge.list(P, 'cloudfs', { force: true });
    assert.equal(items.length, 301);
    assert.equal(new Set(items.map((x) => x._id)).size, 301);
    assert.equal(items[0]._name, 'shared-files');
    const pages = acct.calls.slice(before).filter((c) => c.path === '/v2/storage/cloudfs');
    assert.equal(pages.length, 2);
    assert.match(pages[0].query, /page\[limit\]=250/);
    assert.doesNotMatch(pages[0].query, /page\[after\]/);
    assert.match(pages[1].query, new RegExp(`page\\[after\\]=${extra[248].id}`));
    assert.ok(!pages.some((c) => /page\[number\]/.test(c.query)));
    const o = await edge.overview(P, { force: true });
    assert.equal(o.counts.cloudfs, 301);
  } finally {
    acct.cloudfs.splice(1);
    edge.invalidate(P.id);
  }
});

test('cloudfs: get, update (name only), delete', async () => {
  const fsId = acct.cloudfs[0].id;
  const item = await edge.get(P, 'cloudfs', fsId);
  assert.equal(item._id, fsId);
  assert.equal(item.status, 'ready');
  assert.equal(item.meta_token, undefined, 'GET never carries the token');

  const up = await edge.update(P, 'cloudfs', fsId, { name: '  Shared.Files-2 ', region: 'us-west-1', raw: { foo: 1 } });
  assert.equal(up._name, 'shared.files-2');
  assert.deepEqual(JSON.parse(lastCall('PATCH', /cloudfs/).body), { name: 'shared.files-2' });
  await assert.rejects(edge.update(P, 'cloudfs', fsId, { name: 'no spaces here' }), { status: 400 });
  await assert.rejects(edge.update(P, 'cloudfs', fsId, { name: 'x'.repeat(64) }), { status: 400 });

  const busy = cloudfsRecord('busy', 'us-west-1', 'provisioning');
  const gone = cloudfsRecord('gone', 'us-central-1');
  acct.cloudfs.push(busy, gone);
  await assert.rejects(edge.remove(P, 'cloudfs', busy.id), { status: 409 });
  assert.deepEqual(await edge.remove(P, 'cloudfs', gone.id), { ok: true });
  assert.ok(!acct.cloudfs.includes(gone));
  acct.cloudfs.splice(acct.cloudfs.indexOf(busy), 1);

  await assert.rejects(edge.duplicate(P, 'o1', 'cloudfs', fsId, { name: 'copy' }), { status: 400, message: /cannot be duplicated/ });
  await assert.rejects(edge.cloudfsAction(P, fsId, 'format'), { status: 400 });
});

test('cloudfs: create validates name and region before calling Telnyx', async () => {
  assert.deepEqual(edge.CLOUDFS_REGIONS, ['us-central-1', 'us-east-1', 'us-west-1']);
  const before = acct.calls.length;
  await assert.rejects(edge.create(P, 'cloudfs', { name: 'files' }), { status: 400, message: /region/ });
  await assert.rejects(edge.create(P, 'cloudfs', { name: 'files', region: 'eu-west-1' }), { status: 400 });
  await assert.rejects(edge.create(P, 'cloudfs', { name: 'bad/name', region: 'us-east-1' }), { status: 400 });
  await assert.rejects(edge.create(P, 'cloudfs', { name: '', region: 'us-east-1' }), { status: 400 });
  assert.equal(acct.calls.length, before);
});

test('cloudfs: create sends an Idempotency-Key and returns the token once', async (t) => {
  if (!CALL_SENDS_HEADERS) { t.skip(SKIP); return; }
  const created = await edge.create(P, 'cloudfs', { name: ' New-FS ', region: 'us-west-1' });
  const sent = lastCall('POST', /^\/v2\/storage\/cloudfs$/);
  assert.match(sent.headers['idempotency-key'], /^[A-Za-z0-9_-]{1,255}$/);
  assert.deepEqual(JSON.parse(sent.body), { name: 'new-fs', region: 'us-west-1' });
  assert.equal(created._name, 'new-fs');
  assert.ok(created.meta_token);
  assert.ok(created.meta_url.includes(created.meta_token));
  const again = await edge.get(P, 'cloudfs', created._id);
  assert.equal(again.meta_token, undefined);
  assert.ok(!again.meta_url.includes(created.meta_token));
});

test('cloudfs: rotate the meta token', async (t) => {
  const fsId = acct.cloudfs[0].id;
  if (!CALL_SENDS_HEADERS) { t.skip(SKIP); return; }
  const r = await edge.cloudfsAction(P, fsId, 'rotate-meta-token');
  const sent = lastCall('POST', /rotate-meta-token$/);
  assert.match(sent.headers['idempotency-key'], /^[A-Za-z0-9_-]{1,255}$/);
  assert.equal(sent.body, '');
  assert.equal(r._id, fsId);
  assert.ok(r.meta_token);
  assert.ok(r.meta_url.includes(r.meta_token));
  const busy = cloudfsRecord('busy-rotate', 'us-east-1', 'provisioning');
  acct.cloudfs.push(busy);
  await assert.rejects(edge.cloudfsAction(P, busy.id, 'rotate-meta-token'), { status: 409 });
  acct.cloudfs.splice(acct.cloudfs.indexOf(busy), 1);
});

test('domain certificate is uploaded with PUT', async () => {
  const d = await edge.create(P, 'domains', { domain: 'cert.example.com', function_id: fnByName('hello').id });
  const pem = { cert_pem: '-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----', key_pem: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----' };
  const r = await edge.domainAction(P, d._id, 'cert', pem);
  assert.equal(r.data.cert_status, 'issued');
  assert.equal(lastCall('PUT', /\/cert$/).path, `/v2/compute/domains/${d._id}/cert`);
  assert.equal(callsTo('POST', /\/cert$/).length, 0);
  await edge.remove(P, 'domains', d._id);
});

test('KV keys: new keys follow the Telnyx rules, existing keys stay readable', async () => {
  const kv = acct.kvs[0].id;
  for (const bad of ['_reserved', 'a:b', 'a,b', 'sp ace', 'x'.repeat(257), '', 'ü']) {
    await assert.rejects(edge.kvPut(P, kv, bad, 'v'), { status: 400, message: /Invalid key: .*256.*a-z A-Z 0-9 - _ \/ = \. and/ }, bad);
  }
  await assert.rejects(edge.kvGet(P, kv, ''), { status: 400 });
  await assert.rejects(edge.kvDelete(P, kv, 'x'.repeat(513)), { status: 400 });
  // A key written before the rules (or by other tools) can still be read and deleted.
  acct.kvData[kv].set('legacy:key', 'old');
  assert.equal((await edge.kvGet(P, kv, 'legacy:key')).value, 'old');
  await edge.kvDelete(P, kv, 'legacy:key');
  for (const good of ['Ok/key=1.2-y_z', 'k_', 'x'.repeat(256)]) {
    assert.deepEqual(await edge.kvPut(P, kv, good, 'v'), { ok: true });
    assert.equal((await edge.kvGet(P, kv, good)).value, 'v');
    await edge.kvDelete(P, kv, good);
  }
});

test('function logs clamp limit to 1..250', async () => {
  const id = fnByName('hello').id;
  const limitSent = () => new URLSearchParams(lastCall('GET', /\/logs$/).query).get('limit');
  await edge.functionLogs(P, id, { limit: 1000 });
  assert.equal(limitSent(), '250');
  await edge.functionLogs(P, id, { limit: -5 });
  assert.equal(limitSent(), '1');
  await edge.functionLogs(P, id, {});
  assert.equal(limitSent(), '100');
});

test('actors are named from `type`', async () => {
  const id = crypto.randomUUID();
  acct.actors.push({ record_type: 'compute_actor', id, type: 'Counter', placement: { policy: 'nearest', clusters: ['us-east-1'] }, created_at: new Date().toISOString() });
  const a = (await edge.list(P, 'actors', { force: true })).find((x) => x.id === id);
  assert.equal(a._id, id);
  assert.equal(a._name, 'Counter');
  assert.equal(edge.KINDS.actors.name({ actor_type: 'A', type: 'B' }), 'A');
  assert.equal(edge.KINDS.actors.name({ id: 'x' }), 'x');
  acct.actors.length = 0;
});

test('SQL database delete passes force only when asked', async () => {
  const db = await edge.create(P, 'sqldbs', { name: 'bound' });
  const hello = fnByName('hello');
  hello.bindings.push({ record_type: 'compute_binding', binding_id: crypto.randomUUID(), binding_type: 'sqldb', env_name: 'DB', sqldb_id: db._id, func_id: hello.id });
  try {
    await assert.rejects(edge.remove(P, 'sqldbs', db._id), { status: 409 });
    assert.equal(new URLSearchParams(lastCall('DELETE', /sqldbs/).query).get('force'), null);
    assert.deepEqual(await edge.remove(P, 'sqldbs', db._id, { force: true }), { ok: true });
    assert.equal(new URLSearchParams(lastCall('DELETE', /sqldbs/).query).get('force'), 'true');
    assert.ok(!acct.sqldbs.some((x) => x.id === db._id));
  } finally {
    hello.bindings = hello.bindings.filter((b) => b.sqldb_id !== db._id);
  }
  const kv = await edge.create(P, 'kvs', { name: 'tmp' });
  await edge.remove(P, 'kvs', kv._id, { force: true });
  assert.equal(lastCall('DELETE', /kvs/).query, '', 'force is for SQL databases only');
});

test('regions() returns regional hosts and the known regions', async () => {
  const r = await edge.regions(P, { force: true });
  const hello = fnByName('hello').id;
  assert.deepEqual(r.known, edge.REGIONS);
  assert.deepEqual(Object.keys(r.hosts).sort(), Object.keys(r.regions).sort());
  assert.equal(r.hosts[hello].length, Object.keys(edge.REGIONS).length);
  assert.ok(r.hosts[hello].some((h) => h.region === 'eu-west-1' && h.city === 'Amsterdam' && h.host === 'hello-abc.eu-west-1.telnyxcompute.com'));
  assert.equal(r.regions[hello][0].region, 'us-east-2');
});

test('function duplicate explains that log export headers are not copied', async () => {
  const src = fnByName('hello').id;
  await edge.functionAction(P, src, 'log-export', { endpoint: 'https://logs.example.com/in', headers: { Authorization: 'Bearer s3cret' } });
  assert.equal((await edge.logExport(P, src)).headers, undefined, 'Telnyx never returns the headers');
  const r = await edge.duplicate(P, 'o1', 'functions', src, { name: 'hello-dup' });
  assert.ok(r.notes.includes('Log export destination copied.'));
  const note = r.notes.find((n) => /headers/.test(n));
  assert.match(note, /never returns them/);
  assert.match(note, /`Log export`/);
  assert.doesNotMatch(note, /</);
  assert.deepEqual(acct.logExports[r.item._id].headers, {});
  assert.equal(acct.logExports[r.item._id].endpoint, 'https://logs.example.com/in');
  await edge.functionAction(P, src, 'log-export-delete');
  await edge.remove(P, 'functions', r.item._id);
});

// ---------- end to end through server.js ----------

function client() {
  let cookie = '';
  let csrf = '';
  const req = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(method !== 'GET' ? { 'X-Panel': '1', 'X-CSRF': csrf } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* text */ }
    if (data?.csrf) csrf = data.csrf;
    return { status: res.status, data };
  };
  return { req };
}

test('server: /api/cloudfs lists filesystems and function detail carries shipInspection', async () => {
  const c = client();
  assert.equal((await c.req('POST', '/auth/login', { apiKey: GOOD, profileName: 'Main' })).status, 200);
  const list = await c.req('GET', '/api/cloudfs?refresh=1');
  assert.equal(list.status, 200, JSON.stringify(list.data));
  assert.deepEqual(list.data.items.map((x) => x._id), acct.cloudfs.map((x) => x.id));
  assert.ok(list.data.items.every((x) => x.meta_token === undefined));
  const one = await c.req('GET', `/api/cloudfs/${acct.cloudfs[0].id}`);
  assert.equal(one.data.item.region, 'us-east-1');
  const d = await c.req('GET', `/api/functions/${fnByName('broken').id}`);
  assert.equal(d.data.shipInspection.stage, 'build');
  assert.equal(d.data.shipInspectionError, null);
  const r = await c.req('GET', '/api/regions');
  assert.ok(r.data.hosts && r.data.known);
});

test('log export: https only, no credentials in the URL, no CR/LF in headers', async () => {
  const id = fnByName('hello').id;
  for (const endpoint of ['http://logs.example.com', 'https://user:pw@logs.example.com', 'not a url', `https://x.example.com/${'a'.repeat(2100)}`]) {
    await assert.rejects(edge.functionAction(P, id, 'log-export', { endpoint }), { status: 400 }, endpoint);
  }
  await assert.rejects(edge.functionAction(P, id, 'log-export', { endpoint: 'https://logs.example.com', headers: { 'X-A': 'ok\r\nInjected: 1' } }), { status: 400 });
  await assert.rejects(edge.functionAction(P, id, 'log-export', { endpoint: 'https://logs.example.com', headers: { 'Bad Name': 'v' } }), { status: 400 });
  await edge.functionAction(P, id, 'log-export', { endpoint: ' https://logs.example.com ', headers: { Authorization: 'Bearer t' } });
  assert.equal(acct.logExports[id].endpoint, 'https://logs.example.com');
  await edge.functionAction(P, id, 'log-export-delete');
});

test('explorer refuses an oversized query; KV reads refuse control characters', async () => {
  await assert.rejects(edge.explore(P, { method: 'GET', path: `/v2/compute/funcs?x=${'a'.repeat(2100)}` }), { status: 400, message: /Query too long/ });
  await assert.rejects(edge.kvGet(P, acct.kvs[0].id, 'a\nb'), { status: 400 });
});

test('server: CloudFS rotate and SQL force delete are routed and validated', async () => {
  const c = client();
  assert.equal((await c.req('POST', '/auth/login', { apiKey: GOOD, profileName: 'Main' })).status, 200);
  const fsId = acct.cloudfs[0].id;
  const rot = await c.req('POST', `/api/cloudfs/${fsId}/actions/rotate-meta-token`, {});
  assert.equal(rot.status, 200, JSON.stringify(rot.data));
  assert.ok(rot.data.result.meta_token);
  assert.equal((await c.req('POST', `/api/cloudfs/${fsId}/actions/format`, {})).status, 404);

  const db = await c.req('POST', '/api/sqldbs', { name: 'force-me' });
  assert.equal(db.status, 200, JSON.stringify(db.data));
  assert.equal((await c.req('DELETE', `/api/sqldbs/${db.data.item._id}?force=yes`)).status, 400);
  assert.equal((await c.req('DELETE', `/api/kvs/${db.data.item._id}?force=1`)).status, 400, 'force is for SQL databases only');
  assert.equal((await c.req('DELETE', `/api/sqldbs/${db.data.item._id}?force=1`)).status, 200);
  assert.equal(new URLSearchParams(lastCall('DELETE', /sqldbs/).query).get('force'), 'true');
});
