// Minimal Telnyx REST client. Every call is made with the caller's own API key;
// the panel never holds a key of its own.

import { USER_AGENT } from './version.js';
import { apiPath, redact } from './validate.js';

/**
 * The one place keys are sent. TELNYX_API_BASE exists for tests and must be https,
 * or plain http on a loopback address (a local mock). It has no path, query or user info.
 */
export function apiBase(value = 'https://api.telnyx.com') {
  let u;
  try { u = new URL(value); } catch { throw new Error(`TELNYX_API_BASE is not a URL: ${value}`); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loopback))) throw new Error('TELNYX_API_BASE must be https:// (or http:// on a loopback address)');
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) throw new Error('TELNYX_API_BASE must be a bare origin, like https://api.telnyx.com');
  return u.origin;
}

export const API_BASE = apiBase(process.env.TELNYX_API_BASE || undefined);
const TIMEOUT = +(process.env.TELNYX_TIMEOUT_MS || 30000);

export class TelnyxError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function errorMessage(status, body) {
  const e = body?.errors?.[0];
  if (e) return redact([e.title, e.detail].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(': '));
  if (typeof body === 'string' && body.trim()) return redact(body.trim().slice(0, 300));
  return `Telnyx API returned HTTP ${status}`;
}

/** Build "a=1&page[size]=2" without escaping the brackets Telnyx expects. */
export function qs(query = {}) {
  const parts = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k).replace(/%5B/gi, '[').replace(/%5D/gi, ']')}=${encodeURIComponent(v)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/**
 * Call the Telnyx API. `body` is sent as JSON, `text` as text/plain.
 * Returns { status, data, ms } where data is parsed JSON, raw text or null.
 * Throws TelnyxError on HTTP >= 400 unless `raw` is set.
 */
export async function call(apiKey, method, path, { query, body, text, headers: extra, raw = false, timeout = TIMEOUT } = {}) {
  if (!apiKey) throw new TelnyxError(401, 'No API key for this profile');
  apiPath(path);
  // Extra headers (such as Idempotency-Key) go first, so they can never replace the key.
  const headers = { ...extra, Authorization: `Bearer ${apiKey}`, Accept: 'application/json', 'User-Agent': USER_AGENT };
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  else if (text !== undefined) { headers['Content-Type'] = 'text/plain'; payload = String(text); }
  const started = Date.now();
  let res;
  try {
    // Redirects are not followed: the key must only ever go to API_BASE.
    res = await fetch(API_BASE + path + qs(query), { method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw new TelnyxError(502, `Could not reach Telnyx: ${e.name === 'TimeoutError' ? 'timed out' : redact(e.cause?.code || e.message)}`);
  }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new TelnyxError(502, `Telnyx answered with a redirect (HTTP ${res.status}), which the panel does not follow`);
  }
  const ms = Date.now() - started;
  const type = res.headers.get('content-type') || '';
  const bodyText = res.status === 204 ? '' : await res.text();
  let data = bodyText;
  if (bodyText && (type.includes('json') || /^[[{]/.test(bodyText.trim()))) {
    try { data = JSON.parse(bodyText); } catch { /* keep text */ }
  }
  if (!bodyText) data = null;
  if (res.status >= 400 && !raw) throw new TelnyxError(res.status, errorMessage(res.status, data), data);
  return { status: res.status, data, ms, type };
}

/** Fetch every page of a page[number]/page[size] collection. */
export async function listAll(apiKey, path, { pageSize = 100, maxPages = 20, query = {} } = {}) {
  const items = [];
  for (let page = 1; page <= maxPages; page++) {
    const { data } = await call(apiKey, 'GET', path, { query: { ...query, 'page[number]': page, 'page[size]': pageSize } });
    const rows = Array.isArray(data?.data) ? data.data : [];
    items.push(...rows);
    const total = data?.meta?.total_pages;
    if (!rows.length || !total || page >= total) break;
  }
  return items;
}

/** A key is accepted when an Edge Compute read succeeds with it. */
export async function checkKey(apiKey) {
  try {
    const { data } = await call(apiKey, 'GET', '/v2/compute/funcs', { query: { 'page[number]': 1, 'page[size]': 1 }, timeout: 15000 });
    return { ok: true, functions: data?.meta?.total_results ?? null };
  } catch (e) {
    if (e.status === 401 || e.status === 403) return { ok: false, status: 401, error: 'Telnyx rejected this API key' };
    return { ok: false, status: e.status || 502, error: e.message };
  }
}
