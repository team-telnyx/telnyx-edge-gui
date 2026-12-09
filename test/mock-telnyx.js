import http from 'node:http';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// A small in-memory stand-in for the Telnyx Edge API, shaped like the live
// responses (see lib/edge.js). Each API key gets its own account.

export const KEYS = { KEY_GOOD_0123456789abcdef: 'acct-a', KEY_OTHER_0123456789abcdef: 'acct-b' };

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

// CloudFS (beta): cursor pages, Idempotency-Key on writes, meta_token only on create and rotate.
const CLOUDFS_REGIONS = ['us-central-1', 'us-east-1', 'us-west-1'];
const metaUrl = (fs, token) => `rediss://${token ? `default:${token}@` : ''}meta.${fs.region}.cloudfs.example:6379/${fs.id}`;
const withToken = (fs) => {
  const token = `mt_${crypto.randomBytes(16).toString('hex')}`;
  return { ...fs, meta_url: metaUrl(fs, token), meta_token: token };
};
export function cloudfsRecord(name, region = 'us-east-1', status = 'ready') {
  const fs = { record_type: 'cloudfs_filesystem', id: uuid(), name, status, region, s3_endpoint: `https://${region}.s3.cloudfs.example`, created_at: now(), updated_at: now() };
  return { ...fs, s3_bucket: `cloudfs-${fs.id.slice(0, 8)}`, meta_url: metaUrl(fs) };
}

function cloudfsRoute({ acct, req, url, body, id, sub, subId, json, err }) {
  const all = acct.cloudfs;
  const key = req.headers['idempotency-key'];
  const keyOk = typeof key === 'string' && /^[A-Za-z0-9_-]{1,255}$/.test(key);
  const noKey = () => err(422, 'Missing Idempotency-Key', 'This endpoint requires an Idempotency-Key header');
  const nameOk = (n) => typeof n === 'string' && n.length <= 63 && /^[a-z0-9._-]+$/.test(n);
  if (!id) {
    if (req.method === 'GET') {
      const limit = +(url.searchParams.get('page[limit]') || 20);
      if (!(limit >= 1 && limit <= 250)) return err(422, 'Invalid query parameter', 'page[limit] must be between 1 and 250');
      const after = url.searchParams.get('page[after]');
      const start = after ? all.findIndex((f) => f.id === after) + 1 : 0;
      if (after && !start) return err(400, 'Invalid cursor');
      const rows = all.slice(start, start + limit);
      const more = start + limit < all.length;
      const cursor = more ? rows[rows.length - 1].id : null;
      return json(200, { data: rows, meta: more ? { cursors: { after: cursor }, next: `/v2/storage/cloudfs?page[limit]=${limit}&page[after]=${cursor}` } : { cursors: {} } });
    }
    if (req.method === 'POST') {
      if (!keyOk) return noKey();
      if (acct.idempotent.has(key)) return json(201, acct.idempotent.get(key));
      if (!nameOk(body?.name)) return err(422, 'Invalid parameter', 'name must match ^[a-z0-9._-]+$ (max 63)');
      if (!CLOUDFS_REGIONS.includes(body?.region)) return err(422, 'Invalid parameter', `region must be one of ${CLOUDFS_REGIONS.join(', ')}`);
      const fs = cloudfsRecord(body.name, body.region, 'provisioning');
      all.push(fs);
      setTimeout(() => { fs.status = 'ready'; }, 120);
      const out = { data: withToken(fs) };
      acct.idempotent.set(key, out);
      return json(201, out);
    }
    return err(405, 'Method not allowed');
  }
  const item = all.find((f) => f.id === id);
  if (!item) return err(404, 'Resource not found', `No cloudfs ${id}`);
  if (!sub) {
    if (req.method === 'GET') return json(200, { data: item });
    if (req.method === 'PATCH') {
      const extra = Object.keys(body || {}).filter((k) => k !== 'name');
      if (extra.length) return err(400, 'Invalid request', `Unknown field: ${extra[0]}`);
      if (!nameOk(body?.name)) return err(422, 'Invalid parameter', 'name must match ^[a-z0-9._-]+$ (max 63)');
      Object.assign(item, { name: body.name, updated_at: now() });
      return json(200, { data: item });
    }
    if (req.method === 'DELETE') {
      if (item.status === 'provisioning') return err(409, 'Conflict', 'The filesystem is still provisioning');
      all.splice(all.indexOf(item), 1);
      return json(200, { data: { ...item, status: 'deleting' } });
    }
  }
  if (sub === 'actions' && subId === 'rotate-meta-token' && req.method === 'POST') {
    if (!keyOk) return noKey();
    if (!['ready', 'needs_format'].includes(item.status)) return err(409, 'Conflict', `Cannot rotate while ${item.status}`);
    item.updated_at = now();
    return json(200, { data: withToken(item) });
  }
  return err(404, 'Resource not found');
}

