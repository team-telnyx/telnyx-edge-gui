#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import util from 'node:util';
import { checkKey, API_BASE } from './lib/telnyx.js';
import {
  SELF_DIR, COLORS, openVault, saveVault, liveVault, addProfile, updateProfile, removeProfile, publicProfile,
  createSession, getSession, endSession, endVaultSessions, deleteVault, activeProfile,
} from './lib/vault.js';
import * as edge from './lib/edge.js';
import * as access from './lib/access.js';
import { VERSION } from './lib/version.js';
import * as v from './lib/validate.js';

const PORT = v.int(process.env.PORT || '3007', 'PORT', { min: 0, max: 65535 });
const HOST = process.env.HOST || '127.0.0.1';
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
// Behind a reverse proxy, the client address comes from the last X-Forwarded-For hop.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
// Host names the panel answers to when it is not on loopback (comma separated).
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const COOKIE = 'ecp_sid';
const PUBLIC = path.join(SELF_DIR, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // The UI builds every element with DOM APIs: no HTML strings, no style attributes.
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ');
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': CSP,
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()',
  'x-permitted-cross-domain-policies': 'none',
  ...(COOKIE_SECURE ? { 'strict-transport-security': 'max-age=31536000' } : {}),
};

if (!LOOPBACK && !COOKIE_SECURE) {
  console.warn(`Warning: listening on ${HOST} without COOKIE_SECURE=1. Put the panel behind HTTPS before exposing it.`);
}
if (!LOOPBACK && !ALLOWED_HOSTS.length) {
  console.warn(`Warning: listening on ${HOST} without ALLOWED_HOSTS. Set it to the host name(s) the panel is served on.`);
}

/** Log without ever printing an API key or bearer token. */
const logError = (err) => console.error(v.redact(util.inspect(err, { depth: 3 })));

const send = (res, status, body, type = 'application/json', extra = {}) => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

const JSON_TYPE = /^application\/json\s*(;|$)/i;
const DRAIN_LIMIT = 32e6;

/** Read a JSON object body of at most `limit` bytes. An empty body is {}. */
const readBody = (req, limit = 2e6) => new Promise((resolve, reject) => {
  const tooLarge = () => v.httpError(413, 'Request too large');
  const declared = Number(req.headers['content-length']);
  // A clearly huge upload is refused at once and the connection closed. A smaller one is
  // read to its end and thrown away, so the client gets the 413 instead of a reset.
  if (declared > Math.max(limit, DRAIN_LIMIT)) return reject(tooLarge());
  const chunks = [];
  let size = 0;
  let over = false;
  req.on('data', (c) => {
    size += c.length;
    if (over) {
      if (size > Math.max(limit, DRAIN_LIMIT)) { req.removeAllListeners('end'); reject(tooLarge()); }
      return;
    }
    if (size > limit) { over = true; chunks.length = 0; return; }
    chunks.push(c);
  });
  req.on('end', () => {
    if (over) return reject(tooLarge());
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text.trim()) return resolve({});
    // A JSON content type cannot be sent cross-site without a preflight.
    if (!JSON_TYPE.test(req.headers['content-type'] || '')) return reject(v.httpError(415, 'Send the body as application/json'));
    let data;
    try { data = JSON.parse(text); } catch { return reject(v.httpError(400, 'Invalid JSON')); }
    try { resolve(v.body(data)); } catch (e) { reject(e); }
  });
  req.on('error', reject);
});

function cookies(req) {
  const out = Object.create(null);
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip malformed cookies */ }
  }
  return out;
}
const setCookie = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`;

const hostName = (req) => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');

function hostAllowed(req) {
  // Block DNS rebinding: on loopback only answer to loopback host names.
  const host = hostName(req);
  if (LOOPBACK) return ['localhost', '127.0.0.1', '::1'].includes(host);
  return !ALLOWED_HOSTS.length || ALLOWED_HOSTS.includes(host);
}

/**
 * API requests must come from the panel's own page (or a client that sends no
 * browser headers, like the desktop apps). A browser marks cross-site requests with
 * Sec-Fetch-Site and Origin, so both must point back at this server when present.
 */
function originAllowed(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  return origin === `${COOKIE_SECURE ? 'https' : 'http'}://${String(req.headers.host || '').toLowerCase()}`;
}

// ---------- sign-in throttling ----------

const MAX_FAILURES = 8;
const LOCK_MS = 15 * 60_000;
const failures = new Map(); // "ip:<bucket>" or "key:<hash>" -> { n, until }

