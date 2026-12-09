// Telnyx Edge Control Panel — single-page UI, no build step.
//
// Every element is built with DOM APIs (h() below). Nothing from Telnyx, the
// user or the URL is ever parsed as HTML: strings always become text nodes.

import { HELP, NAV, TABS, TOPICS } from './help.js';
import { ACCESS_TAB, NETWORKS_PAGE, renderFunctionAccess, renderNetworks, renderNetworkDetail } from './access.js';

const root = document.getElementById('root');

// In the desktop apps, sign-in keys are kept by the OS (macOS Keychain, Windows
// Credential Manager) through a native shell. The page only ever sends it a key
// the user typed; saved keys never come back.
const MAC_BRIDGE = window.webkit?.messageHandlers?.edgeNative;
const WIN_BRIDGE = window.chrome?.webview; // WebView2
const NATIVE = !!(MAC_BRIDGE || WIN_BRIDGE);
const DEVICE = WIN_BRIDGE ? 'PC' : 'Mac';
const KEYSTORE = WIN_BRIDGE ? 'Windows Credential Manager' : 'macOS Keychain';
const pendingNative = new Map();
let nativeSeq = 0;
function native(cmd, args = {}) {
  if (MAC_BRIDGE) return MAC_BRIDGE.postMessage({ cmd, ...args });
  // WebView2 messages have no replies, so match them up by id.
  return new Promise((resolve, reject) => {
    const id = ++nativeSeq;
    pendingNative.set(id, { resolve, reject });
    WIN_BRIDGE.postMessage({ id, cmd, ...args });
  });
}
WIN_BRIDGE?.addEventListener('message', (e) => {
  const m = e.data || {};
  const p = m.id && pendingNative.get(m.id);
  if (p) { pendingNative.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m.value); return; }
  if (m.event) window.dispatchEvent(new CustomEvent('edge-native', { detail: m }));
});
const S = { me: null, overview: null, seq: 0, menuOpen: false, filter: '', version: '' };

// ---------- element builder ----------

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const enc = encodeURIComponent;

// Links may only point inside the panel or at http(s) addresses.
const SAFE_URL = /^(https?:\/\/|#|\/(?!\/)|mailto:)/i;
const safeUrl = (u) => (SAFE_URL.test(String(u ?? '')) ? String(u) : '#');
// Set as properties, not attributes, so they reflect the live state.
const PROPS = new Set(['value', 'checked', 'selected', 'disabled', 'multiple']);

/** Flatten children: arrays nest, null/undefined/false/'' are dropped, everything else becomes a node or text. */
const kids = (list) => list.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false && x !== '').map((x) => (x instanceof Node ? x : String(x)));

/**
 * Build an element: h('div.card.wide', { title: 'x', onclick: fn, data: { id } }, 'text', child, [more]).
 * `props` is optional. Strings are always text, never HTML. `class` adds classes,
 * `style` is an object, `data` fills dataset, `on<event>` adds a listener, and
 * href/src only accept panel-relative or http(s) URLs.
 */
function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props === null || props === undefined || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { children.unshift(props); props = {}; }
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'data') for (const [dk, dv] of Object.entries(v)) { if (dv !== null && dv !== undefined) el.dataset[dk] = String(dv); }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'href' || k === 'src') el.setAttribute(k, safeUrl(v));
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...kids(children));
  return el;
}

/** A new element whose content is set as text or child nodes, never parsed as HTML. */
const node = (tag, cls = '', content = '') => h(tag, { class: cls || null }, content);

/** Replace an element's content with nodes or text. */
const fill = (el, ...children) => { el.replaceChildren(...kids(children)); return el; };

/** Plain text with `code` and **bold** markers, built as text nodes so it never becomes HTML. */
function helpText(s) {
  const frag = document.createDocumentFragment();
  for (const part of String(s ?? '').split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
    if (/^`.+`$/.test(part)) frag.append(node('code', '', part.slice(1, -1)));
    else if (/^\*\*.+\*\*$/.test(part)) frag.append(node('b', '', part.slice(2, -2)));
    else if (part) frag.append(part);
  }
  return frag;
}

// Icon shapes: constant SVG element specs, built with createElementNS.
const ICONS = {
  home: '<path d="M3 11 12 3l9 8"/><path d="M5 10v10h14V10"/>',
  fn: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  kv: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 9.2-9.2M17 6l3 3M14 9l2 2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  map: '<path d="m9 4-6 2v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  net: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v4m0 0-6 6m6-6 6 6"/>',
  actor: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9z"/>',
  terminal: '<path d="m5 7 5 5-5 5M12 19h7"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 8M22 21a7 7 0 0 0-5-6.7"/>',
  jobs: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  ext: '<path d="M14 3h7v7M10 14 21 3M19 14v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6"/>',
  play: '<path d="m6 4 14 8-14 8z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
};
const SVG = 'http://www.w3.org/2000/svg';
function icon(n) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [, tag, attrs] of (ICONS[n] || '').matchAll(/<(\w+)([^>]*)\/>/g)) {
    const shape = document.createElementNS(SVG, tag);
    for (const [, k, v] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) shape.setAttribute(k, v);
    svg.append(shape);
  }
  return svg;
}

// ---------- formatting ----------