function seed() {
  const fnId = uuid();
  const brokenId = uuid();
  const kvId = uuid();
  const dbId = uuid();
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT, meta TEXT); INSERT INTO notes (body, meta) VALUES ('hello', NULL), ('it''s', '{\"a\":1}'); CREATE INDEX notes_body ON notes(body);");
  return {
    funcs: [
      { record_type: 'compute_func', id: fnId, name: 'hello', status: 'deploy_ok', message: 'Function deployed successfully', created_at: now(), updated_at: now(), invoke_url: 'hello-abc.telnyxcompute.com',
        bindings: [{ record_type: 'compute_binding', binding_id: uuid(), binding_type: 'kv', env_name: 'KV', status: 'ready', kv_id: kvId, func_id: fnId }] },
      { record_type: 'compute_func', id: brokenId, name: 'broken', status: 'deploy_failed', message: 'Build failed', created_at: now(), updated_at: now(), invoke_url: 'broken-abc.telnyxcompute.com', bindings: [] },
    ],
    revisions: { [fnId]: [
      { record_type: 'compute_func_revision', revision_id: 'aaa111', build_status: 'build_ok', deploy_status: 'deploy_ok', active: true, shipped_at: now() },
      { record_type: 'compute_func_revision', revision_id: 'bbb222', build_status: 'build_ok', deploy_status: 'deploy_ok', active: false, shipped_at: now() },
    ] },
    logExports: {},
    inspections: {
      [fnId]: { record_type: 'build_log_inspection', runtime: 'go', stage: 'none', reason: '', snippet: '', created_at: now() },
      [brokenId]: { record_type: 'build_log_inspection', runtime: 'go', stage: 'build', reason: 'Compilation failed', snippet: './main.go:12:2: undefined: handler', created_at: now() },
    },
    kvs: [{ record_type: 'storage_kv', id: kvId, name: 'cache', status: 'provision_ok', created_at: now(), updated_at: now() }],
    kvData: { [kvId]: new Map([['user/1', '{"n":1}'], ['user/2', 'plain text']]) },
    sqldbs: [{ record_type: 'storage_sqldb', id: dbId, name: 'app', status: 'provision_ok', created_at: now(), updated_at: now() }],
    dbs: { [dbId]: db },
    secrets: [{ record_type: 'compute_secret', secret_id: uuid(), secret_name: 'API_TOKEN', created_at: now(), updated_at: now() }],
    secretValues: {},
    bindings: [{ record_type: 'compute_binding', binding_id: uuid(), binding_type: 'telnyx-sdk', env_name: 'TELNYX', status: 'active', created_at: now(), updated_at: now() }],
    domains: [],
    actors: [],
    cloudfs: [cloudfsRecord('shared-files')],
    idempotent: new Map(),
    calls: [],
  };
}