function clientIp(req) {
  if (TRUST_PROXY) {
    const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}
const keyBucket = (k) => `key:${crypto.createHash('sha256').update(String(k).trim()).digest('hex').slice(0, 32)}`;

function locked(...buckets) {
  const now = Date.now();
  return buckets.some((b) => { const a = failures.get(b); return a && a.n >= MAX_FAILURES && now < a.until; });
}
function failed(...buckets) {
  const now = Date.now();
  if (failures.size > 10_000) for (const [b, a] of failures) if (now > a.until) failures.delete(b);
  for (const b of buckets) {
    const a = failures.get(b);
    const fresh = !a || now > a.until;
    failures.set(b, { n: fresh ? 1 : a.n + 1, until: now + LOCK_MS });
  }
}

function sessionView(s) {
  return {
    profiles: s.vault.data.profiles.map(publicProfile),
    activeId: s.activeId,
    csrf: s.csrf,
    colors: COLORS,
    apiBase: API_BASE,
    kinds: Object.fromEntries(Object.entries(edge.KINDS).map(([k, x]) => [k, x.label])),
  };
}

const csrfOk = (req, s) => v.sameToken(req.headers['x-csrf'], s.csrf);
const notFound = (res) => send(res, 404, { error: 'Not found' });
const notAllowed = (res) => send(res, 405, { error: 'Method not allowed' });

// ---------- routes ----------

async function authRoutes(req, res, parts) {
  if (parts.length !== 2) return notFound(res);
  const route = parts[1];
  const M = req.method;
  const token = cookies(req)[COOKIE];
  if (route === 'login') {
    if (M !== 'POST') return notAllowed(res);
    const ipB = `ip:${v.ipBucket(clientIp(req))}`;
    if (locked(ipB)) return send(res, 429, { error: 'Too many failed sign-ins. Try again in 15 minutes.' });
    const body = await readBody(req, 1e4);
    const { apiKey } = body;
    if (!v.validKey(apiKey)) { failed(ipB); return send(res, 400, { error: 'Enter a Telnyx API key' }); }
    const name = v.profileName(body.profileName);
    const key = apiKey.trim();
    const keyB = keyBucket(key);
    if (locked(keyB)) return send(res, 429, { error: 'Too many failed sign-ins. Try again in 15 minutes.' });
    const check = await checkKey(key);
    if (!check.ok) {
      if (check.status === 401) failed(ipB, keyB);
      return send(res, check.status === 401 ? 401 : 502, { error: check.error });
    }
    failures.delete(ipB);
    failures.delete(keyB);
    const vault = liveVault(await openVault(key));
    let login = vault.data.profiles.find((p) => p.apiKey === key);
    if (!login) login = addProfile(vault, { name: name || 'Default', apiKey: key, login: true });
    login.login = true;
    login.lastUsedAt = Date.now();
    vault.data.activeId ||= login.id;
    saveVault(vault);
    // A new session for every sign-in; the one the browser had before is ended.
    endSession(token);
    const fresh = createSession(vault);
    const s = getSession(fresh);
    s.activeId = login.id;
    return send(res, 200, sessionView(s), 'application/json', { 'set-cookie': setCookie(fresh, 24 * 3600) });
  }
  if (route === 'version') return M === 'GET' ? send(res, 200, { version: VERSION }) : notAllowed(res);
  if (route === 'logout') {
    if (M !== 'POST') return notAllowed(res);
    endSession(token);
    return send(res, 200, { ok: true }, 'application/json', { 'set-cookie': setCookie('', 0) });
  }
  const s = getSession(token);
  if (route === 'me') {
    if (M !== 'GET') return notAllowed(res);
    if (!s) return send(res, 401, { error: 'Not signed in' });
    return send(res, 200, sessionView(s));
  }
  if (route === 'logout-all' || route === 'vault') {
    if (M !== (route === 'vault' ? 'DELETE' : 'POST')) return notAllowed(res);
    if (!s) return send(res, 401, { error: 'Not signed in' });
    if (!csrfOk(req, s)) return send(res, 403, { error: 'Session token mismatch. Reload the page.' });
    if (route === 'logout-all') {
      // Signs out every browser and app window that has this vault open.
      const ended = endVaultSessions(s.vault.id);
      return send(res, 200, { ok: true, ended }, 'application/json', { 'set-cookie': setCookie('', 0) });
    }
    // Removes every profile, including the sign-in one, and signs out everywhere.
    for (const p of s.vault.data.profiles) edge.invalidate(p.id);
    deleteVault(s.vault);
    return send(res, 200, { ok: true }, 'application/json', { 'set-cookie': setCookie('', 0) });
  }
  return notFound(res);
}

async function profileRoutes(req, res, s, parts) {
  if (parts.length > 4) return notFound(res);
  const vault = s.vault;
  const [, , rawId, action] = parts; // api, profiles, id, action
  const M = req.method;
  if (!rawId) {
    if (M !== 'POST') return notAllowed(res);
    const body = await readBody(req, 1e4);
    const name = v.profileName(body.name);
    const color = v.oneOf(body.color, 'color', COLORS);
    if (!v.validKey(body.apiKey)) return send(res, 400, { error: 'Enter a Telnyx API key' });
    const check = await checkKey(body.apiKey.trim());
    if (!check.ok) return send(res, check.status === 401 ? 400 : 502, { error: check.error });
    const p = addProfile(vault, { name, apiKey: body.apiKey.trim(), color });
    saveVault(vault);
    return send(res, 200, { profile: publicProfile(p), ...sessionView(s) });
  }
  const id = v.profileId(rawId);
  const profile = vault.data.profiles.find((p) => p.id === id);
  if (!profile) return send(res, 404, { error: 'Profile not found' });
  if (!action) {
    if (M === 'PATCH') {
      const body = await readBody(req, 1e4);
      const patch = { name: v.profileName(body.name), color: v.oneOf(body.color, 'color', COLORS) };
      if (body.apiKey !== undefined && body.apiKey !== null && body.apiKey !== '') {
        if (profile.login) return send(res, 400, { error: 'The key you signed in with unlocks the vault. Sign in with the new key instead.' });
        if (!v.validKey(body.apiKey)) return send(res, 400, { error: 'Enter a Telnyx API key' });
        const check = await checkKey(body.apiKey.trim());
        if (!check.ok) return send(res, check.status === 401 ? 400 : 502, { error: check.error });
        patch.apiKey = body.apiKey.trim();
      }
      updateProfile(vault, id, patch);
      edge.invalidate(id);
      saveVault(vault);
      return send(res, 200, sessionView(s));
    }
    if (M === 'DELETE') {
      removeProfile(vault, id);
      edge.invalidate(id);
      saveVault(vault);
      if (s.activeId === id) s.activeId = vault.data.activeId;
      return send(res, 200, sessionView(s));
    }
    return notAllowed(res);
  }
  if (!['activate', 'test', 'duplicate'].includes(action)) return notFound(res);
  if (M !== 'POST') return notAllowed(res);
  if (action === 'activate') {
    s.activeId = id;
    vault.data.activeId = id;
    profile.lastUsedAt = Date.now();
    saveVault(vault);
    return send(res, 200, sessionView(s));
  }
  if (action === 'test') {
    const check = await checkKey(profile.apiKey);
    return send(res, 200, check);
  }
  const body = await readBody(req, 1e4);
  const name = v.profileName(body.name);
  const p = addProfile(vault, { name: name || `${profile.name} copy`, apiKey: profile.apiKey, color: profile.color });
  saveVault(vault);
  return send(res, 200, { profile: publicProfile(p), ...sessionView(s) });
}

const DETAIL = {
  functions: edge.functionDetail,
  sqldbs: edge.sqldbDetail,
  kvs: edge.kvDetail,
  actors: edge.actorDetail,
};

// Sub-resources each object type answers to: name -> allowed methods.
const SUBS = {
  '*': { duplicate: ['POST'], raw: ['GET'] },
  functions: { metrics: ['GET'], logs: ['GET'], revisions: ['GET'], 'region-check': ['POST'], actions: ['POST'], access: ['GET'] },
  sqldbs: { query: ['POST'], tables: ['GET'], dump: ['GET'] },
  kvs: { keys: ['GET', 'PUT', 'DELETE'] },
  domains: { actions: ['POST'] },
  bindings: { actions: ['POST'] },
  cloudfs: { actions: ['POST'] },
};
// Sub-resources that take a fourth path part, and what it may be.
const SUB_IDS = {
  'functions/actions': ['reset', 'rollback', 'log-export', 'log-export-delete'],
  'domains/actions': ['verify', 'cert'],
  'bindings/actions': ['validate'],
  'cloudfs/actions': ['rotate-meta-token'],
  'sqldbs/tables': (t) => v.str(t, 'table', { min: 1, max: 256 }),
};
const RANGE_VALUES = ['1h', '6h', '24h', '7d'];
// Query parameters each sub-resource reads; every other route takes none (besides refresh).
const SUB_QUERY = {
  'functions/metrics': ['range'],
  'functions/logs': ['type', 'range', 'limit'],
  'sqldbs/tables': ['limit', 'offset'],
  'sqldbs/dump': ['name'],
  'kvs/keys': ['key', 'prefix', 'cursor', 'limit'],
};

/** A table entry for a name from the URL: own properties only, never inherited ones such as `constructor`. */
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

/** Query parameters: only the named ones are allowed, each at most 2 kB. */
function query(url, allowed) {
  const out = {};
  for (const [k, val] of url.searchParams) {
    if (k === 'refresh') continue;
    if (!allowed.includes(k)) throw v.httpError(400, `Unknown query parameter: ${k}`);
    out[k] = v.str(val, k, { max: 2048 });
  }
  return out;
}

async function edgeRoutes(req, res, s, parts, url) {
  if (parts.length < 2) return notFound(res);
  const profile = activeProfile(s);
  if (!profile) return send(res, 400, { error: 'No active profile. Add one under Profiles.' });
  // Networks, WireGuard Interfaces, peers and DNS servers: lib/access.js checks every id and body.
  if (parts[1] === 'networks') {
    if (parts.length > 8) return notFound(res);
    query(url, parts.length === 3 && parts[2] === 'regions' ? ['service'] : []);
    if (url.searchParams.has('service')) v.oneOf(url.searchParams.get('service'), 'service', access.SERVICES);
    return send(res, 200, await access.networkRoute(profile, req.method, parts.slice(2), url.searchParams, () => readBody(req, 1e4)));
  }
  if (parts.length > 5) return notFound(res);
  const owner = s.vault.id;
  const force = v.oneOf(url.searchParams.get('refresh') ?? undefined, 'refresh', ['0', '1'], '0') === '1';
  const [, kindName, id, sub, subId] = parts; // api, kind, id, sub, subId
  const M = req.method;

  if (kindName === 'overview' || kindName === 'regions') {
    if (parts.length !== 2) return notFound(res);
    if (M !== 'GET') return notAllowed(res);
    query(url, []);
    return send(res, 200, await edge[kindName](profile, { force }));
  }
  if (kindName === 'explorer') {
    if (parts.length !== 2) return notFound(res);
    if (M !== 'POST') return notAllowed(res);
    query(url, []);
    const body = await readBody(req);
    const method = v.oneOf(typeof body.method === 'string' ? body.method.toUpperCase() : body.method, 'method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], 'GET');
    const p = v.str(body.path, 'path', { min: 1, max: 4096 });
    v.apiPath(p.split('?')[0]);
    if (body.body !== undefined && body.body !== null && typeof body.body !== 'string' && typeof body.body !== 'object') throw v.httpError(400, 'body must be JSON text or an object');
    return send(res, 200, await edge.explore(profile, { method, path: p, body: body.body }));
  }
  if (kindName === 'jobs') {
    if (parts.length > 3) return notFound(res);
    if (M !== 'GET') return notAllowed(res);
    query(url, []);
    return send(res, 200, id ? edge.getJob(owner, v.edgeId(id, 'job id')) : { jobs: edge.listJobs(owner) });
  }

  edge.kind(kindName);
  if (!id) {
    query(url, []);
    if (M === 'GET') return send(res, 200, { items: await edge.list(profile, kindName, { force }) });
    if (M === 'POST') return send(res, 200, { item: await edge.create(profile, kindName, await readBody(req)) });
    return notAllowed(res);
  }
  v.edgeId(id);
  if (!sub) {
    if (M !== 'DELETE') query(url, []);
    if (M === 'GET') return send(res, 200, await (own(DETAIL, kindName) || ((p, i) => edge.genericDetail(p, kindName, i)))(profile, id));
    if (M === 'PATCH') return send(res, 200, { item: await edge.update(profile, kindName, id, await readBody(req)) });
    if (M === 'DELETE') {
      const del = query(url, kindName === 'sqldbs' ? ['force'] : []);
      return send(res, 200, await edge.remove(profile, kindName, id, { force: v.oneOf(del.force, 'force', ['0', '1'], '0') === '1' }));
    }
    return notAllowed(res);
  }
  const methods = own(SUBS['*'], sub) || own(own(SUBS, kindName) || {}, sub);
  if (!methods) return notFound(res);
  if (!methods.includes(M)) return notAllowed(res);
  const subRule = own(SUB_IDS, `${kindName}/${sub}`);
  if (subId === undefined ? subRule : !subRule) return notFound(res);
  if (Array.isArray(subRule) && !subRule.includes(subId)) return notFound(res);
  if (typeof subRule === 'function') subRule(subId);
  const q = query(url, own(SUB_QUERY, `${kindName}/${sub}`) || []);

  if (sub === 'duplicate') return send(res, 200, await edge.duplicate(profile, owner, kindName, id, await readBody(req)));
  if (sub === 'raw') return send(res, 200, await edge.get(profile, kindName, id));

  if (kindName === 'functions') {
    if (sub === 'metrics') {
      return send(res, 200, await edge.functionMetrics(profile, id, v.oneOf(q.range, 'range', RANGE_VALUES, '24h')));
    }
    if (sub === 'logs') {
      return send(res, 200, await edge.functionLogs(profile, id, {
        type: v.oneOf(q.type, 'type', ['runtime', 'invocations'], 'runtime'),
        range: v.oneOf(q.range, 'range', RANGE_VALUES, '24h'),
        limit: v.int(q.limit, 'limit', { min: 1, max: 250, def: 100 }),
      }));
    }
    if (sub === 'revisions') return send(res, 200, { revisions: await edge.functionRevisions(profile, id) });
    if (sub === 'region-check') return send(res, 200, await edge.functionRegionCheck(profile, id));
    if (sub === 'access') return send(res, 200, await access.functionAccess(profile, id));
    if (sub === 'actions') {
      const body = await readBody(req, 1e5);
      if (subId === 'rollback') v.edgeId(body.revision_id, 'revision');
      if (subId === 'log-export') {
        v.str(body.endpoint, 'endpoint', { min: 1, max: 2048 });
        if (body.headers !== undefined && !(v.isPlainObject(body.headers) && Object.keys(body.headers).length <= 50)) throw v.httpError(400, 'headers must be an object of at most 50 headers');
      }
      return send(res, 200, { result: await edge.functionAction(profile, id, subId, body) });
    }
  }
  if (kindName === 'sqldbs') {
    if (sub === 'query') {
      const body = await readBody(req);
      const sql = v.str(body.sql, 'sql', { min: 1, max: 1e6 });
      const params = body.params ?? [];
      if (!Array.isArray(params) || params.length > 1000 || !params.every((x) => x === null || ['string', 'number', 'boolean'].includes(typeof x))) {
        throw v.httpError(400, 'params must be a list of at most 1000 strings, numbers, booleans or nulls');
      }
      return send(res, 200, await edge.query(profile, id, sql, params));
    }
    if (sub === 'tables') {
      return send(res, 200, await edge.tableRows(profile, id, subId, {
        limit: v.int(q.limit, 'limit', { min: 1, max: 500, def: 50 }),
        offset: v.int(q.offset, 'offset', { min: 0, def: 0 }),
      }));
    }
    if (sub === 'dump') {
      const sql = await edge.dump(profile, id);
      const name = String(q.name || id).replace(/[^\w.-]/g, '_').slice(0, 100);
      return send(res, 200, sql, 'application/sql; charset=utf-8', { 'content-disposition': `attachment; filename="${name}.sql"` });
    }
  }
  if (kindName === 'kvs' && sub === 'keys') {
    if (M === 'PUT') {
      const body = await readBody(req, 26e6);
      return send(res, 200, await edge.kvPut(profile, id, v.str(body.key, 'key', { min: 1, max: 512 }), v.str(body.value, 'value', { max: 25e6 })));
    }
    if (M === 'DELETE') return send(res, 200, await edge.kvDelete(profile, id, v.str(q.key, 'key', { min: 1, max: 512 })));
    if (q.key !== undefined) return send(res, 200, await edge.kvGet(profile, id, v.str(q.key, 'key', { min: 1, max: 512 })));
    return send(res, 200, await edge.kvKeys(profile, id, {
      prefix: v.str(q.prefix ?? '', 'prefix', { max: 512 }),
      cursor: v.str(q.cursor ?? '', 'cursor', { max: 2048 }),
      limit: v.int(q.limit, 'limit', { min: 1, max: 1000, def: 200 }),
    }));
  }
  if (kindName === 'domains' && sub === 'actions') return send(res, 200, { result: await edge.domainAction(profile, id, subId, await readBody(req, 1e5)) });
  if (kindName === 'bindings' && sub === 'actions') return send(res, 200, { result: await edge.bindingAction(profile, id, subId) });
  if (kindName === 'cloudfs' && sub === 'actions') return send(res, 200, { result: await edge.cloudfsAction(profile, id, subId) });
  return notFound(res);
}

function splitPath(pathname) {
  try {
    return pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    throw v.httpError(400, 'Invalid path');
  }
}

/** Every key of the signed-in vault, so an error can never echo one back. */
function vaultKeys(req) {
  const s = getSession(cookies(req)[COOKIE]);
  return s ? s.vault.data.profiles.map((p) => p.apiKey) : [];
}

const server = http.createServer(async (req, res) => {
  try {
    if (!hostAllowed(req)) return send(res, 403, { error: 'Forbidden host' });
    const url = new URL(req.url, 'http://x');
    const isApi = url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/');
    if (isApi) {
      if (!originAllowed(req)) return send(res, 403, { error: 'Cross-site request refused' });
      // Mutations need a custom header, which a cross-site form cannot send.
      if (req.method !== 'GET' && req.headers['x-panel'] !== '1') return send(res, 403, { error: 'Forbidden' });
      const parts = splitPath(url.pathname);
      // Only Edge routes read query parameters (refresh aside); elsewhere they are refused.
      if (parts[0] !== 'api' || parts[1] === 'profiles') query(url, []);
      if (parts[0] === 'auth') return await authRoutes(req, res, parts);
      const s = getSession(cookies(req)[COOKIE]);
      if (!s) return send(res, 401, { error: 'Not signed in' });
      if (req.method !== 'GET' && !csrfOk(req, s)) return send(res, 403, { error: 'Session token mismatch. Reload the page.' });
      if (parts[1] === 'profiles') return await profileRoutes(req, res, s, parts);
      return await edgeRoutes(req, res, s, parts, url);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    const rel = url.pathname === '/' ? 'index.html' : path.normalize(decodeURIComponent(url.pathname));
    const file = path.join(PUBLIC, rel);
    // Only files inside public/, and no dot files.
    if (!file.startsWith(PUBLIC + path.sep) || file.slice(PUBLIC.length).split(path.sep).some((x) => x.startsWith('.'))) return send(res, 404, 'Not found', 'text/plain');
    let stat;
    try { stat = fs.statSync(file); } catch { stat = null; }
    if (!stat?.isFile()) return send(res, 404, 'Not found', 'text/plain');
    const content = fs.readFileSync(file);
    return send(res, 200, req.method === 'HEAD' ? '' : content, TYPES[path.extname(file)] || 'application/octet-stream');
  } catch (err) {
    let status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (err instanceof URIError) status = 400;
    if (status === 500) logError(err);
    let message = status === 500 ? 'Internal error. The details are in the panel server log.' : err.message;
    // A 401 from Telnyx is about the profile's key, not the panel session.
    if (err instanceof edge.TelnyxError && status === 401) { status = 424; message = `Telnyx rejected this profile's API key: ${message}`; }
    const keys = vaultKeys(req);
    const telnyx = err.body?.errors ? JSON.parse(v.redact(JSON.stringify(err.body.errors), keys)) : undefined;
    if (res.headersSent) return res.destroy();
    // After a 413 the rest of the upload is not read: close the connection.
    if (status === 413 && !req.complete) res.on('finish', () => req.destroy());
    return send(res, status, { error: v.redact(message, keys), telnyx, upstream: err instanceof edge.TelnyxError ? err.status : undefined }, 'application/json', status === 413 ? { connection: 'close' } : {});
  }
});

server.headersTimeout = 30_000;
server.requestTimeout = 300_000;

process.on('unhandledRejection', (e) => logError(e));

// The desktop apps hold our stdin open; when it exits, even by crashing, stdin closes and so do we.
if (process.env.EDGE_CP_EXIT_WITH_PARENT === '1') {
  process.stdin.on('end', () => process.exit(0)).on('error', () => process.exit(0)).resume();
}

server.listen(PORT, HOST, () => {
  console.log(`Telnyx Edge Control Panel on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${server.address().port}  (API ${API_BASE})`);
});

export default server;