const dash = () => node('span', 'muted', '—');
const fmtDate = (v) => {
  if (!v) return dash();
  const d = new Date(v);
  if (Number.isNaN(+d)) return String(v);
  return h('span', { title: d.toISOString() }, d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
};
const ago = (v) => {
  const t = new Date(v).getTime();
  if (!Number.isFinite(t)) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};
const bytes = (n) => {
  if (n === null || n === undefined || n === '') return '—';
  n = +n;
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
};
const statusClass = (s) => {
  s = String(s || '').toLowerCase();
  if (/fail|error|invalid|expired|rejected/.test(s)) return 'bad';
  if (/_ok$|^ok$|ready|active|success|verified|issued|deployed|valid/.test(s)) return 'ok';
  if (/ing$|pending|queued|created|unverified|provision|needs_/.test(s)) return 'warn';
  return '';
};
const chip = (s, cls = statusClass(s)) => (s ? node('span', `chip ${cls}`.trim(), String(s)) : dash());
const plain = (s) => node('span', 'chip plain', String(s));
const code = (s) => h('code.copy', { data: { copy: s }, title: 'Click to copy' }, String(s ?? ''));
const mono = (s, cls = '') => node('span', `mono ${cls}`.trim(), String(s ?? ''));
const httpsUrl = (u) => (u ? (/^https?:\/\//.test(u) ? u : `https://${u}`) : '');
/** A link that opens outside the panel, in the browser. */
const extLink = (href, label, props = {}) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', ...props }, label);

/** JSON, pretty printed and colored, built from text nodes. */
function jsonBlock(v) {
  const text = JSON.stringify(v, null, 2) ?? 'null';
  const pre = h('pre.code.json');
  const re = /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) pre.append(text.slice(at, m.index));
    const [all, str, colon, lit] = m;
    if (str) pre.append(node('span', colon ? 'k' : 's', str), colon || '');
    else pre.append(node('span', lit ? 'b' : 'n', all));
    at = m.index + all.length;
  }
  pre.append(text.slice(at));
  return pre;
}

const spinner = () => node('span', 'spinner');
const loading = () => h('div.loading', spinner());
const empty = (...msg) => h('div.empty', ...msg);
const note = (msg, cls = 'bad') => node('div', `note ${cls}`, msg);

function toast(msg, bad = false) {
  const el = node('div', `toast${bad ? ' bad' : ''}`, String(msg));
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}

class ApiError extends Error {}

async function api(method, path, body, { text = false } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') { headers['X-Panel'] = '1'; headers['X-CSRF'] = S.me?.csrf || ''; }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  if (res.status === 401 && !path.startsWith('/auth/')) { S.me = null; renderLogin('Your session ended. Sign in again.'); throw new ApiError('Not signed in'); }
  if (text && res.ok) return res.text();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new ApiError(data.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

// Delegated clicks: [data-copy] copies, a row with [data-href] opens, a click elsewhere closes the profile menu.
document.addEventListener('click', (e) => {
  const copyEl = e.target.closest('[data-copy]');
  if (copyEl) { (NATIVE ? native('copy', { text: copyEl.dataset.copy }) : navigator.clipboard?.writeText(copyEl.dataset.copy))?.then(() => toast('Copied')); return; }
  const rowEl = e.target.closest('tr[data-href]');
  if (rowEl && !e.target.closest('a,button,input,select')) location.hash = rowEl.dataset.href;
  if (S.menuOpen && !e.target.closest('.profile-switch')) closeMenu();
});

/** A button: btn('Save', onClick, { cls: 'primary', icon: 'check' }). */
function btn(label, onclick, { cls = '', ic = null, title = null, type = 'button', ...rest } = {}) {
  return h('button', { class: `btn ${cls}`.trim(), type, title, onclick: onclick && ((e) => { e.preventDefault(); e.stopPropagation(); onclick(e.currentTarget, e); }), ...rest }, ic && icon(ic), label);
}
function iconBtn(ic, title, onclick, cls = '') {
  return h('button', { class: `iconbtn ${cls}`.trim(), type: 'button', title, 'aria-label': title, onclick: (e) => { e.preventDefault(); e.stopPropagation(); onclick(e.currentTarget, e); } }, icon(ic));
}

// ---------- dialogs ----------

function fieldEl(f) {
  const id = `f_${f.name}`;
  const hint = f.hint ? node('span', 'hint', helpText(f.hint)) : null;
  const common = { name: f.name, id, required: !!f.required, placeholder: f.placeholder || null };
  if (f.type === 'checkbox') return [h('label.check', h('input', { type: 'checkbox', name: f.name, id, checked: !!f.value }), ` ${f.label}`), f.hint ? node('div', 'muted small', helpText(f.hint)) : null];
  if (f.type === 'select') return h('label.field', f.label, h('select', common, f.options.map((o) => h('option', { value: o.value, selected: o.value === f.value || !!o.selected }, o.label))), hint);
  if (f.type === 'textarea' || f.type === 'json') {
    const value = f.type === 'json' && typeof f.value === 'object' ? JSON.stringify(f.value, null, 2) : f.value ?? '';
    return h('label.field', f.label, h('textarea', { ...common, rows: f.rows || 6, class: f.type === 'json' || f.mono ? 'mono' : null, spellcheck: 'false', value }), hint);
  }
  if (f.type === 'color') {
    const input = h('input', { type: 'hidden', name: f.name, value: f.value });
    const swatches = f.options.map((c) => h('button', { type: 'button', class: c === f.value ? 'on' : null, 'aria-label': c, style: { background: c } }));
    swatches.forEach((b, i) => b.addEventListener('click', () => { swatches.forEach((x) => x.classList.toggle('on', x === b)); input.value = f.options[i]; }));
    return h('div.field', node('span', '', f.label), h('div.swatches', swatches), input);
  }
  if (f.type === 'node') return f.node;
  return h('label.field', f.label, h('input', { ...common, type: f.type || 'text', value: f.value ?? '', autocomplete: 'off', spellcheck: 'false', class: f.mono ? 'mono' : null }), hint);
}

/**
 * Show a form dialog. `body` is text or nodes. `onSubmit(values)` may throw to keep
 * the dialog open with the error shown; its return value resolves the promise.
 */
function dialog({ title, fields = [], body = null, submit = 'Save', danger = false, wide = false, onSubmit, cancel = 'Cancel', onOpen }) {
  return new Promise((resolve) => {
    const err = node('span', 'err');
    const submitBtn = submit ? h('button', { type: 'submit', class: `btn ${danger ? 'danger solid' : 'primary'}` }, submit) : null;
    const closeBtns = [];
    const form = h('form', { class: `dialog${wide ? ' wide' : ''}`, novalidate: true },
      h('div.hd', h('h2', null, title), (closeBtns[0] = h('button.iconbtn', { type: 'button', 'aria-label': 'Close' }, icon('x')))),
      h('div.bd', typeof body === 'string' ? node('p', '', body) : body, fields.map(fieldEl)),
      h('div.ft', err, cancel ? (closeBtns[1] = h('button.btn', { type: 'button' }, cancel)) : null, submitBtn));
    const bd = h('div.backdrop', form);
    document.body.append(bd);
    const close = (v) => { bd.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    bd.addEventListener('mousedown', (e) => { if (e.target === bd) close(null); });
    closeBtns.filter(Boolean).forEach((b) => b.addEventListener('click', () => close(null)));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const values = {};
      for (const f of fields) {
        const el = form.elements[f.name];
        if (!el) continue;
        if (f.type === 'checkbox') values[f.name] = el.checked;
        else if (f.type === 'json') {
          const raw = el.value.trim();
          if (!raw) values[f.name] = undefined;
          else { try { values[f.name] = JSON.parse(raw); } catch { err.textContent = `${f.label}: not valid JSON`; return; } }
        } else values[f.name] = el.value;
        if (f.required && !values[f.name]) { err.textContent = `${f.label} is required`; el.focus?.(); return; }
      }
      if (submitBtn) submitBtn.disabled = true;
      fill(err, spinner());
      try {
        const out = onSubmit ? await onSubmit(values, form) : values;
        close(out === undefined ? values : out);
      } catch (ex) {
        err.textContent = ex.message;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
    onOpen?.(bd, close);
    (form.querySelector('input:not([type=hidden]),textarea,select') || submitBtn)?.focus();
  });
}

/** Confirm a destructive action. `message` is text or nodes; with `name`, the user types it to confirm. */
function confirmDanger({ title, message, name, action = 'Delete', fields = [], onConfirm }) {
  const typed = !!name;
  return dialog({
    title,
    body: [h('p', null, message), typed ? h('p.muted.small', 'Type ', node('b', '', name), ' to confirm.') : null],
    fields: [...fields, ...(typed ? [{ name: 'confirm', label: 'Name', placeholder: name }] : [])],
    submit: action,
    danger: true,
    onSubmit: async (v) => {
      if (typed && v.confirm !== name) throw new Error('The name does not match');
      return (await onConfirm(v)) ?? true;
    },
  });
}

// ---------- kinds ----------

const KIND = {
  functions: { title: 'Functions', one: 'function', icon: 'fn', desc: 'Serverless functions running on Telnyx Edge.', typed: true },
  actors: { title: 'Actors', one: 'actor type', icon: 'actor', desc: 'Account-scoped StatefulActor types and their instances.' },
  secrets: { title: 'Secrets', one: 'secret', icon: 'lock', desc: 'Encrypted environment values for your functions. Values are write-only.' },
  bindings: { title: 'API key bindings', one: 'binding', icon: 'link', desc: 'Telnyx API key bindings injected into functions.' },
  domains: { title: 'Custom domains', one: 'domain', icon: 'globe', desc: 'Your own hostnames routed to functions.' },
  sqldbs: { title: 'SQL databases', one: 'SQL database', icon: 'db', desc: 'SQLite-compatible databases bound to functions.', typed: true },
  kvs: { title: 'KV namespaces', one: 'KV namespace', icon: 'kv', desc: 'Key-value storage bound to functions.', typed: true },
  cloudfs: { title: 'CloudFS filesystems', one: 'filesystem', icon: 'folder', desc: 'Shared POSIX filesystems backed by S3 storage. Beta.', typed: true },
};

const CLOUDFS_REGIONS = ['us-central-1', 'us-east-1', 'us-west-1'];

/** Telnyx shows a CloudFS metadata token only when it is issued, so show it once with copy buttons. */
function showMetaToken(item, title) {
  return dialog({
    title, wide: true, submit: null, cancel: 'Done',
    body: [note('Copy these now: Telnyx never shows the token again. Anyone with the metadata URL can mount the filesystem.', 'warn'),
      h('dl.kv', node('dt', '', 'Metadata token'), h('dd', null, code(item.meta_token)), node('dt', '', 'Metadata URL'), h('dd', null, code(item.meta_url || '')))],
  });
}

async function listOf(kind, force = false) {
  return (await api('GET', `/api/${kind}${force ? '?refresh=1' : ''}`)).items;
}

async function functionOptions(selected) {
  const fns = await listOf('functions').catch(() => []);
  return [{ value: '', label: '— choose a function —' }, ...fns.map((f) => ({ value: f._id, label: `${f._name} (${f.status || '?'})` }))].map((o) => ({ ...o, selected: o.value === selected }));
}

async function openCreate(kind) {
  const k = KIND[kind];
  let fields;
  switch (kind) {
    case 'functions': fields = [{ name: 'name', label: 'Function name', required: true, placeholder: 'my-function', hint: 'Creates the function record. Ship code to it with `telnyx-edge ship`. Telnyx chooses the region: it cannot be set yet.' }]; break;
    case 'sqldbs': fields = [{ name: 'name', label: 'Database name', required: true, placeholder: 'my-db', hint: 'Provisioning can take several minutes.' }]; break;
    case 'kvs': fields = [{ name: 'name', label: 'Namespace name', required: true, placeholder: 'my-kv' }]; break;
    case 'secrets': fields = [
      { name: 'secret_name', label: 'Name', required: true, placeholder: 'MY_SECRET', mono: true },
      { name: 'secret_value', label: 'Value', type: 'textarea', rows: 3, required: true, mono: true, hint: 'Stored encrypted by Telnyx. It cannot be read back.' },
    ]; break;
    case 'domains': fields = [
      { name: 'domain', label: 'Hostname', required: true, placeholder: 'api.example.com' },
      { name: 'function_id', label: 'Function', type: 'select', options: await functionOptions(), required: true },
    ]; break;
    case 'cloudfs': fields = [
      { name: 'name', label: 'Filesystem name', required: true, placeholder: 'shared-files', mono: true, hint: 'Lowercase letters, digits, `.`, `_` and `-`, up to 63 characters.' },
      { name: 'region', label: 'Region', type: 'select', value: 'us-east-1', options: CLOUDFS_REGIONS.map((r) => ({ value: r, label: r })), required: true },
    ]; break;
    case 'bindings': fields = [
      { name: 'raw', label: 'Binding (JSON body)', type: 'json', rows: 8, value: { binding_type: 'telnyx-sdk', env_name: 'TELNYX' }, hint: 'Sent as-is to `POST /v2/compute/bindings`.' },
    ]; break;
    default: toast(`${k.title} are created by shipping a function.`, true); return;
  }
  const r = await dialog({ title: `New ${k.one}`, fields, submit: 'Create', onSubmit: (v) => api('POST', `/api/${kind}`, v) });
  if (r?.item?.meta_token) await showMetaToken(r.item, 'Filesystem created');
  if (r?.item) { toast(`Created ${r.item._name || k.one}`); refreshCounts(); location.hash = r.item._id ? `#/${kind}/${enc(r.item._id)}` : `#/${kind}`; route(); }
}

async function openEdit(kind, item) {
  const k = KIND[kind];
  let fields; let title = `Edit ${k.one}`;
  switch (kind) {
    case 'functions': location.hash = `#/functions/${enc(item._id)}/settings`; return;
    case 'sqldbs':
    case 'kvs':
    case 'cloudfs': fields = [{ name: 'name', label: 'Name', value: item._name, required: true }]; title = `Rename ${k.one}`; break;
    case 'secrets': fields = [{ name: 'secret_value', label: `New value for ${item._name}`, type: 'textarea', rows: 3, required: true, mono: true, hint: 'Functions pick up the new value on their next deploy.' }]; title = 'Update secret value'; break;
    case 'domains': fields = [{ name: 'function_id', label: 'Route to function', type: 'select', options: await functionOptions(item.function_id || item.func_id), value: item.function_id || item.func_id, required: true }]; break;
    case 'bindings': {
      const { _id, _name, record_type, binding_id, created_at, updated_at, status, ...rest } = item;
      fields = [{ name: 'raw', label: 'Fields to change (JSON)', type: 'json', rows: 8, value: rest, hint: 'Sent as `PATCH /v2/compute/bindings/{id}`.' }];
      break;
    }
    default: toast(`${k.title} cannot be edited here.`, true); return;
  }
  const r = await dialog({ title, fields, onSubmit: (v) => api('PATCH', `/api/${kind}/${enc(item._id)}`, v) });
  if (r) { toast('Saved'); route(); }
}

async function openDuplicate(kind, item) {
  const k = KIND[kind];
  let fields;
  const copyName = `${item._name}-copy`;
  switch (kind) {
    case 'functions': fields = [{ name: 'name', label: 'New function name', value: copyName, required: true, hint: 'Creates a new function and copies its log export destination. Code and storage bindings come with `telnyx-edge ship`.' }]; break;
    case 'sqldbs': fields = [
      { name: 'name', label: 'New database name', value: copyName, required: true },
      { name: 'withData', label: 'Copy rows too (not only the schema)', type: 'checkbox', value: true, hint: 'Runs in the background: the new database is provisioned first, which can take several minutes.' },
    ]; break;
    case 'kvs': fields = [
      { name: 'name', label: 'New namespace name', value: copyName, required: true },
      { name: 'withData', label: 'Copy all keys and values', type: 'checkbox', value: true, hint: 'Runs in the background.' },
    ]; break;
    case 'secrets': fields = [
      { name: 'name', label: 'New secret name', value: `${item._name}_COPY`, required: true, mono: true },
      { name: 'secret_value', label: 'Value', type: 'textarea', rows: 3, required: true, mono: true, hint: 'Secret values cannot be read back, so enter the value again.' },
    ]; break;
    case 'domains': fields = [
      { name: 'name', label: 'New hostname', value: '', placeholder: `other.${item._name}`, required: true },
      { name: 'function_id', label: 'Function', type: 'select', options: await functionOptions(item.function_id || item.func_id), value: item.function_id || item.func_id, required: true },
    ]; break;
    case 'bindings': fields = [{ name: 'name', label: 'New env name', value: `${item._name}_COPY`, required: true, mono: true }]; break;
    default: toast(`${k.title} cannot be duplicated.`, true); return;
  }
  const r = await dialog({ title: `Duplicate ${k.one} “${item._name}”`, fields, submit: 'Duplicate', onSubmit: (v) => api('POST', `/api/${kind}/${enc(item._id)}/duplicate`, v) });
  if (!r) return;
  refreshCounts();
  if (r.job) return jobDialog(r.job);
  if (r.notes?.length) await dialog({ title: 'Duplicated', body: h('ul', null, r.notes.map((n) => h('li', null, helpText(n)))), submit: 'Open', cancel: 'Close', onSubmit: () => { location.hash = `#/${kind}/${enc(r.item._id)}`; } });
  else { toast('Duplicated'); if (r.item?._id) location.hash = `#/${kind}/${enc(r.item._id)}`; }
  route();
}

const DELETE_NOTE = {
  functions: 'The function stops serving traffic and its revisions are removed.',
  sqldbs: 'All tables and rows are deleted. Export a .sql dump first if you need them.',
  kvs: 'All keys and values in the namespace are deleted.',
  secrets: 'Functions that read this secret will no longer get it on their next deploy.',
  domains: 'Traffic to this hostname stops reaching the function.',
  bindings: 'Functions using this binding lose their Telnyx API credentials.',
  actors: 'Persisted actor instances of this type may be removed.',
  cloudfs: 'The filesystem, its metadata and its files are deleted. Telnyx refuses while it is provisioning or while its bucket still holds data.',
};
// Only SQL databases can be deleted while functions still bind them.
const FORCE_FIELD = { sqldbs: [{ name: 'force', label: 'Delete even if functions use it', type: 'checkbox', hint: 'Without this, Telnyx refuses while a function still binds the database.' }] };

async function doDelete(kind, item, after) {
  const k = KIND[kind];
  const ok = await confirmDanger({
    title: `Delete ${k.one}`,
    message: ['Delete ', node('b', '', item._name), `? ${DELETE_NOTE[kind] || ''}`],
    name: k.typed ? item._name : null,
    fields: FORCE_FIELD[kind] || [],
    onConfirm: (v) => api('DELETE', `/api/${kind}/${enc(item._id)}${v.force ? '?force=1' : ''}`),
  });
  if (!ok) return;
  toast(`Deleted ${item._name}`);
  refreshCounts();
  if (after) after(); else { location.hash = `#/${kind}`; route(); }
}

const jobStatus = (s) => chip(s === 'done' ? 'done_ok' : s);

async function jobDialog(id) {
  let timer;
  const box = h('div.loading', spinner());
  await dialog({
    title: 'Background job',
    body: box,
    submit: null,
    cancel: 'Close',
    wide: true,
    onOpen: (bd, close) => {
      const tick = async () => {
        if (!document.body.contains(bd)) return;
        const j = await api('GET', `/api/jobs/${enc(id)}`).catch((e) => ({ status: 'failed', error: e.message, log: [] }));
        box.className = '';
        fill(box,
          h('div.row', node('b', '', j.title || ''), ' ', jobStatus(j.status)),
          node('pre', 'code', (j.log || []).map((l) => `${new Date(l.at).toLocaleTimeString()}  ${l.msg}`).join('\n') || 'Starting…'),
          j.status === 'done' && j.result?.id && KIND[j.result.kind] ? h('a.btn.primary', { href: `#/${j.result.kind}/${enc(j.result.id)}`, onclick: () => close(null) }, `Open ${j.result.name}`) : null,
          j.error ? note(j.error) : null);
        if (j.status === 'running') timer = setTimeout(tick, 2000);
      };
      tick();
    },
  });
  clearTimeout(timer);
}

// ---------- layout ----------

// NAV (sidebar groups) and TABS (detail tabs) live in help.js, next to the help they need.
const NAV_ITEM = new Map(NAV.flatMap((g) => g.items.map(([k, label, ic]) => [k, { group: g.group, label, icon: ic }])));
const PAGE_TITLES = Object.fromEntries([...NAV_ITEM].map(([k, v]) => [k || 'overview', v.label]));

const activeProfile = () => S.me?.profiles.find((p) => p.id === S.me.activeId) || null;
const pdot = (color) => h('span.pdot', { style: { background: /^#[0-9a-f]{3,8}$/i.test(color || '') ? color : '#999' } });

function renderShell() {
  const filter = h('input', { type: 'search', class: 'search', id: 'filter', placeholder: 'Filter this page…  ( / )', autocomplete: 'off' });
  filter.addEventListener('input', (e) => { S.filter = e.target.value.toLowerCase(); applyFilter(); });
  fill(root, h('div.app', { id: 'app' },
    h('aside.nav',
      h('div.brand', h('img.logo', { src: 'telnyx-logo.svg', alt: 'Telnyx' }), h('small', node('b', '', 'Edge'), ' Control Panel')),
      h('div.profile-switch', { id: 'pswitch' }),
      h('nav', { id: 'navitems', 'aria-label': 'Main' }),
      h('div.clock', { id: 'clock', 'aria-label': 'Date and time' }),
      h('div.navfoot',
        h('span.ellipsis', { title: S.me.apiBase }, `API ${S.me.apiBase.replace(/^https?:\/\//, '')}`),
        btn('Sign out', logout, { cls: 'sm', ic: 'logout' }),
        versionLink())),
    h('div.main',
      h('header.topbar',
        iconBtn('menu', 'Menu', () => $('#app').classList.toggle('navopen'), 'only-mobile'),
        h('div.crumbs', { id: 'crumbs' }),
        filter,
        btn('Refresh', async () => { await refreshCounts(true); route(true); }, { ic: 'refresh', title: 'Reload from Telnyx' })),
      h('div.body', h('main.content', { id: 'content' }), h('aside.help', { id: 'help', 'aria-label': 'Help' })))));
  renderProfileSwitch();
  renderNav();
  tickClock();
}

const RELEASES = 'https://github.com/team-telnyx/telnyx-edge-gui/releases';

/** "Version 1.1.0", linked to that version's release notes. */
function versionLink() {
  return S.version ? extLink(`${RELEASES}/tag/v${enc(S.version)}`, `Version ${S.version}`, { class: 'version small', title: "What's in this version, and newer releases" }) : null;
}

// Sidebar clock: date on one line, time on the next.
function tickClock() {
  const el = $('#clock');
  if (!el) return;
  const now = new Date();
  fill(el, node('span', '', now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })), node('span', '', now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })));
}
setInterval(tickClock, 1000);

// ---------- page help ----------

/** The "?" next to a page title: hover or focus shows the page's scope and its Telnyx docs page. */
function helpTip(topic) {
  const t = TOPICS[topic];
  if (!t) return null;
  return h('span.qhelp', { tabindex: '0', 'aria-label': 'About this page' }, '?',
    h('span.tip', { role: 'tooltip' }, h('span', null, t.scope, t.doc ? extLink(t.doc[1], [`${t.doc[0]} `, icon('ext')]) : null)));
}

/** Which HELP entry describes the page at `parts`: a list, a detail page, or one of its tabs. */
function helpKey(parts) {
  const [first = '', id, sub, extra] = parts;
  if (!first) return 'overview';
  if (!KIND[first] || !id) return first;
  const tab = first === 'sqldbs' && sub === 'tables' ? (extra ? 'table' : '') : sub;
  const key = `${first}/detail${tab ? `/${tab}` : ''}`;
  return HELP[key] ? key : `${first}/detail`;
}

const helpOpen = () => {
  try { const v = localStorage.getItem('help'); if (v) return v === '1'; } catch { /* storage blocked */ }
  return window.innerWidth >= 1100;
};
const toggleHelp = () => { try { localStorage.setItem('help', helpOpen() ? '0' : '1'); } catch { /* storage blocked */ } renderHelp(helpKey(parseHash())); };
const tabLabel = (topic, tab) => (tab === 'table' ? 'table' : (topic === 'functions' && FUNCTION_TABS.find((t) => t.key === tab)?.label) || TABS[topic]?.find(([k]) => k === tab)?.[1] || tab || 'details');

function renderHelp(key) {
  const el = $('#help');
  if (!el) return;
  const open = helpOpen();
  el.classList.toggle('collapsed', !open);
  if (!open) { fill(el, h('button.iconbtn', { type: 'button', title: 'Show help', 'aria-expanded': 'false', onclick: toggleHelp }, icon('help'))); return; }
  const [topic, detail, tab] = key.split('/');
  const t = TOPICS[topic];
  const head = h('div.helphd', h('b', null, icon('help'), ' Help'), h('button.iconbtn', { type: 'button', title: 'Hide help', 'aria-expanded': 'true', onclick: toggleHelp }, icon('panel')));
  const body = h('div.helpbd', node('h4', '', `${KIND[topic]?.title || PAGE_TITLES[topic] || topic}${detail ? ` · ${tabLabel(topic, tab)}` : ''}`));
  if (t) body.append(node('p', 'muted', t.scope));
  for (const [heading, items] of HELP[key]?.sections || []) {
    const dl = node('dl');
    for (const [term, text] of items) dl.append(node('dt', '', term), node('dd', '', helpText(text)));
    body.append(node('h5', '', heading), dl);
  }
  // Only links to the Telnyx docs, which open in the browser.
  if (t?.doc && t.doc[1].startsWith('https://developers.telnyx.com/')) body.append(extLink(t.doc[1], [icon('ext'), ` ${t.doc[0]}`], { class: 'btn sm' }));
  el.replaceChildren(head, body);
}

// ---------- sidebar ----------

function renderProfileSwitch() {
  const p = activeProfile();
  const el = $('#pswitch');
  if (!el) return;
  fill(el, h('button.profile-btn', { type: 'button', 'aria-haspopup': 'true', onclick: (e) => { e.stopPropagation(); toggleMenu(el); } },
    pdot(p?.color),
    h('span.grow.ellipsis', node('span', 'pname', p?.name || 'No profile'), h('br'), node('span', 'phint', `key ${p?.keyHint || ''}`)),
    icon('chevron')));
}

function closeMenu() { S.menuOpen = false; $('.menu')?.remove(); }

function toggleMenu(el) {
  if (S.menuOpen) { closeMenu(); return; }
  S.menuOpen = true;
  const item = (children, onclick) => h('button', { type: 'button', onclick: (e) => { e.stopPropagation(); closeMenu(); onclick(); } }, children);
  el.append(h('div.menu',
    S.me.profiles.map((p) => item([pdot(p.color), node('span', 'grow ellipsis', p.name), node('span', 'muted small', p.keyHint), p.id === S.me.activeId ? icon('check') : null], () => switchProfile(p.id))),
    h('hr'),
    item([icon('plus'), ' Add profile…'], addProfile),
    item([icon('users'), ' Manage profiles'], () => { location.hash = '#/profiles'; }),
    item([icon('logout'), ' Sign out everywhere'], logoutAll)));
}

function renderNav() {
  const nav = $('#navitems');
  if (!nav) return;
  const first = location.hash.replace(/^#\/?/, '').split('/')[0];
  const c = S.overview?.counts || {};
  const bad = {};
  for (const a of S.overview?.attention || []) bad[a.kind] = (bad[a.kind] || 0) + 1;
  fill(nav, NAV.map((g) => h('div.navgroup', { role: 'group', 'aria-label': g.group || 'Overview' },
    g.group ? node('div', 'navhead', g.group) : null,
    g.items.map(([k, label, ic]) => h('a', { class: `navitem${first === k ? ' on' : ''}`, href: `#/${k}`, 'aria-current': first === k ? 'page' : null },
      icon(ic), ` ${label}`,
      k in c ? h('span', { class: `count${bad[k] ? ' bad' : ''}`, title: bad[k] ? `${bad[k]} need attention` : null }, String(c[k] ?? '!')) : null)))));
}

/** Breadcrumbs: profile / sidebar group / page / object / sub-page. `parts` are [label, href?] after the group. */
function setCrumbs(parts, key = parseHash()[0] || '') {
  const p = activeProfile();
  const group = NAV_ITEM.get(key)?.group;
  const items = [h('span.envtag', pdot(p?.color), p?.name || ''), group ? node('span', 'muted', group) : null,
    ...parts.map((x, i) => (i === parts.length - 1 || !x[1] ? node('b', '', x[0]) : h('a', { href: x[1] }, x[0])))].filter(Boolean);
  fill($('#crumbs'), items.flatMap((x, i) => (i ? [node('span', 'sep', '/'), x] : [x])));
  document.title = `${parts.at(-1)?.[0] || 'Overview'} · Edge Control Panel`;
}

function applyFilter() {
  const q = S.filter;
  $$('#content [data-text]').forEach((el) => { el.classList.toggle('hidden', !!q && !el.dataset.text.includes(q)); });
}

async function refreshCounts(force = false) {
  try {
    S.overview = await api('GET', `/api/overview${force ? '?refresh=1' : ''}`);
    renderNav();
  } catch { /* shown on the page itself */ }
}

async function logout() { await api('POST', '/auth/logout').catch(() => {}); S.me = null; S.overview = null; renderLogin(); }

/** End every session of this vault, in every browser and app window. */
async function logoutAll() {
  const ok = await confirmDanger({ title: 'Sign out everywhere', message: 'Ends every browser and app window signed in to this vault, including this one. Your profiles stay.', action: 'Sign out everywhere', onConfirm: () => api('POST', '/auth/logout-all') });
  if (!ok) return;
  S.me = null; S.overview = null;
  renderLogin('Signed out everywhere.');
}

async function switchProfile(id) {
  closeMenu();
  if (id === S.me.activeId) return;
  S.me = await api('POST', `/api/profiles/${enc(id)}/activate`);
  S.overview = null;
  renderProfileSwitch();
  toast(`Switched to ${activeProfile()?.name}`);
  // Object ids belong to one account, so leave any detail page.
  const first = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (KIND[first] && location.hash.split('/').length > 2) location.hash = `#/${first}`;
  refreshCounts();
  route();
}

async function addProfile() {
  const r = await dialog({
    title: 'Add profile',
    body: node('p', 'muted', 'A profile is a named Telnyx API key. The key is checked against Telnyx before it is saved, encrypted, in your vault.'),
    fields: [
      { name: 'name', label: 'Profile name', required: true, placeholder: 'Production' },
      { name: 'apiKey', label: 'Telnyx API key', type: 'password', required: true, placeholder: 'KEY…', mono: true },
      { name: 'color', label: 'Color', type: 'color', options: S.me.colors, value: S.me.colors[S.me.profiles.length % S.me.colors.length] },
      { name: 'activate', label: 'Switch to it now', type: 'checkbox', value: true },
    ],
    submit: 'Verify & add',
    onSubmit: (v) => api('POST', '/api/profiles', { name: v.name, apiKey: v.apiKey, color: v.color }).then((res) => ({ ...res, activate: v.activate })),
  });
  if (!r) return;
  S.me = { ...S.me, profiles: r.profiles, activeId: r.activeId };
  toast(`Added ${r.profile.name}`);
  if (r.activate) await switchProfile(r.profile.id);
  else { renderProfileSwitch(); route(); }
}

// ---------- page building blocks ----------

/**
 * The head every page shares: icon, title, ? help, an optional count or status
 * chip, a one-line description and the page's action buttons on the right.
 */
function pageHead({ ic, title, topic, count = null, status = null, desc = null, actions = [] }) {
  return h('div.pagehead',
    h('div', h('h1', null, ic ? icon(ic) : null, ic ? ' ' : null, title, ' ', helpTip(topic), count !== null ? [' ', plain(count)] : null, status ? [' ', chip(status)] : null),
      desc ? h('p', null, desc) : null),
    actions.length ? h('div.actions', actions) : null);
}

/** A card: title, body and optional header extras (right-aligned). */
function card(title, body, extra = null, { flush = false } = {}) {
  const head = title === null && !extra ? null : h('div.hd', h('h3', null, title), extra ? h('div.hdx', extra) : null);
  return h('div.card', head, h('div', { class: flush ? 'bd flush' : 'bd' }, body));
}

const tabs = (base, list, on) => h('nav.tabs', { 'aria-label': 'Sections' }, list.map(([k, label]) => h('a', { href: `${base}${k ? `/${k}` : ''}`, class: (on || '') === k ? 'on' : null, 'aria-current': (on || '') === k ? 'page' : null }, label)));

/** A table: headers (text, or [text, class]), then rows { cells, href?, onclick?, text?, id? }. A cell is text, nodes, { v, cls } or a <td>. */
function table(headers, rows, { cls = '' } = {}) {
  return h('div.tablewrap', h('table', { class: `t ${cls}`.trim() },
    headers ? h('thead', h('tr', headers.map((x) => (Array.isArray(x) ? h('th', { class: x[1] }, x[0]) : h('th', null, x))))) : null,
    h('tbody', rows.map((r) => h('tr', { class: r.href || r.onclick ? 'link' : null, onclick: r.onclick && ((e) => { if (!e.target.closest('a,button,input,select')) r.onclick(e); }), data: { href: r.href, text: r.text, id: r.id } },
      r.cells.map((c) => (c instanceof HTMLTableCellElement ? c : c && typeof c === 'object' && !(c instanceof Node) && !Array.isArray(c) && 'v' in c ? h('td', { class: c.cls }, c.v) : h('td', null, c))))))));
}

/** Telnyx's fields for one object, labelled, with dates, statuses, ids and URLs made readable. */
function fieldsTable(item, skip = []) {
  const hidden = new Set(['_id', '_name', 'record_type', ...skip]);
  const rows = Object.entries(item).filter(([k]) => !hidden.has(k));
  return h('dl.kv', rows.flatMap(([k, v]) => {
    let val;
    if (v === null || v === undefined || v === '') val = dash();
    else if (typeof v === 'object') val = Array.isArray(v) && !v.length ? node('span', 'muted', 'none') : jsonBlock(v);
    else if (/_at$/.test(k)) val = [fmtDate(v), ' ', node('span', 'muted small', ago(v))];
    else if (/status$/.test(k)) val = chip(v);
    else if (/(^|_)id$/.test(k)) val = code(v);
    else if (k === 'invoke_url') val = extLink(httpsUrl(v), [String(v), ' ', icon('ext')]);
    else val = String(v);
    return [node('dt', '', k), h('dd', null, val)];
  }));
}

function dataTable(columns, rows, { empty: none = 'No rows.' } = {}) {
  if (!rows.length) return empty(none);
  const cell = (v) => {
    if (v === null || v === undefined) return node('span', 'muted', 'NULL');
    if (typeof v === 'object') v = JSON.stringify(v);
    const s = String(v);
    return s.length > 160 ? h('span', { title: s.slice(0, 2000) }, `${s.slice(0, 160)}…`) : s;
  };
  return table(columns, rows.map((r) => ({ text: JSON.stringify(r).toLowerCase().slice(0, 4000), cells: columns.map((c) => ({ v: cell(r[c]), cls: 'mono small' })) })));
}

// ---------- router ----------

const PAGES = {};

function parseHash() {
  return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
}

async function route(force = false) {
  if (!S.me) return;
  const parts = parseHash();
  const seq = ++S.seq;
  $('#app')?.classList.remove('navopen');
  renderNav();
  renderHelp(helpKey(parts));
  const content = $('#content');
  fill(content, loading());
  const first = parts[0] || '';
  // Top-level pages are the sidebar's; PAGES also holds internal handlers (list, *Detail) that are not routes.
  const page = first === '' ? PAGES.overview : KIND[first] ? (parts[1] ? PAGES[`${first}Detail`] || PAGES.genericDetail : PAGES.list) : NAV_ITEM.has(first) && Object.hasOwn(PAGES, first) ? PAGES[first] : null;
  if (!page) { fill(content, empty('Page not found.')); setCrumbs([['Not found']]); return; }
  try {
    await page({ parts, kind: first, id: parts[1], sub: parts[2], extra: parts[3], force, content, alive: () => seq === S.seq });
    if (seq === S.seq) applyFilter();
  } catch (e) {
    if (seq !== S.seq || e instanceof ApiError && e.message === 'Not signed in') return;
    fill(content, card('Something went wrong', [note(e.message), e.data?.telnyx ? jsonBlock(e.data.telnyx) : null]));
  }
}
window.addEventListener('hashchange', () => route());
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input,textarea,select') && !$('.backdrop')) { e.preventDefault(); $('#filter')?.focus(); }
});

// ---------- overview ----------

PAGES.overview = async ({ content, force, alive }) => {
  setCrumbs([['Overview']]);
  const o = await api('GET', `/api/overview${force ? '?refresh=1' : ''}`);
  if (!alive()) return;
  S.overview = o;
  renderNav();
  const p = activeProfile();
  const kpi = (k) => {
    const st = Object.entries(o.statuses[k] || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return h('a.card.kpi', { href: `#/${k}` }, h('span.l', icon(KIND[k].icon), ` ${KIND[k].title}`), node('span', 'v', String(o.counts[k] ?? '—')),
      h('span.small.muted', o.errors[k] ? node('span', 'lvl-error', o.errors[k]) : st.map(([s, c]) => `${c} ${s}`).join(' · ') || ' '));
  };
  const icoName = (a) => [icon(KIND[a.kind]?.icon), ' '];
  // Tiles follow the sidebar groups, so the overview reads like the navigation.
  const groups = NAV.filter((g) => g.items.some(([k]) => KIND[k]));
  fill(content,
    pageHead({ ic: 'home', title: 'Overview', topic: 'overview', desc: ['Everything on Telnyx Edge for ', node('b', '', p?.name || ''), ` (key ${p?.keyHint || ''}). Updated ${ago(o.fetchedAt)}.`] }),
    groups.map((g) => h('section.ovgroup', node('h2', 'grouphead', g.group), h('div.grid.kpis', g.items.filter(([k]) => KIND[k]).map(([k]) => kpi(k))))),
    h('div.grid.two.gap-top',
      card(['Needs attention ', chip(String(o.attention.length), o.attention.length ? 'bad' : 'ok')],
        o.attention.length ? table(null, o.attention.map((a) => ({ href: `#/${a.kind}/${enc(a.id)}`, text: `${a.name} ${a.status} ${a.message}`.toLowerCase(),
          cells: [[icoName(a), node('b', '', a.name), node('div', 'small muted', a.message)], chip(a.status), { v: ago(a.updated_at), cls: 'small muted nowrap' }] }))) : empty('All good. Nothing is failing.'), null, { flush: true }),
      card('Recently changed',
        o.recent.length ? table(null, o.recent.map((a) => ({ href: `#/${a.kind}/${enc(a.id)}`, text: `${a.name} ${a.kind}`.toLowerCase(),
          cells: [[icoName(a), a.name], chip(a.status), { v: ago(a.at), cls: 'small muted nowrap' }] }))) : empty('Nothing yet.'), null, { flush: true })));
};

// ---------- lists ----------

const NO_REGION = 'No requests in the last 24 hours, so the region is not known.';
/** Regions a function served requests from, busiest first. `null` means the logs could not be read. */
function regionChips(list) {
  if (!list) return h('span.muted', { title: 'The request logs could not be read.' }, '?');
  if (!list.length) return h('span.muted', { title: NO_REGION }, '—');
  const total = list.reduce((n, r) => n + r.requests, 0);
  return list.flatMap((r, i) => [i ? ' ' : null, h('span.chip.plain', { title: `${r.requests} of the last ${total} request(s)` }, `${r.region}${r.city ? ` · ${r.city}` : ''}${list.length > 1 ? ` ${Math.round((r.requests / total) * 100)}%` : ''}`)]);
}

const COLS = {
  functions: [['Name', (x) => node('b', '', x._name)], ['Status', (x) => chip(x.status)], ['Invoke URL', (x) => (x.invoke_url ? extLink(httpsUrl(x.invoke_url), x.invoke_url, { class: 'small' }) : '—')], ['Region', (x) => h('span.muted.small', { data: { region: x._id } }, '…')], ['Bindings', (x) => String(x.bindings?.length ?? 0)], ['Updated', (x) => fmtDate(x.updated_at)]],
  actors: [['Actor type', (x) => node('b', '', x._name)], ['Status', (x) => chip(x.status)], ['Owner function', (x) => (x.owner_function_id ? h('a.mono.small', { href: `#/functions/${enc(x.owner_function_id)}` }, x.owner_function_id) : '—')], ['Created', (x) => fmtDate(x.created_at)]],
  secrets: [['Name', (x) => node('b', 'mono', x._name)], ['Value', () => node('span', 'muted', '••••••••')], ['Created', (x) => fmtDate(x.created_at)], ['Updated', (x) => fmtDate(x.updated_at)]],
  bindings: [['Env name', (x) => node('b', 'mono', x._name)], ['Type', (x) => plain(x.binding_type || '—')], ['Status', (x) => chip(x.status)], ['Updated', (x) => fmtDate(x.updated_at)], ['ID', (x) => mono(x._id, 'small muted')]],
  domains: [['Hostname', (x) => node('b', '', x._name)], ['Verification', (x) => chip(x.verification_status)], ['Certificate', (x) => chip(x.cert_status)], ['Function', (x) => mono(x.function_name || x.function_id || x.func_id || '—', 'small')], ['Created', (x) => fmtDate(x.created_at)]],
  sqldbs: [['Name', (x) => node('b', '', x._name)], ['Status', (x) => chip(x.status)], ['Created', (x) => fmtDate(x.created_at)], ['Updated', (x) => fmtDate(x.updated_at)], ['ID', (x) => mono(x._id, 'small muted')]],
  kvs: [['Name', (x) => node('b', '', x._name)], ['Status', (x) => chip(x.status)], ['Created', (x) => fmtDate(x.created_at)], ['Updated', (x) => fmtDate(x.updated_at)], ['ID', (x) => mono(x._id, 'small muted')]],
  cloudfs: [['Name', (x) => node('b', '', x._name)], ['Status', (x) => chip(x.status)], ['Region', (x) => x.region || '—'], ['S3 bucket', (x) => mono(x.s3_bucket || '—', 'small')], ['Created', (x) => fmtDate(x.created_at)]],
};
const CAN = {
  create: new Set(['functions', 'sqldbs', 'kvs', 'cloudfs', 'secrets', 'domains', 'bindings']),
  edit: new Set(['functions', 'sqldbs', 'kvs', 'cloudfs', 'secrets', 'domains', 'bindings']),
  dup: new Set(['functions', 'sqldbs', 'kvs', 'secrets', 'domains', 'bindings']),
};
const LIST_NOTE = {
  actors: 'Actor types are registered when a function that declares them is shipped.',
  functions: 'Where each function runs is on the Regions page.',
  cloudfs: 'CloudFS is in beta. Mount a filesystem with JuiceFS and its metadata URL.',
};

function rowActions(kind, x, reload) {
  return [
    iconBtn('eye', 'Open', () => { location.hash = `#/${kind}/${enc(x._id)}`; }),
    CAN.edit.has(kind) ? iconBtn('edit', 'Edit', () => openEdit(kind, x)) : null,
    CAN.dup.has(kind) ? iconBtn('copy', 'Duplicate', () => openDuplicate(kind, x)) : null,
    iconBtn('trash', 'Delete', () => doDelete(kind, x, reload), 'danger'),
  ];
}

PAGES.list = async ({ kind, content, force, alive }) => {
  const k = KIND[kind];
  setCrumbs([[k.title]]);
  const items = (await listOf(kind, force)).map((x) => (kind === 'cloudfs' ? withoutSecrets(x) : x));
  if (!alive()) return;
  if (kind === 'domains') {
    const fns = await listOf('functions').catch(() => []);
    const byId = new Map(fns.map((f) => [f._id, f._name]));
    items.forEach((d) => { d.function_name = byId.get(d.function_id || d.func_id); });
  }
  const cols = COLS[kind];
  const statuses = {};
  items.forEach((x) => { if (x.status) statuses[x.status] = (statuses[x.status] || 0) + 1; });
  const filterTo = (s) => { $('#filter').value = s; S.filter = s.toLowerCase(); applyFilter(); };
  const reload = () => route(true);
  fill(content,
    pageHead({ ic: k.icon, title: k.title, topic: kind, count: items.length, desc: k.desc, actions: CAN.create.has(kind) ? [btn(`New ${k.one}`, () => openCreate(kind), { cls: 'primary', ic: 'plus' })] : [] }),
    Object.keys(statuses).length > 1 ? h('div.row.gap-bottom', Object.entries(statuses).map(([s, n]) => btn([chip(s), ` ${n}`], () => filterTo(s), { cls: 'sm' }))) : null,
    card(null, items.length
      ? table([...cols.map((c) => c[0]), ''], items.map((x) => ({ href: `#/${kind}/${enc(x._id)}`, id: x._id, text: JSON.stringify(x).toLowerCase(), cells: [...cols.map((c) => c[1](x)), { v: rowActions(kind, x, reload), cls: 'acts' }] })))
      : empty(`No ${k.title.toLowerCase()} yet.`, CAN.create.has(kind) ? [' Use ', node('b', '', 'New'), ' to create one.'] : null), null, { flush: true }),
    LIST_NOTE[kind] ? h('p.muted.small', LIST_NOTE[kind], kind === 'functions' ? [' ', h('a', { href: '#/regions' }, 'Open Regions')] : null) : null);
  if (kind === 'functions' && items.length) {
    // Regions come from each function's request logs, so they load after the table.
    const r = await api('GET', `/api/regions${force ? '?refresh=1' : ''}`).catch(() => null);
    if (!alive()) return;
    content.querySelectorAll('[data-region]').forEach((el) => {
      const list = r?.regions?.[el.dataset.region];
      if (list?.length) el.closest('tr').dataset.text += ` ${list.map((x) => x.region).join(' ').toLowerCase()}`;
      el.replaceWith(...kids([regionChips(list)]));
    });
    applyFilter();
  }
};

// ---------- detail pages ----------

/** The head of every detail page: name, ? help, status, kind and id, then actions with Edit, Duplicate and Delete last. */
function detailHead(kind, item, extra = []) {
  const k = KIND[kind];
  return pageHead({
    ic: k.icon, title: item._name, topic: kind, status: item.status || null,
    desc: [`${k.one[0].toUpperCase()}${k.one.slice(1)} · `, code(item._id), item.message ? ` · ${item.message}` : null],
    actions: [...extra,
      CAN.edit.has(kind) ? btn('Edit', () => openEdit(kind, item), { ic: 'edit' }) : null,
      CAN.dup.has(kind) ? btn('Duplicate', () => openDuplicate(kind, item), { ic: 'copy' }) : null,
      btn('Delete', () => doDelete(kind, item), { cls: 'danger', ic: 'trash' })].filter(Boolean),
  });
}

/** Crumbs for a detail page: the list, then the object, then the tab when one is open. */
function detailCrumbs(kind, item, tabName = '', more = []) {
  const base = `#/${kind}/${enc(item._id)}`;
  const label = tabName && TABS[kind]?.find(([k]) => k === tabName)?.[1];
  setCrumbs([[KIND[kind].title, `#/${kind}`], [item._name, tabName || more.length ? base : null], ...(label ? [[label]] : []), ...more], kind);
}

// ---------- functions ----------

const METRIC_LABELS = {
  request_count: 'Requests', request_success_rate: 'Success rate', request_error_count: '5xx errors', request_client_error_count: '4xx errors',
  request_error_rate: '5xx rate', request_client_error_rate: '4xx rate',
  request_latency_p50_ms: 'Latency p50', request_latency_p95_ms: 'Latency p95', request_latency_p99_ms: 'Latency p99', request_latency_avg_ms: 'Latency avg',
  cpu_used_cores_avg: 'CPU avg', cpu_used_cores_max: 'CPU max', memory_used_bytes_avg: 'Memory avg', memory_used_bytes_max: 'Memory max',
};
const metricValue = (k, v) => {
  if (typeof v !== 'number') return String(v ?? '—');
  if (/_rate$/.test(k)) return `${(v <= 1 ? v * 100 : v).toFixed(1)}%`;
  if (/_bytes/.test(k)) return bytes(v);
  if (/_ms$|latency/.test(k)) return `${v.toFixed(v < 10 ? 1 : 0)} ms`;
  if (/_cores/.test(k)) return `${v.toFixed(3)} cores`;
  return v.toLocaleString();
};
function metricsView(list) {
  if (!list?.length) return empty('No metrics in this window.');
  const m = list[0];
  const known = Object.keys(METRIC_LABELS).filter((k) => k in m);
  const rest = Object.entries(m).filter(([k, v]) => typeof v === 'number' && !known.includes(k));
  return [h('div.grid.kpis', known.map((k) => h('div.card.kpi', node('span', 'l', METRIC_LABELS[k]), node('span', 'v', metricValue(k, m[k]))))),
    rest.length ? h('dl.kv.gap-top', rest.flatMap(([k, v]) => [node('dt', '', k), node('dd', '', metricValue(k, v))])) : null,
    list.length > 1 ? h('details.gap-top', node('summary', 'muted', `All ${list.length} aggregates`), jsonBlock(list)) : null];
}

/** The regional URLs of one function and a Check that requests / on each. `run(button?)` starts the check. */
function regionProbe(id, hosts) {
  const cells = new Map(hosts.map((x) => [x.region, h('td.nowrap', dash())]));
  const el = table(['Region', 'URL', 'Check'], hosts.map((x) => ({ cells: [{ v: [x.region, ' ', node('span', 'muted small', x.city || '')], cls: 'nowrap' }, extLink(`https://${x.host}`, x.host, { class: 'small' }), cells.get(x.region)] })));
  const run = async (button) => {
    if (button) button.disabled = true;
    cells.forEach((td) => fill(td, spinner()));
    const r = await api('POST', `/api/functions/${enc(id)}/region-check`).catch((e) => ({ error: e.message }));
    if (button) button.disabled = false;
    if (r.error) toast(r.error, true);
    const by = new Map((r.regions || []).map((x) => [x.region, x]));
    cells.forEach((td, region) => {
      const x = by.get(region);
      if (!x) { fill(td, dash()); return; }
      const label = x.status === null ? x.error : x.deployed === false ? 'not deployed' : x.deployed ? 'responds' : `HTTP ${x.status}`;
      fill(td, h('span', { class: `chip ${x.deployed ? 'ok' : x.status === null ? 'bad' : ''}`.trim(), title: `HTTP ${x.status ?? '—'}` }, label), ' ', node('span', 'muted small', `${x.ms} ms`));
    });
  };
  return { el, run };
}
const REGIONAL_NOTE = ['Each URL reaches the function in that region only, and answers 404 where the function is not deployed. ', node('b', '', 'Check'), ' sends one request for ', node('code', '', '/'), ' to each.'];

/** Telnyx's verdict on the function's last ship: which stage failed, why, and a log excerpt. */
function shipCard(si, err) {
  if (err) return card('Last ship', note(err, 'warn'));
  if (!si) return card('Last ship', node('div', 'muted', 'Telnyx has no ship inspection for this function yet.'));
  const st = si.stage === 'none' ? chip('succeeded', 'ok') : si.stage === 'pending' ? chip('building', 'warn') : chip(`failed at ${si.stage}`, 'bad');
  return card(['Last ship ', st], [
    h('dl.kv', si.runtime ? [node('dt', '', 'Runtime'), node('dd', '', si.runtime)] : null, si.reason ? [node('dt', '', 'Reason'), node('dd', '', si.reason)] : null,
      si.created_at ? [node('dt', '', 'When'), h('dd', null, fmtDate(si.created_at), ' ', node('span', 'muted small', ago(si.created_at)))] : null),
    si.snippet ? node('pre', 'code', si.snippet) : null]);
}

/**
 * Extension point of the function detail page. Another module adds, before the page renders:
 *   FUNCTION_TABS.push({ key, label, render: async (ctx) => nodes })   a tab, placed before Raw JSON; list it in
 *                                                                       TABS.functions (help.js) with HELP['functions/detail/<key>']
 *   FUNCTION_CARDS.push({ title, render: async (ctx) => nodes|null })  a card in the Overview tab's right column
 * ctx = { id, fn, detail, base, alive, reload, ui }; `ui` holds the builders below, so the module needs no import from here.
 */
const FUNCTION_TABS = [];
const FUNCTION_CARDS = [];
const UI = { h, node, fill, icon, chip, plain, code, mono, extLink, card, table, fieldsTable, dataTable, jsonBlock, btn, iconBtn, dialog, confirmDanger, api, toast, helpText, note, empty, loading, spinner, fmtDate, ago, enc };

// Access & networking (public/access.js): the function tab and the Networks page, built with
// the same UI builders. confirmDanger shows `message` as text; access.js passes only constant
// text there and the object's name as `name`.
const accessDeps = (alive) => ({ ui: UI, api, toast, alive, confirmDanger, refresh: () => route(true), copy: NATIVE ? (text) => native('copy', { text }) : undefined });
FUNCTION_TABS.push({
  key: ACCESS_TAB[0],
  label: ACCESS_TAB[1],
  render: async ({ id, alive }) => { const box = h('div'); await renderFunctionAccess(box, { id, ...accessDeps(alive) }); return box; },
});

async function renderExtension(render, ctx) {
  try { return await render(ctx); } catch (e) { return note(e.message); }
}

PAGES.functionsDetail = async ({ id, sub, content, alive }) => {
  const d = await api('GET', `/api/functions/${enc(id)}`);
  if (!alive()) return;
  const f = d.item;
  const base = `#/functions/${enc(id)}`;
  const reload = () => route(true);
  const ctx = { id, fn: f, detail: d, base, alive, reload, ui: UI };
  const ext = FUNCTION_TABS.find((t) => t.key === sub);
  // Added tabs go before Raw JSON, unless TABS in help.js already lists them.
  const added = FUNCTION_TABS.filter((t) => !TABS.functions.some(([k]) => k === t.key)).map((t) => [t.key, t.label]);
  const tabList = [...TABS.functions.filter(([k]) => k !== 'raw'), ...added, ...TABS.functions.filter(([k]) => k === 'raw')]
    .map(([k, label]) => [k, k === 'revisions' ? `${label} (${d.revisions.length})` : label]);
  setCrumbs([['Functions', '#/functions'], [f._name, sub ? base : null], ...(sub ? [[tabList.find(([k]) => k === sub)?.[1] || sub]] : [])], 'functions');
  const url = httpsUrl(f.invoke_url);
  const reset = () => confirmDanger({ title: 'Reset function', message: ['Reset ', node('b', '', f._name), ' back to the ', node('i', '', 'created'), ' state so it can be shipped again?'], action: 'Reset', onConfirm: () => api('POST', `/api/functions/${enc(id)}/actions/reset`) })
    .then((ok) => { if (ok) { toast('Reset requested'); reload(); } });
  const tab = h('div', { id: 'tab' });
  fill(content,
    detailHead('functions', f, [url ? extLink(url, [icon('ext'), ' Open'], { class: 'btn' }) : null, /fail/.test(f.status || '') ? btn('Reset', reset, { ic: 'undo' }) : null].filter(Boolean)),
    tabs(base, tabList, sub), tab);

  if (!sub) {
    const si = d.shipInspection;
    const extCards = await Promise.all(FUNCTION_CARDS.map(async (c) => { const body = await renderExtension(c.render, ctx); return body ? card(c.title, body) : null; }));
    if (!alive()) return;
    fill(tab, h('div.grid.two',
      card('Details', fieldsTable(f, ['bindings'])),
      h('div.stack',
        si && si.stage !== 'none' ? shipCard(si) : null,
        card('Region', d.regionsError ? note(d.regionsError, 'warn') : d.regions.length ? regionChips(d.regions) : node('div', 'muted', NO_REGION), h('a.small', { href: `${base}/regions` }, 'Regions')),
        card('Bindings', f.bindings.length
          ? table(['Env', 'Type', 'Target', 'Status'], f.bindings.map((b) => ({ cells: [mono(b.env_name), b.binding_type, b.target_kind ? h('a', { href: `#/${b.target_kind}/${enc(b.target_id)}` }, b.target_name || b.target_id) : '—', chip(b.status)] })))
          : h('div.muted', 'No storage bindings. Declare them in ', node('code', '', 'func.toml'), ' and ship.')),
        card('Last 24 hours', d.metricsError ? note(d.metricsError, 'warn') : metricsView(d.metrics), h('a.small', { href: `${base}/metrics` }, 'More')),
        card('Custom domains', d.domains.length ? d.domains.map((x) => h('div', null, h('a', { href: `#/domains/${enc(x._id)}` }, x._name), ' ', chip(x.verification_status))) : node('div', 'muted', 'None.')),
        extCards,
        card('CLI', node('pre', 'code', `telnyx-edge ship            # from the function folder\ntelnyx-edge ship status --logs\ntelnyx-edge logs ${f._name} --follow\ntelnyx-edge deployments ${f._name}\ntelnyx-edge metrics ${f._name}`)))));
  } else if (sub === 'metrics') {
    const body = h('div');
    const range = h('select', { 'aria-label': 'Range' }, ['1h', '6h', '24h', '7d'].map((r) => h('option', { selected: r === '24h' }, r)));
    const draw = async () => {
      fill(body, loading());
      const m = await api('GET', `/api/functions/${enc(id)}/metrics?range=${enc(range.value)}`).catch((e) => ({ error: e.message }));
      if (!alive()) return;
      fill(body, m.error ? note(m.error) : metricsView(m.data));
    };
    range.addEventListener('change', draw);
    fill(tab, card('Metrics', body, range));
    draw();
  } else if (sub === 'revisions') {
    const rollback = (rev) => confirmDanger({ title: 'Roll back', message: ['Serve revision ', node('code', '', rev), ' of ', node('b', '', f._name), '?'], action: 'Roll back', onConfirm: () => api('POST', `/api/functions/${enc(id)}/actions/rollback`, { revision_id: rev }) })
      .then((ok) => { if (ok) { toast('Rollback requested'); reload(); } });
    fill(tab, h('div.stack',
      shipCard(d.shipInspection, d.shipInspectionError),
      card('Deploy history', d.revisionsError ? note(d.revisionsError) : d.revisions.length
        ? table(['Revision', 'Shipped', 'Build', 'Deploy', 'Commit', ''], d.revisions.map((r) => ({ text: JSON.stringify(r).toLowerCase(), cells: [
          [code(r.revision_id), r.active ? [' ', chip('serving', 'ok')] : null], fmtDate(r.shipped_at), chip(r.build_status),
          [chip(r.deploy_status), r.failure_reason ? node('div', 'small lvl-error', `${r.failure_stage || ''} ${r.failure_reason}`.trim()) : null],
          { v: (r.commit_sha || '').slice(0, 10), cls: 'mono small' },
          { v: !r.active && /ok/.test(r.build_status || '') ? btn('Roll back to this', () => rollback(r.revision_id), { cls: 'sm', ic: 'undo' }) : null, cls: 'acts' }] })))
        : empty('Never shipped.'))));
  } else if (sub === 'logs') {
    const sel = (label, opts, value) => h('select', { 'aria-label': label }, opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    const type = sel('Type', [['runtime', 'Runtime'], ['invocations', 'Requests']], 'runtime');
    const range = sel('Range', ['1h', '6h', '24h', '7d'].map((x) => [x, x]), '24h');
    const limit = sel('Limit', ['50', '100', '250'].map((x) => [x, x]), '100');
    const body = h('div');
    const draw = async () => {
      fill(body, loading());
      const r = await api('GET', `/api/functions/${enc(id)}/logs?type=${enc(type.value)}&range=${enc(range.value)}&limit=${enc(limit.value)}`).catch((e) => ({ error: e.message }));
      if (!alive()) return;
      if (r.error) { fill(body, note(r.error)); return; }
      const rows = [...r.data].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
      const when = (x) => ({ v: new Date(x.timestamp).toLocaleString(), cls: 'nowrap small' });
      fill(body, !rows.length ? empty('No logs in this window.') : r.type === 'invocations'
        ? table(['Time', 'Method', 'Path', 'Status', ['Duration', 'right'], ['Request', 'right'], ['Response', 'right'], 'Region'], rows.map((x) => ({ text: JSON.stringify(x).toLowerCase(), cells: [
          when(x), x.method, { v: x.path, cls: 'mono small' }, chip(String(x.status_code)), { v: metricValue('duration_ms', x.duration_ms), cls: 'right nowrap' },
          { v: bytes(x.request_size_bytes), cls: 'right nowrap' }, { v: bytes(x.response_size_bytes), cls: 'right nowrap' }, { v: x.region || '', cls: 'small' }] })))
        : table(['Time', 'Level', 'Message'], rows.filter((x) => x.message).map((x) => ({ text: JSON.stringify(x).toLowerCase(), cells: [when(x), { v: x.level, cls: `lvl-${String(x.level).replace(/\W/g, '')}` }, { v: x.message, cls: 'mono small' }] }))));
      applyFilter();
    };
    [type, range, limit].forEach((s) => s.addEventListener('change', draw));
    fill(tab, card('Logs', body, h('div.row', type, range, limit, iconBtn('refresh', 'Reload', draw))));
    draw();
  } else if (sub === 'regions') {
    const probe = regionProbe(id, d.regionHosts);
    fill(tab, h('div.stack',
      card('Region', [d.regionsError ? note(d.regionsError, 'warn') : d.regions.length ? h('div', null, regionChips(d.regions)) : node('div', 'muted', NO_REGION),
        node('div', 'muted small gap-top-sm', 'Where requests ran in the last 24 hours. Telnyx chooses the region: it cannot be set.')]),
      d.regionHosts.length ? card('Regional URLs', [probe.el, h('div.muted.small.gap-top-sm', REGIONAL_NOTE)], btn('Check', (b) => probe.run(b), { cls: 'sm', ic: 'refresh' }), { flush: false })
        : card('Regional URLs', node('div', 'muted', 'This function has no telnyxcompute.com address yet. Ship it first.'))));
  } else if (sub === 'settings') {
    const le = d.logExport || {};
    const runtime = h('input', { type: 'checkbox', name: 'runtime', checked: le.runtime_export_enabled !== false });
    const invocations = h('input', { type: 'checkbox', name: 'invocations', checked: le.invocation_export_enabled !== false });
    const endpoint = h('input', { type: 'url', name: 'endpoint', value: le.endpoint || '', placeholder: 'https://logs.example.com/ingest', required: true });
    const headers = h('textarea', { name: 'headers', rows: 3, class: 'mono', spellcheck: 'false' });
    const save = async (e) => {
      e.preventDefault();
      const hdrs = Object.fromEntries(headers.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf('='); return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
      try {
        await api('POST', `/api/functions/${enc(id)}/actions/log-export`, { endpoint: endpoint.value, headers: hdrs, runtime: runtime.checked, invocations: invocations.checked });
        toast('Log export saved'); reload();
      } catch (err) { toast(err.message, true); }
    };
    const stop = () => confirmDanger({ title: 'Stop exporting logs', message: 'Remove the log export destination?', action: 'Remove', onConfirm: () => api('POST', `/api/functions/${enc(id)}/actions/log-export-delete`) })
      .then((ok) => { if (ok) { toast('Log export removed'); reload(); } });
    fill(tab, card('Log export destination', [d.logExportError ? note(d.logExportError) : null,
      h('p.muted.flush-top', "Push this function's logs to your own HTTPS endpoint. ", d.logExport ? chip('configured', 'ok') : plain('not configured')),
      h('form.stack', { onsubmit: save },
        h('label.field', 'Endpoint', endpoint),
        h('label.field', 'Headers ', h('span.hint', 'One per line as KEY=VALUE, for example ', node('code', '', 'Authorization=Bearer …'), '. Telnyx never returns saved headers, so enter them again each time you save.'), headers),
        h('div.row', h('label.check', runtime, ' Runtime logs'), h('label.check', invocations, ' Request logs')),
        h('div.row', h('button.btn.primary', { type: 'submit' }, 'Save'), d.logExport ? btn('Stop exporting', stop, { cls: 'danger' }) : null))]));
  } else if (sub === 'raw') {
    fill(tab, card('Raw JSON', jsonBlock({ function: f, revisions: d.revisions, log_export: d.logExport, metrics: d.metrics, ship_inspection: d.shipInspection ?? null })));
  } else if (ext) {
    const body = await renderExtension(ext.render, ctx);
    if (alive()) fill(tab, body);
  } else fill(tab, empty('No such tab.'));
};

// ---------- networks ----------

PAGES.networks = async ({ id, content, alive }) => {
  const body = h('div');
  fill(content, pageHead({ ic: 'net', title: NETWORKS_PAGE.title, topic: 'networks', desc: 'Private Networks, WireGuard Interfaces, peers and DNS servers that functions join.' }), body);
  if (id) {
    const crumbs = (label) => setCrumbs([[NETWORKS_PAGE.title, NETWORKS_PAGE.href], [label]], NETWORKS_PAGE.key);
    crumbs(id);
    return renderNetworkDetail(body, { id, ...accessDeps(alive), onLoad: (net) => { if (alive()) crumbs(net?.name || id); } });
  }
  setCrumbs([[NETWORKS_PAGE.title]]);
  return renderNetworks(body, accessDeps(alive));
};

// ---------- regions ----------

PAGES.regions = async ({ content, force, alive }) => {
  setCrumbs([['Regions']]);
  const q = force ? '?refresh=1' : '';
  const [fns, r] = await Promise.all([listOf('functions', force), api('GET', `/api/regions${q}`)]);
  if (!alive()) return;
  const check = (f) => {
    const probe = regionProbe(f._id, r.hosts?.[f._id] || []);
    dialog({ title: `Region check · ${f._name}`, wide: true, submit: null, cancel: 'Close', body: [probe.el, h('p.muted.small', REGIONAL_NOTE)], onOpen: () => probe.run() });
  };
  fill(content,
    pageHead({ ic: 'map', title: 'Regions', topic: 'regions', desc: 'Where each function served requests in the last 24 hours. Telnyx places functions itself: the region cannot be set.' }),
    h('div.stack',
      card('Functions', fns.length ? table(['Function', 'Status', 'Served from', 'Regional URLs', ''], fns.map((f) => {
        const hosts = r.hosts?.[f._id] || [];
        return { href: `#/functions/${enc(f._id)}/regions`, text: `${f._name} ${(r.regions?.[f._id] || []).map((x) => x.region).join(' ')}`.toLowerCase(), cells: [
          node('b', '', f._name), chip(f.status), regionChips(r.regions?.[f._id]), hosts.length ? String(hosts.length) : dash(),
          { v: hosts.length ? btn('Check', () => check(f), { cls: 'sm', ic: 'refresh' }) : null, cls: 'acts' }] };
      })) : empty('No functions yet.'), null, { flush: true }),
      card('Telnyx regions', table(['Region', 'City'], Object.entries(r.known || {}).map(([code_, city]) => ({ text: `${code_} ${city}`.toLowerCase(), cells: [{ v: code_, cls: 'mono' }, city] }))), null, { flush: true })));
};

// ---------- SQL databases ----------

const WRITE_SQL = /^\s*(insert|update|delete|drop|alter|create|replace|pragma|vacuum|reindex|attach|detach)\b/im;

PAGES.sqldbsDetail = async ({ id, sub, extra, content, alive }) => {
  const d = await api('GET', `/api/sqldbs/${enc(id)}`);
  if (!alive()) return;
  const db = d.item;
  const base = `#/sqldbs/${enc(id)}`;
  const on = sub === 'tables' ? '' : sub;
  if (sub === 'tables' && extra) detailCrumbs('sqldbs', db, '', [[extra]]);
  else detailCrumbs('sqldbs', db, on);
  const tab = h('div', { id: 'tab' });
  fill(content,
    detailHead('sqldbs', db, [h('a.btn', { href: `/api/sqldbs/${enc(id)}/dump?name=${enc(db._name)}`, download: `${db._name}.sql` }, icon('download'), ' Export .sql')]),
    tabs(base, TABS.sqldbs.map(([k, label]) => [k, k === '' ? `${label} (${d.tables.length})` : label]), on),
    d.schemaError && sub !== 'info' ? note(`Could not read the schema: ${d.schemaError}`, 'warn gap-bottom') : null,
    tab);
  if (!sub || (sub === 'tables' && !extra)) {
    fill(tab, card('Tables', d.tables.length
      ? table(['Table', ['Rows', 'right'], ''], d.tables.map((t) => ({ href: `${base}/tables/${enc(t.name)}`, text: t.name.toLowerCase(), cells: [{ v: node('b', '', t.name), cls: 'mono' }, { v: String(t.rows ?? '—'), cls: 'right' }, { v: h('a.btn.sm', { href: `${base}/tables/${enc(t.name)}` }, 'Browse'), cls: 'acts' }] })))
      : empty('No tables yet. Create one from the Query tab.')));
  } else if (sub === 'tables' && extra) {
    let offset = 0;
    const limit = 50;
    const draw = async () => {
      fill(tab, loading());
      const r = await api('GET', `/api/sqldbs/${enc(id)}/tables/${enc(extra)}?limit=${limit}&offset=${offset}`);
      if (!alive()) return;
      const to = Math.min(offset + r.rows.length, r.total ?? offset + r.rows.length);
      const prev = btn('Prev', () => { offset = Math.max(0, offset - limit); draw(); }, { cls: 'sm', disabled: !offset });
      const next = btn('Next', () => { offset += limit; draw(); }, { cls: 'sm', disabled: !(offset + limit < (r.total ?? 0)) });
      const query = h('a.btn.sm', { href: `${base}/query`, onclick: () => sessionStorage.setItem(`sql:${id}`, `SELECT * FROM "${extra.replace(/"/g, '""')}" LIMIT 100;`) }, 'Query');
      fill(tab, card(mono(extra), dataTable(r.columns, r.rows, { empty: 'This table is empty.' }),
        h('div.row', node('span', 'muted small', `${r.rows.length ? `${offset + 1}–${to}` : 0} of ${r.total ?? '?'}`), prev, next, query), { flush: true }));
      applyFilter();
    };
    await draw();
  } else if (sub === 'query') {
    const sql = h('textarea', { id: 'sql', rows: 8, class: 'mono', spellcheck: 'false', 'aria-label': 'SQL', value: sessionStorage.getItem(`sql:${id}`) || "SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name;" });
    const res = h('div');
    const run = async () => {
      sessionStorage.setItem(`sql:${id}`, sql.value);
      if (WRITE_SQL.test(sql.value)) {
        const ok = await confirmDanger({ title: 'Change the live database?', message: ['This statement changes ', node('b', '', db._name), '. Run it?'], action: 'Run', onConfirm: () => true });
        if (!ok) return;
      }
      fill(res, loading());
      try {
        const r = await api('POST', `/api/sqldbs/${enc(id)}/query`, { sql: sql.value });
        const last = r.last;
        const meta = Object.entries(last.meta).filter(([, v]) => v !== null).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ');
        fill(res, card(['Result ', node('span', 'muted small', `${last.rows.length} row(s) · ${r.ms} ms${meta ? ` · ${meta}` : ''}${r.statements.length > 1 ? ` · last of ${r.statements.length} statements` : ''}`)],
          dataTable(last.columns, last.rows, { empty: 'The statement returned no rows.' }), null, { flush: true }));
      } catch (e) { fill(res, note(e.message)); }
    };
    sql.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); } });
    fill(tab, h('div.stack', card('SQL', [sql, h('div.row.gap-top-sm', btn('Run', run, { cls: 'primary', ic: 'play' }), node('span', 'muted small', '⌘/Ctrl + Enter. Statements run against the live database.'))]), res));
    sql.focus();
  } else if (sub === 'schema') {
    fill(tab, card('Schema', d.objects.length ? node('pre', 'code', d.objects.map((o) => `-- ${o.type} ${o.name}\n${o.sql};`).join('\n\n')) : empty('No schema objects.')));
  } else if (sub === 'info') {
    fill(tab, h('div.grid.two', card('Details', fieldsTable(db)), card('Raw JSON', jsonBlock(db))));
  }
};

// ---------- KV ----------

async function kvValueDialog(id, key, isNew = false) {
  let value = '';
  if (!isNew) value = (await api('GET', `/api/kvs/${enc(id)}/keys?key=${enc(key)}`)).value;
  let pretty = value;
  try { pretty = JSON.stringify(JSON.parse(value), null, 2); } catch { /* not JSON */ }
  const r = await dialog({
    title: isNew ? 'New key' : 'Key',
    wide: true,
    fields: [
      isNew ? { name: 'key', label: 'Key', required: true, mono: true, placeholder: 'user/123', hint: 'Letters, digits and `- _ / = .`, up to 256 characters. Keys cannot start with `_`.' }
        : { type: 'node', name: '_k', node: h('div', null, code(key), ' ', node('span', 'muted small', bytes(new Blob([value]).size))) },
      { name: 'value', label: 'Value', type: 'textarea', rows: 16, mono: true, value: pretty },
    ],
    submit: 'Save',
    onOpen: (bd, close) => {
      if (isNew) return;
      const del = btn('Delete key', async () => {
        const ok = await confirmDanger({ title: 'Delete key', message: ['Delete ', node('code', '', key), '?'], onConfirm: () => api('DELETE', `/api/kvs/${enc(id)}/keys?key=${enc(key)}`) });
        if (ok) { close(null); toast('Key deleted'); route(true); }
      }, { cls: 'danger', ic: 'trash' });
      $('.ft .err', bd).after(del);
    },
    onSubmit: async (v) => {
      let out = v.value;
      // Keep compact JSON on the wire if the value was JSON.
      if (out !== pretty || isNew) { try { out = JSON.stringify(JSON.parse(out)); } catch { /* raw text */ } } else out = value;
      await api('PUT', `/api/kvs/${enc(id)}/keys`, { key: isNew ? v.key : key, value: out });
      return true;
    },
  });
  if (r) { toast('Saved'); route(true); }
}

PAGES.kvsDetail = async ({ id, sub, content, alive }) => {
  const d = await api('GET', `/api/kvs/${enc(id)}`);
  if (!alive()) return;
  const kv = d.item;
  detailCrumbs('kvs', kv, sub);
  const tab = h('div', { id: 'tab' });
  fill(content, detailHead('kvs', kv, [btn('Add key', () => kvValueDialog(id, '', true), { cls: 'primary', ic: 'plus' })]), tabs(`#/kvs/${enc(id)}`, TABS.kvs, sub), tab);
  if (sub === 'info') { fill(tab, h('div.grid.two', card('Details', fieldsTable(kv)), card('Raw JSON', jsonBlock(kv)))); return; }
  let keys = d.keys;
  let cursor = d.cursor;
  let prefix = '';
  const draw = () => {
    const search = h('input', { type: 'search', name: 'p', value: prefix, placeholder: 'Prefix, e.g. call/', class: 'mono', 'aria-label': 'Key prefix' });
    const form = h('form.row', { onsubmit: async (e) => {
      e.preventDefault();
      prefix = search.value;
      const r = await api('GET', `/api/kvs/${enc(id)}/keys?prefix=${enc(prefix)}`).catch((x) => { toast(x.message, true); return null; });
      if (r) { keys = r.keys; cursor = r.cursor; draw(); }
    } }, search, h('button.btn.sm', { type: 'submit' }, 'Search'));
    const more = cursor ? h('div.row.pad', btn('Load more', async () => {
      const r = await api('GET', `/api/kvs/${enc(id)}/keys?prefix=${enc(prefix)}&cursor=${enc(cursor)}`);
      keys = keys.concat(r.keys); cursor = r.cursor !== cursor ? r.cursor : null; draw();
    })) : null;
    fill(tab, card(['Keys ', plain(`${keys.length}${cursor ? '+' : ''}`)], [d.keysError ? note(d.keysError) : keys.length
      ? table(['Key', ['Size', 'right'], 'Updated', ''], keys.map((k) => { const name = k.key ?? k.name; return { onclick: () => kvValueDialog(id, name), text: String(name).toLowerCase(), cells: [{ v: name, cls: 'mono' }, { v: bytes(k.size_bytes), cls: 'right nowrap' }, { v: fmtDate(k.updated_at), cls: 'nowrap' }, { v: icon('eye'), cls: 'acts' }] }; }))
      : empty('No keys.'), more], form, { flush: true }));
    applyFilter();
  };
  draw();
};

// ---------- CloudFS ----------

const ROTATABLE = /^(ready|needs_format)$/;

/** Hide a password or token in a URL: `postgres://user:secret@host` becomes `postgres://user:••••@host`. */
const maskUrl = (u) => String(u).replace(/(\/\/[^:/@\s]*:)[^@/\s]+@/, '$1••••@').replace(/([?&](?:password|token|meta_token)=)[^&#]*/gi, '$1••••');
/**
 * A CloudFS record without credentials. Telnyx shows the metadata token only when it issues it
 * (see showMetaToken); everywhere else the token is dropped and the URL masked, in case Telnyx ever returns them.
 */
function withoutSecrets(x) {
  const { meta_token: _t, ...rest } = x;
  return rest.meta_url ? { ...rest, meta_url: maskUrl(rest.meta_url) } : rest;
}

PAGES.cloudfsDetail = async ({ id, sub, content, alive }) => {
  const fsys = withoutSecrets((await api('GET', `/api/cloudfs/${enc(id)}`)).item);
  if (!alive()) return;
  detailCrumbs('cloudfs', fsys, sub);
  const rotate = async () => {
    let issued = null;
    const ok = await confirmDanger({ title: 'Rotate metadata token', message: ['Issue a new metadata token for ', node('b', '', fsys._name), '? The current token stops working at once, so every mount must switch to the new metadata URL.'], action: 'Rotate',
      onConfirm: async () => { issued = (await api('POST', `/api/cloudfs/${enc(id)}/actions/rotate-meta-token`)).result; } });
    if (!ok) return;
    if (issued?.meta_token) await showMetaToken(issued, 'New metadata token');
    else toast('Token rotated');
    route(true);
  };
  const tab = h('div', { id: 'tab' });
  fill(content,
    detailHead('cloudfs', fsys, [btn('Rotate token', rotate, { ic: 'refresh', disabled: !ROTATABLE.test(fsys.status || ''), title: 'Only when the filesystem is ready or needs_format' })]),
    tabs(`#/cloudfs/${enc(id)}`, TABS.cloudfs, sub), tab);
  if (sub === 'raw') { fill(tab, card('Raw JSON', jsonBlock(fsys))); return; }
  const bucket = fsys.s3_endpoint && fsys.s3_bucket ? `${String(fsys.s3_endpoint).replace(/\/+$/, '')}/${fsys.s3_bucket}` : fsys.s3_bucket;
  fill(tab, h('div.grid.two',
    card('Details', fieldsTable(fsys)),
    h('div.stack',
      fsys.status === 'needs_format' ? note(['Run ', node('code', '', 'juicefs format'), ' with the metadata URL before the first mount.'], 'warn') : null,
      fsys.error ? note(String(fsys.error)) : null,
      card('Mount', [h('dl.kv',
        node('dt', '', 'Metadata URL'), h('dd', null, fsys.meta_url ? code(fsys.meta_url) : dash()),
        node('dt', '', 'S3 bucket'), h('dd', null, bucket ? code(bucket) : dash()),
        node('dt', '', 'Region'), h('dd', null, fsys.region || dash())),
      h('p.muted.small', 'The metadata URL shown here has no credential. Use the full URL with the token you copied when the filesystem was created or its token was rotated.'),
      node('pre', 'code', `export META_URL='<metadata URL with token>'\njuicefs mount "$META_URL" /mnt/${fsys._name}`)]))));
};

// ---------- domains, bindings, actors, secrets, generic ----------

PAGES.domainsDetail = async ({ id, sub, content, alive }) => {
  const { item: dm } = await api('GET', `/api/domains/${enc(id)}`);
  if (!alive()) return;
  detailCrumbs('domains', dm, sub);
  const fnId = dm.function_id || dm.func_id;
  const token = dm.verification_token;
  const verify = async () => {
    try { const r = await api('POST', `/api/domains/${enc(id)}/actions/verify`); toast(r.result?.data?.verification_status || r.result?.verification_status ? `Verification: ${r.result?.data?.verification_status || r.result.verification_status}` : 'Verification requested'); route(true); } catch (e) { toast(e.message, true); }
  };
  const cert = async () => {
    const r = await dialog({ title: `TLS certificate for ${dm._name}`, wide: true, fields: [
      { name: 'cert_pem', label: 'Certificate chain (PEM)', type: 'textarea', rows: 8, mono: true, required: true, placeholder: '-----BEGIN CERTIFICATE-----' },
      { name: 'key_pem', label: 'Private key (PEM)', type: 'textarea', rows: 6, mono: true, required: true, placeholder: '-----BEGIN PRIVATE KEY-----', hint: 'Sent straight to Telnyx; the panel does not store it. The domain must be verified first.' },
    ], submit: 'Upload', onSubmit: (v) => api('POST', `/api/domains/${enc(id)}/actions/cert`, v) });
    if (r) { toast('Certificate uploaded'); route(true); }
  };
  const tab = h('div', { id: 'tab' });
  fill(content, detailHead('domains', dm, [btn('Verify', verify, { ic: 'check' }), btn('Upload certificate', cert, { ic: 'shield' })]), tabs(`#/domains/${enc(id)}`, TABS.domains, sub), tab);
  if (sub === 'raw') { fill(tab, card('Raw JSON', jsonBlock(dm))); return; }
  fill(tab, h('div.grid.two', card('Details', fieldsTable(dm)),
    h('div.stack',
      card('DNS setup', [h('p.flush-top', 'Point ', node('b', '', dm._name), ' at your function and prove you own it:'),
        token ? h('dl.kv', node('dt', '', 'TXT record'), h('dd', null, code(`_telnyx-verification.${dm._name}`)), node('dt', '', 'Value'), h('dd', null, code(token))) : node('div', 'muted', 'No verification token was returned for this domain.'),
        h('p.muted.small', 'Then use ', node('b', '', 'Verify'), '. DNS changes can take a while to propagate.')]),
      fnId ? card('Function', h('a', { href: `#/functions/${enc(fnId)}` }, fnId)) : null)));
};

PAGES.bindingsDetail = async ({ id, sub, content, alive }) => {
  const { item: b } = await api('GET', `/api/bindings/${enc(id)}`);
  if (!alive()) return;
  detailCrumbs('bindings', b, sub);
  const result = h('div.muted', 'Check that the binding still resolves to a working Telnyx API key.');
  const validate = async () => {
    fill(result, spinner());
    try { const r = await api('POST', `/api/bindings/${enc(id)}/actions/validate`); fill(result, jsonBlock(r.result)); } catch (e) { fill(result, note(e.message)); }
  };
  const tab = h('div', { id: 'tab' });
  fill(content, detailHead('bindings', b, [btn('Validate', validate, { ic: 'check' })]), tabs(`#/bindings/${enc(id)}`, TABS.bindings, sub), tab);
  fill(tab, sub === 'raw' ? card('Raw JSON', jsonBlock(b)) : h('div.grid.two', card('Details', fieldsTable(b)), card('Validation', result)));
};

PAGES.actorsDetail = async ({ id, sub, content, alive }) => {
  const d = await api('GET', `/api/actors/${enc(id)}`);
  if (!alive()) return;
  const a = d.item;
  detailCrumbs('actors', a, sub);
  const tab = h('div', { id: 'tab' });
  fill(content, detailHead('actors', a), tabs(`#/actors/${enc(id)}`, TABS.actors, sub), tab);
  if (sub === 'raw') { fill(tab, card('Raw JSON', jsonBlock({ actor: a, instances: d.instances }))); return; }
  const cols = d.instances.length ? Object.keys(d.instances[0]).filter((k) => k !== 'record_type') : [];
  const pl = a.placement;
  fill(tab, h('div.grid.two',
    card('Details', fieldsTable(a, ['placement'])),
    h('div.stack',
      pl ? card(['Placement ', plain(pl.policy || '—')], [
        pl.cluster_results?.length ? table(['Cluster', 'Status', 'Error'], pl.cluster_results.map((c) => ({ cells: [{ v: c.cluster_id, cls: 'mono small' }, chip(c.status || (c.success ? 'ok' : 'failed')), { v: c.error || '', cls: 'small' }] })))
          : node('div', 'muted', pl.clusters?.length ? `Clusters: ${pl.clusters.join(', ')}` : 'No per-cluster results.'),
        pl.observed_at ? h('p.muted.small', 'Observed ', ago(pl.observed_at), pl.partial ? ' · partial' : '') : null]) : null,
      card(['Instances ', plain(d.instances.length)], d.instancesError ? note(d.instancesError) : dataTable(cols, d.instances, { empty: 'No persisted instances.' }), null, { flush: !d.instancesError && d.instances.length > 0 }))));
};

PAGES.secretsDetail = async ({ id, sub, content, alive }) => {
  const { item: s } = await api('GET', `/api/secrets/${enc(id)}`);
  if (!alive()) return;
  detailCrumbs('secrets', s, sub);
  const tab = h('div', { id: 'tab' });
  fill(content, detailHead('secrets', s), tabs(`#/secrets/${enc(id)}`, TABS.secrets, sub), tab);
  fill(tab, sub === 'raw' ? card('Raw JSON', jsonBlock(s)) : h('div.grid.two', card('Details', fieldsTable(s)),
    card('About secret values', h('p.flush-top', "Telnyx never returns a secret's value. Use ", node('b', '', 'Edit'), ' to replace it. Functions read it as ', node('code', '', `env.${s._name}`), ' and pick up changes on their next deploy.'))));
};

PAGES.genericDetail = async ({ kind, id, content, alive }) => {
  const { item } = await api('GET', `/api/${kind}/${enc(id)}`);
  if (!alive()) return;
  detailCrumbs(kind, item);
  fill(content, detailHead(kind, item), h('div.grid.two', card('Details', fieldsTable(item)), card('Raw JSON', jsonBlock(item))));
};

// ---------- API explorer ----------

const ENDPOINTS = [
  ['GET', '/v2/compute/funcs?page[size]=50'], ['GET', '/v2/compute/funcs/{id}'], ['GET', '/v2/compute/funcs/{id}/revisions'], ['GET', '/v2/compute/funcs/{id}/ship_inspection'], ['GET', '/v2/compute/funcs/{id}/logs/export'],
  ['GET', '/v2/storage/sqldbs'], ['POST', '/v2/storage/sqldbs/{id}/actions/query'], ['GET', '/v2/storage/kvs'], ['GET', '/v2/storage/kvs/{id}/keys'], ['GET', '/v2/storage/cloudfs'],
  ['GET', '/v2/compute/secrets'], ['GET', '/v2/compute/bindings'], ['GET', '/v2/compute/domains'], ['GET', '/v2/compute/actors'],
];

PAGES.explorer = async ({ content }) => {
  setCrumbs([['API explorer']]);
  let last = { method: 'GET', path: '/v2/compute/funcs?page[size]=20', body: '' };
  try { last = { ...last, ...JSON.parse(sessionStorage.getItem('explorer') || '{}') }; } catch { /* keep the default */ }
  const method = h('select', { name: 'method', 'aria-label': 'Method' }, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => h('option', { selected: m === last.method }, m)));
  const path = h('input', { name: 'path', class: 'mono grow', value: String(last.path || ''), list: 'eplist', spellcheck: 'false', 'aria-label': 'Path' });
  const body = h('textarea', { name: 'body', rows: 5, class: 'mono', spellcheck: 'false', placeholder: '{"name": "example"}', value: String(last.body || '') });
  const res = h('div');
  const send = async (e) => {
    e.preventDefault();
    const req = { method: method.value, path: path.value.trim(), body: body.value };
    sessionStorage.setItem('explorer', JSON.stringify(req));
    if (req.method !== 'GET') {
      const ok = await confirmDanger({ title: `Send ${req.method}?`, message: [node('code', '', `${req.method} ${req.path}`), ' may change your account.'], action: 'Send', onConfirm: () => true });
      if (!ok) return;
    }
    fill(res, loading());
    try {
      const r = await api('POST', '/api/explorer', req);
      const curl = `curl -X ${req.method} '${S.me.apiBase}${req.path.replace(/'/g, "'\\''")}' -H "Authorization: Bearer $TELNYX_API_KEY"${req.body && req.method !== 'GET' ? ` -H 'Content-Type: application/json' -d '${req.body.replace(/'/g, "'\\''")}'` : ''}`;
      fill(res, card(['Response ', chip(`${r.status}${r.status < 400 ? '_ok' : ' error'}`), ' ', node('span', 'muted small', `${r.ms} ms`)],
        typeof r.data === 'string' ? node('pre', 'code', r.data) : jsonBlock(r.data),
        h('button.btn.sm', { type: 'button', data: { copy: curl } }, icon('copy'), ' Copy as curl')));
    } catch (err) { fill(res, note(err.message)); }
  };
  fill(content,
    pageHead({ ic: 'terminal', title: 'API explorer', topic: 'explorer', desc: ['Send any request to the Edge endpoints (', node('code', '', '/v2/compute/…'), ', ', node('code', '', '/v2/storage/…'), ") with the active profile's key."] }),
    h('div.stack', card('Request', h('form.stack', { onsubmit: send },
      h('div.row', method, path, h('button.btn.primary', { type: 'submit' }, icon('play'), ' Send')),
      h('datalist', { id: 'eplist' }, ENDPOINTS.map(([, p]) => h('option', { value: p }))),
      h('label.field', 'JSON body ', node('span', 'hint', 'Ignored for GET.'), body),
      h('div.row.small', ENDPOINTS.map(([m, p]) => btn([node('b', '', m), ' ', mono(p.split('?')[0].replace('/v2/', ''))], () => { method.value = m; path.value = p; path.focus(); }, { cls: 'sm' }))))), res));
};

// ---------- background jobs ----------

PAGES.jobs = async ({ content, alive }) => {
  setCrumbs([['Background jobs']]);
  const { jobs } = await api('GET', '/api/jobs');
  if (!alive()) return;
  fill(content,
    pageHead({ ic: 'jobs', title: 'Background jobs', topic: 'jobs', count: jobs.length, desc: 'Long work started from this session, such as duplicating a database.' }),
    card(null, jobs.length ? table(['Job', 'Status', 'Started', 'Last step'], jobs.map((j) => ({ onclick: () => jobDialog(j.id).then(() => route()), text: j.title.toLowerCase(),
      cells: [j.title, jobStatus(j.status), { v: ago(j.startedAt), cls: 'nowrap' }, { v: j.error || j.log.at(-1)?.msg || '', cls: 'small muted' }] }))) : empty('No jobs yet.'), null, { flush: true }));
  if (jobs.some((j) => j.status === 'running')) setTimeout(() => { if (alive()) route(); }, 4000);
};

// ---------- profiles ----------

PAGES.profiles = async ({ content }) => {
  setCrumbs([['Profiles']]);
  const me = S.me;
  const here = NATIVE ? DEVICE : 'server';
  const apply = (r) => { S.me = { ...S.me, profiles: r.profiles, activeId: r.activeId }; renderProfileSwitch(); route(); };
  const test = async (p) => {
    const r = await api('POST', `/api/profiles/${enc(p.id)}/test`);
    toast(r.ok ? `${p.name}: key works (${r.functions ?? 0} functions)` : `${p.name}: ${r.error}`, !r.ok);
  };
  const edit = async (p) => {
    const r = await dialog({ title: `Edit ${p.name}`, fields: [
      { name: 'name', label: 'Name', value: p.name, required: true },
      { name: 'color', label: 'Color', type: 'color', options: me.colors, value: p.color },
      ...(p.login ? [] : [{ name: 'apiKey', label: 'Replace API key', type: 'password', mono: true, placeholder: 'Leave empty to keep the current key', hint: 'The new key is checked with Telnyx first.' }]),
    ], onSubmit: (v) => api('PATCH', `/api/profiles/${enc(p.id)}`, v) });
    if (r) { apply(r); toast('Profile saved'); }
  };
  const dup = async (p) => {
    const r = await dialog({ title: `Duplicate ${p.name}`, body: node('p', 'muted', 'Creates another profile with the same API key, for example to keep a separately named view.'), fields: [{ name: 'name', label: 'Name', value: `${p.name} copy`, required: true }], submit: 'Duplicate', onSubmit: (v) => api('POST', `/api/profiles/${enc(p.id)}/duplicate`, v) });
    if (r) { apply(r); toast('Profile duplicated'); }
  };
  const vaultDel = async (p) => {
    const n = me.profiles.length;
    const r = await confirmDanger({
      title: 'Delete vault',
      message: [node('b', '', p.name), ` is the key you signed in with, so removing it deletes the whole vault: all ${n} profile${n === 1 ? '' : 's'} on this ${here}${NATIVE ? `, and the saved sign-in in the ${KEYSTORE}` : ''}. Nothing changes on Telnyx. Signing in with this key again starts an empty vault.`],
      name: p.name, action: 'Delete vault', onConfirm: () => api('DELETE', '/auth/vault'),
    });
    if (!r) return;
    if (NATIVE) await native('forgetCurrent').catch(() => {});
    S.me = null; S.overview = null;
    renderLogin('Vault deleted.');
  };
  const del = async (p) => {
    const r = await confirmDanger({ title: 'Remove profile', message: ['Remove ', node('b', '', p.name), ` (key ${p.keyHint}) from your vault? Nothing changes on Telnyx.`], action: 'Remove', onConfirm: () => api('DELETE', `/api/profiles/${enc(p.id)}`) });
    if (r) { apply(r); toast('Profile removed'); refreshCounts(); }
  };
  fill(content,
    pageHead({ ic: 'users', title: 'Profiles', topic: 'profiles', count: me.profiles.length, desc: 'Each profile is a Telnyx API key, stored encrypted in the vault that your sign-in key unlocks. Switch between them from the sidebar.',
      actions: [btn('Sign out everywhere', logoutAll, { ic: 'logout' }), btn('Add profile', addProfile, { cls: 'primary', ic: 'plus' })] }),
    card(null, table(['Profile', 'Key', 'Added', 'Last used', ''], me.profiles.map((p) => ({ id: p.id, text: p.name.toLowerCase(), cells: [
      h('span.row', pdot(p.color), node('b', '', p.name), p.id === me.activeId ? chip('active', 'ok') : null, p.login ? h('span.chip.plain', { title: 'The key you signed in with. It unlocks this vault.' }, 'sign-in key') : null),
      { v: p.keyHint, cls: 'mono' }, { v: fmtDate(p.createdAt), cls: 'nowrap' }, { v: p.lastUsedAt ? ago(p.lastUsedAt) : '—', cls: 'nowrap' },
      { v: [p.id !== me.activeId ? btn('Use', () => switchProfile(p.id), { cls: 'sm' }) : null,
        iconBtn('check', 'Test key', () => test(p)), iconBtn('edit', 'Edit', () => edit(p)), iconBtn('copy', 'Duplicate', () => dup(p)),
        p.login ? iconBtn('trash', 'Delete vault', () => vaultDel(p), 'danger') : iconBtn('trash', 'Remove', () => del(p), 'danger')], cls: 'acts' }] }))), null, { flush: true }),
    h('p.muted.small', `Signing in with a different key opens a different vault. Keys never leave this ${here}: the page only sees the last four characters.${NATIVE ? ` Saved sign-ins are kept in the ${KEYSTORE} and can be forgotten from the sign-in screen.` : ''}`));
};

// ---------- sign-in ----------

function renderLogin(message = '') {
  const err = h('div.err.note.bad.hidden');
  const submit = h('button.btn.primary', { type: 'submit' }, 'Sign in');
  const apiKey = h('input', { type: 'password', name: 'apiKey', class: 'mono', placeholder: 'KEY0…', required: true, autofocus: true });
  const profileName = h('input', { name: 'profileName', placeholder: 'Default' });
  const remember = NATIVE ? h('input', { type: 'checkbox', name: 'remember', checked: true }) : null;
  const onSubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true; fill(submit, spinner(), ' Checking with Telnyx…');
    err.classList.add('hidden');
    try {
      S.me = await api('POST', '/auth/login', { apiKey: apiKey.value, profileName: profileName.value });
      if (remember?.checked) {
        const login = S.me.profiles.find((p) => p.login);
        await native('remember', { apiKey: apiKey.value.trim(), name: login?.name || 'Default' }).catch((x) => toast(`Could not save to the ${KEYSTORE}: ${x.message || x}`, true));
      }
      start();
    } catch (ex) {
      err.textContent = ex.message; err.classList.remove('hidden');
      submit.disabled = false; submit.textContent = 'Sign in';
    }
  };
  fill(root, h('div.login', h('form.card', { id: 'login', autocomplete: 'off', onsubmit: onSubmit },
    h('div.brand.flush-pad', h('img.logo', { src: 'telnyx-logo.svg', alt: 'Telnyx' }), h('small', node('b', '', 'Edge'), ' Control Panel')),
    h('div', node('h1', '', 'Sign in with Telnyx'), node('p', '', 'Enter a Telnyx API key. It is checked against your Telnyx account and unlocks your saved profiles.')),
    message ? note(message, 'warn') : null,
    h('div.saved.hidden', { id: 'saved' }),
    h('label.field', 'API key', apiKey),
    h('label.field', 'Profile name ', node('span', 'hint', 'Used the first time this key signs in.'), profileName),
    remember ? h('label.check', remember, ` Remember on this ${DEVICE} `, node('span', 'hint', `Saved in the ${KEYSTORE}`)) : null,
    err,
    submit,
    h('p.small', 'Create or copy a key in the ', extLink('https://portal.telnyx.com/#/api-keys', 'Telnyx portal'), '.'),
    versionLink())));
  apiKey.focus();
  renderSaved();
}