export function startMock() {
  const accounts = Object.fromEntries(Object.values(KEYS).map((a) => [a, seed()]));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    const err = (status, title, detail) => json(status, { errors: [{ code: String(status), title, detail }] });
    const acct = accounts[KEYS[(req.headers.authorization || '').replace(/^Bearer /, '')]];
    if (!acct) return err(401, 'Authentication failed', 'The API key is invalid');
    acct.calls.push({ method: req.method, path: url.pathname, query: url.search, body: raw, headers: { ...req.headers } });
    const body = raw && (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw) : raw;
    const p = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); // v2, area, coll, id, ...
    const page = (items) => {
      const size = +(url.searchParams.get('page[size]') || 20);
      const number = +(url.searchParams.get('page[number]') || 1);
      return json(200, { meta: { total_pages: Math.max(1, Math.ceil(items.length / size)), total_results: items.length, page_number: number, page_size: size }, data: items.slice((number - 1) * size, number * size) });
    };
    const coll = { funcs: acct.funcs, sqldbs: acct.sqldbs, kvs: acct.kvs, secrets: acct.secrets, bindings: acct.bindings, domains: acct.domains, actors: acct.actors, cloudfs: acct.cloudfs }[p[2]];
    const idOf = (x) => x.id || x.secret_id || x.binding_id || x.domain;
    if (!coll) return err(404, 'Resource not found');
    const [, , name, id, sub, subId, subsub] = p;
    if (name === 'cloudfs') return cloudfsRoute({ acct, req, url, body, id, sub, subId, json, err });

    if (!id) {
      if (req.method === 'GET') return page(coll);
      if (req.method === 'POST') {
        if (name === 'secrets') {
          const existing = coll.find((s) => s.secret_name === body.secret_name);
          acct.secretValues[body.secret_name] = body.secret_value;
          if (existing) { existing.updated_at = now(); return json(200, { data: existing }); }
          const s = { record_type: 'compute_secret', secret_id: uuid(), secret_name: body.secret_name, created_at: now(), updated_at: now() };
          coll.push(s); return json(201, { data: s });
        }
        if (name === 'domains') {
          const d = { record_type: 'compute_domain', id: uuid(), domain: body.domain, function_id: body.function_id, verification_status: 'pending', verification_token: 'tok-123', created_at: now() };
          coll.push(d); return json(201, { data: d });
        }
        if (name === 'bindings') {
          const b = { record_type: 'compute_binding', binding_id: uuid(), status: 'active', created_at: now(), updated_at: now(), ...body };
          coll.push(b); return json(201, { data: b });
        }
        if (!body.name) return err(422, 'Invalid parameter', 'name is required');
        const rec = { record_type: `x_${name}`, id: uuid(), name: body.name, status: name === 'funcs' ? 'created' : 'provisioning', created_at: now(), updated_at: now(), ...(name === 'funcs' ? { invoke_url: `${body.name}.telnyxcompute.com`, bindings: [] } : {}) };
        coll.push(rec);
        if (name === 'sqldbs') acct.dbs[rec.id] = new DatabaseSync(':memory:');
        if (name === 'kvs') acct.kvData[rec.id] = new Map();
        // Storage provisions after a short delay, like the real thing.
        if (name !== 'funcs') setTimeout(() => { rec.status = 'provision_ok'; }, 120);
        return json(201, { data: rec });
      }
    }
    const item = coll.find((x) => idOf(x) === id);
    if (!item) return err(404, 'Resource not found', `No ${name} ${id}`);

    if (!sub) {
      if (req.method === 'GET') return name === 'secrets' ? json(405) : json(200, { data: item });
      if (req.method === 'PATCH') { Object.assign(item, body, { updated_at: now() }); return json(200, { data: item }); }
      if (req.method === 'DELETE') {
        // DeleteSqlDatabase refuses a bound database unless force=true.
        if (name === 'sqldbs' && url.searchParams.get('force') !== 'true' && acct.funcs.some((f) => (f.bindings || []).some((b) => b.sqldb_id === id))) {
          return err(409, 'Database in use', 'Functions still bind this database; pass force=true to delete it anyway');
        }
        coll.splice(coll.indexOf(item), 1); return json(200, { data: item });
      }
    }
    if (name === 'funcs') {
      if (sub === 'revisions') return page(acct.revisions[id] || []);
      if (sub === 'ship_inspection') return acct.inspections[id] ? json(200, { data: acct.inspections[id] }) : err(404, 'Ship inspection not found');
      if (sub === 'metric_aggregates') {
        if (!/\.\d{3}Z$/.test(url.searchParams.get('start_time') || '')) return err(422, 'Invalid query parameter', 'start_time must use UTC millisecond format');
        return json(200, { data: [{ request_count: 42, request_success_rate: 0.95, request_latency_p50_ms: 12.5, cpu_used_cores_avg: 0.01, memory_used_bytes_max: 3e7 }] });
      }
      if (sub === 'logs' && !subId) {
        if (+(url.searchParams.get('limit') || 0) > 250) return err(422, 'Invalid query parameter', 'limit must be at most 250');
        const inv = url.searchParams.get('type') === 'invocations';
        return json(200, { meta: { has_more: false }, data: inv ? [{ record_type: 'compute_func_invocation_log', timestamp: now(), method: 'GET', path: '/', status_code: 200, duration_ms: 3.2, region: 'us-east-2' }] : [{ record_type: 'compute_func_runtime_log', timestamp: now(), level: 'info', message: 'hi' }] });
      }
      if (sub === 'logs' && subId === 'export') {
        // GetComputeFunctionLogExport never returns the headers.
        if (req.method === 'GET') { const { headers: _h, ...cfg } = acct.logExports[id] || {}; return acct.logExports[id] ? json(200, { data: cfg }) : err(404, 'Log export config not found'); }
        if (req.method === 'PUT') { acct.logExports[id] = body; return json(200, { data: body }); }
        if (req.method === 'DELETE') { delete acct.logExports[id]; return json(204); }
      }
      if (sub === 'actions' && subId === 'reset') { item.status = 'created'; return json(200, { data: item }); }
      if (sub === 'actions' && subId === 'rollback') {
        const revs = acct.revisions[id] || [];
        const target = revs.find((r) => r.revision_id === body.revision_id);
        if (!target) return err(422, 'Invalid revision');
        revs.forEach((r) => { r.active = r === target; });
        return json(200, { data: { from_revision: 'aaa111', to_revision: body.revision_id } });
      }
    }
    if (name === 'sqldbs' && sub === 'actions' && subId === 'query') {
      const db = acct.dbs[id];
      try {
        const stmt = db.prepare(body.sql);
        const params = body.params || [];
        if (stmt.columns().length) return json(200, { data: [{ results: stmt.all(...params), success: true, meta: { rows_read: 1 } }] });
        const r = stmt.run(...params);
        return json(200, { data: [{ results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }] });
      } catch (e) {
        // Multi-statement DDL goes through exec.
        if (/more than one statement|only one statement/i.test(e.message)) { db.exec(body.sql); return json(200, { data: [{ results: [], success: true, meta: {} }] }); }
        return err(400, 'SQL error', e.message);
      }
    }
    if (name === 'kvs' && sub === 'keys') {
      const data = acct.kvData[id];
      if (!subId) {
        const prefix = url.searchParams.get('prefix') || '';
        return json(200, { record_type: 'storage_kv_key', data: [...data.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ key: k, size_bytes: data.get(k).length, updated_at: now() })) });
      }
      const key = subsub ? `${subId}/${subsub}` : subId;
      if (req.method === 'GET') { if (!data.has(key)) return err(404, 'Key not found'); res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(data.get(key)); }
      if (req.method === 'PUT') {
        if (key.length > 256 || key.startsWith('_')) return err(400, 'Invalid key', 'Keys are at most 256 characters and a leading _ is reserved');
        data.set(key, raw); return json(200, { data: { key } });
      }
      if (req.method === 'DELETE') { data.delete(key); return json(204); }
    }
    if (name === 'domains' && sub === 'actions' && subId === 'verify') { item.verification_status = 'verified'; return json(200, { data: item }); }
    if (name === 'domains' && sub === 'cert') {
      if (req.method !== 'PUT') return err(405, 'Method not allowed');
      item.cert_status = 'issued'; return json(200, { data: item });
    }
    if (name === 'bindings' && sub === 'actions' && subId === 'validate') return json(200, { data: { valid: true } });
    return err(404, 'Resource not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, accounts, url: `http://127.0.0.1:${server.address().port}` })));
}
