// Input checks shared by the server and the Telnyx client. Every check either
// returns the cleaned value or throws an error with an HTTP status (400 by default).

import crypto from 'node:crypto';

export const httpError = (status, message) => Object.assign(new Error(message), { status });
const bad = (message) => httpError(400, message);

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** A JSON request body must be an object. */
export function body(v) {
  if (!isPlainObject(v)) throw bad('The request body must be a JSON object');
  return v;
}

/** A string of bounded length; `optional` turns undefined/null into undefined. */
export function str(v, name, { max = 1000, min = 0, pattern, optional = false, trim = false } = {}) {
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw bad(`${name} is required`);
  }
  if (typeof v !== 'string') throw bad(`${name} must be text`);
  const s = trim ? v.trim() : v;
  if (s.length < min || s.length > max) throw bad(`${name} must be ${min}–${max} characters`);
  if (/[\0]/.test(s)) throw bad(`${name} contains a null character`);
  if (pattern && !pattern.test(s)) throw bad(`${name} is not valid`);
  return s;
}

/** An integer query parameter, clamped to a range; missing or empty gives `def`. */
export function int(v, name, { min = 0, max = Number.MAX_SAFE_INTEGER, def } = {}) {
  if (v === undefined || v === null || v === '') return def;
  const s = String(v);
  if (!/^-?\d{1,15}$/.test(s)) throw bad(`${name} must be a whole number`);
  const n = Number(s);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}`);
  return n;
}

/** One of a fixed list; missing gives `def`. */
export function oneOf(v, name, list, def) {
  if (v === undefined || v === null || v === '') return def;
  if (!list.includes(v)) throw bad(`${name} must be one of: ${list.join(', ')}`);
  return v;
}

/** Ids of Telnyx Edge objects. Dot-only ids would walk up the API path. */
export function edgeId(v, name = 'id') {
  if (typeof v !== 'string' || !/^[\w.:@-]{1,200}$/.test(v) || /^\.+$/.test(v)) throw bad(`Invalid ${name}`);
  return v;
}

/** Profile ids are 12 hex characters (see lib/vault.js). */
export function profileId(v) {
  if (typeof v !== 'string' || !/^[0-9a-f]{12}$/.test(v)) throw httpError(404, 'Profile not found');
  return v;
}

/** Shape of a Telnyx API key, before it is checked live. */
export const validKey = (k) => typeof k === 'string' && /^[\w.~+/=-]{16,300}$/.test(k.trim());

/** Profile name: optional, text, at most 60 characters once trimmed (lib/vault.js trims). */
export const profileName = (v) => str(v, 'Name', { max: 200, optional: true });

/**
 * A path on the Telnyx API. Only /v2/ paths, no query or fragment, no backslashes,
 * whitespace or control characters, and no segment that is (or decodes to) "." or "..",
 * because fetch() resolves those before sending and would leave the intended endpoint.
 */
export function apiPath(p) {
  if (typeof p !== 'string' || p.length > 2048 || !p.startsWith('/v2/')) throw bad('Invalid Telnyx API path');
  if (/[?#\\\s\x00-\x1f\x7f]/.test(p) || p.includes('//')) throw bad('Invalid Telnyx API path');
  for (const seg of p.split('/')) {
    let d;
    try { d = decodeURIComponent(seg); } catch { throw bad('Invalid Telnyx API path'); }
    if (/(^|[/\\])\.\.?([/\\]|$)/.test(d)) throw bad('Invalid Telnyx API path');
  }
  return p;
}

// Telnyx API keys look like KEY<hex/base62>_<secret>. Anything that looks like a key or a
// bearer token is masked before it is logged or sent back in an error.
const KEY_RE = /\bKEY[0-9A-Za-z]{8,}_[0-9A-Za-z_-]{4,}/g;
const BEARER_RE = /(Bearer\s+)[\w.~+/=-]{8,}/gi;

export function redact(text, extra = []) {
  let s = String(text ?? '');
  for (const k of extra) if (k && k.length >= 8) s = s.split(k).join('[redacted]');
  return s.replace(BEARER_RE, '$1[redacted]').replace(KEY_RE, 'KEY[redacted]');
}

/** Constant-time string comparison for tokens. */
export function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Client address for throttling. IPv4-mapped IPv6 is folded into IPv4, and IPv6 is
 * grouped by /64, since one host usually controls a whole /64.
 */
export function ipBucket(ip) {
  let a = String(ip || 'unknown').toLowerCase();
  if (a.startsWith('::ffff:') && a.includes('.')) a = a.slice(7);
  if (!a.includes(':')) return a;
  a = a.split('%')[0];
  const [head, tail = ''] = a.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = a.includes('::') ? [...h, ...Array(Math.max(8 - h.length - t.length, 0)).fill('0'), ...t] : h;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '') || '0').join(':')}::/64`;
}