async function renderSaved() {
  const box = $('#saved');
  if (!NATIVE || !box) return;
  const saved = await native('saved').catch(() => []);
  box.classList.toggle('hidden', !saved.length);
  const forget = async (a) => {
    const ok = await confirmDanger({ title: 'Forget saved sign-in', message: ['Remove ', node('b', '', a.name), ` (key ${a.hint}) from the ${KEYSTORE}? Its vault and profiles stay on this ${DEVICE} and open again the next time you sign in with that key. To delete them too, use `, node('i', '', 'Delete vault'), ' on the Profiles page.'], action: 'Forget', onConfirm: () => native('forget', { id: a.id }) });
    if (ok) { toast('Sign-in forgotten'); renderSaved(); }
  };
  fill(box, node('div', 'savedhead', `Saved on this ${DEVICE}`),
    saved.map((a) => {
      const row = h('div.savedrow');
      const pick = h('button.savedpick', { type: 'button', onclick: () => signInSaved(a, pick) }, node('b', '', a.name), node('span', 'mono muted', a.hint), node('span', 'muted small', a.lastUsedAt ? ago(a.lastUsedAt) : ''));
      row.append(pick, h('button.iconbtn.danger.savedforget', { type: 'button', title: 'Forget this sign-in', 'aria-label': 'Forget this sign-in', onclick: () => forget(a) }, icon('trash')));
      return row;
    }),
    h('div.savedor', node('span', '', 'or sign in with another key')));
}

async function signInSaved(a, pick) {
  if (pick) { pick.disabled = true; pick.append(spinner()); }
  try {
    await native('signin', { id: a.id });
    S.me = await api('GET', '/auth/me');
    start();
    return true;
  } catch (ex) {
    if (!pick) return false;
    const err = $('#login .err');
    err.textContent = `${a.name}: ${ex.message || ex}`; err.classList.remove('hidden');
    pick.disabled = false; $('.spinner', pick)?.remove();
    return false;
  }
}

if (NATIVE) {
  window.addEventListener('edge-native', (e) => {
    if (e.detail.event === 'saved-changed') renderSaved();
    if (e.detail.event === 'toast') toast(e.detail.text);
  });
}

function start() {
  renderShell();
  refreshCounts();
  route();
}

(async () => {
  S.version = (await api('GET', '/auth/version').catch(() => null))?.version || '';
  try { S.me = await api('GET', '/auth/me'); start(); return; } catch { /* signed out */ }
  // The desktop apps sign in with the most recently used saved key when they open.
  if (NATIVE) {
    const [last] = await native('saved').catch(() => []);
    if (last && await signInSaved(last)) return;
  }
  renderLogin();
})();
