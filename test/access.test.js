// Private access and network bindings: lib/access.js and the Access & networking tab
// against a small mock of the Telnyx function endpoint, the only one they use.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const KEY = 'KEY_ACCESS_TEST_0123456789';
const IFACE = '33333333-3333-4333-8333-333333333333';
const FUNC = '66666666-6666-4666-8666-666666666666';
const PLAIN_FUNC = '77777777-7777-4777-8777-777777777777';

const funcs = new Map([
  [FUNC, {
    id: FUNC, name: 'internal-api', status: 'deploy_ok', invoke_url: 'https://internal-api-66666666-6.telnyxcompute.com',
    bindings: [{ binding_type: 'network', env_name: 'PRIVATE_NET', status: 'ready', network_interface_id: IFACE, ingress: true }, { binding_type: 'kv', env_name: 'CACHE', kv_id: 'kv1' }],
    private_access: { network_interface_id: IFACE, wireguard_peer_id: 'peer-ingress', address: '172.27.0.2', hostnames: ['internal-api-66666666-6.private.telnyxcompute.com', 'internal-api-66666666-6.telnyxcompute.com'], status: 'active', extra: 'dropped' },
  }],
  [PLAIN_FUNC, { id: PLAIN_FUNC, name: 'public-fn', status: 'deploy_ok', invoke_url: 'https://public-fn-77777777-7.telnyxcompute.com', bindings: [] }],
]);
const requests = [];
let mock, access, profile;

const page = (rows) => ({ data: rows, meta: { page_number: 1, total_pages: 1, total_results: rows.length } });

function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop v2
  const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { errors: [{ title: 'Authentication failed' }] });
  const [r, id, sub] = parts;
  if (r === 'compute' && id === 'funcs') {
    if (!sub && req.method === 'GET') return json(200, page([...funcs.values()])); // sign-in key check
    const f = funcs.get(sub);
    if (f) return json(200, { data: f });
  }
  return json(404, { errors: [{ title: 'Not found' }] });
}

before(async () => {
  mock = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    req.resume();
    req.on('end', () => handle(req, res));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.TELNYX_API_BASE = `http://127.0.0.1:${mock.address().port}`;
  access = await import('../lib/access.js');
  profile = { id: 'p-access', apiKey: KEY };
});

after(() => mock?.close());

const rejects = (p, status, re) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; });
const onlyFunctionRequests = (from) => requests.slice(from).every((r) => r.url.startsWith('/v2/compute/funcs'));

test('function access reports Private Ingress and network bindings from the function record only', async () => {
  const from = requests.length;
  const a = await access.functionAccess(profile, FUNC);
  assert.equal(a.function.name, 'internal-api');
  assert.equal(a.private, null, 'not reported unless the record carries it');
  assert.equal(a.privateAccess.status, 'active');
  assert.equal(a.privateAccess.address, '172.27.0.2');
  assert.equal(a.privateAccess.extra, undefined, 'only documented fields pass');
  assert.equal(a.privateName, 'internal-api-66666666-6.private.telnyxcompute.com');
  assert.equal(a.networkBindings.length, 1);
  assert.deepEqual(a.networkBindings[0].fields, [['network_interface_id', IFACE], ['ingress', 'true']]);
  assert.equal(a.interfaces, undefined, 'no list of interfaces from outside Edge Compute');

  const plain = await access.functionAccess(profile, PLAIN_FUNC);
  assert.equal(plain.privateAccess, null);
  assert.deepEqual(plain.networkBindings, []);

  funcs.get(PLAIN_FUNC).private = true;
  assert.equal((await access.functionAccess(profile, PLAIN_FUNC)).private, true);
  delete funcs.get(PLAIN_FUNC).private;
  await rejects(access.functionAccess(profile, '../x'), 400, /Invalid id/);
  assert.ok(onlyFunctionRequests(from), 'only the Edge function endpoint is called');
});

test('func.toml snippet follows the documented settings', async () => {
  const { tomlSnippet } = await import('../public/access.js');
  const ingressOnly = tomlSnippet({ funcId: FUNC, funcName: 'internal-api', isPrivate: true, interfaceId: IFACE, peer: false, ingress: true });
  assert.equal(ingressOnly.text, `[edge_compute]\nfunc_id = "${FUNC}"\nfunc_name = "internal-api"\nprivate = true\n\n[network.PRIVATE_NET]\nid = "${IFACE}"\npeer = false\ningress = true\n`);
  assert.deepEqual(ingressOnly.warnings, []);
  const peerOnly = tomlSnippet({ interfaceId: IFACE, bindingName: 'DB_NET' });
  assert.match(peerOnly.text, /\[network\.DB_NET\]\nid = ".+"\n$/);
  assert.ok(!/peer =|ingress =/.test(peerOnly.text), 'peer defaults to true and is not written');
  assert.ok(tomlSnippet({ peer: true }).warnings.some((w) => /Enter a WireGuard Interface id/.test(w)));
  const unreachable = tomlSnippet({ isPrivate: true, peer: false });
  assert.ok(unreachable.warnings.some((w) => /nothing can reach/.test(w)));
  const neither = tomlSnippet({ interfaceId: IFACE, peer: false, ingress: false });
  assert.ok(!/\[network|peer = false/.test(neither.text), 'no binding without peer or ingress');
  assert.ok(neither.warnings.some((w) => /peer, ingress or both/.test(w)));
  assert.ok(!neither.warnings.some((w) => /peer = false|default/.test(w)), 'no warning about lines that are not written');
  assert.deepEqual(tomlSnippet({ peer: false }).warnings, ['These are the defaults: a public function without a network binding.']);
  const injected = tomlSnippet({ funcName: 'a"b\\c\nd', interfaceId: 'x"]\n[edge_compute]', bindingName: 'bad name]' });
  assert.match(injected.text, /func_name = "a\\"b\\\\cd"/);
  assert.match(injected.text, /\[network\.PRIVATE_NET\]/);
  assert.equal(injected.text.match(/^\[edge_compute\]$/gm).length, 1, 'a pasted interface id cannot add a TOML section');
});

test('the API key never appears in results', async () => {
  const out = JSON.stringify([await access.functionAccess(profile, FUNC), await access.functionAccess(profile, PLAIN_FUNC)]);
  assert.ok(!out.includes(KEY));
});

// A minimal stand-in for the DOM: enough for public/access.js to build its nodes.
class FakeNode {
  constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.dataset = {}; this.className = ''; this.value = ''; this.checked = false; this.disabled = false; this.clicks = 0; }
  append(...xs) { for (const x of xs) this.children.push(x); }
  click() { this.clicks += 1; }
  replaceChildren(...xs) { this.children = xs.filter((x) => x !== null && x !== undefined); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  remove() {}
  get textContent() { return this.children.map((c) => (c instanceof FakeNode ? c.textContent : String(c))).join(''); }
  set textContent(v) { this.children = [String(v)]; }
  find(pred) { if (pred(this)) return this; for (const c of this.children) { const f = c instanceof FakeNode && c.find(pred); if (f) return f; } return null; }
}

// The app's builders (UI in app.js) that access.js takes from deps.ui, with the same signatures.
function testUi() {
  const h = (tag, props, ...children) => {
    const [name, ...classes] = tag.split('.');
    const el = document.createElement(name || 'div');
    if (classes.length) el.className = classes.join(' ');
    if (props === null || props === undefined || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { children.unshift(props); props = {}; }
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
      else if (k === 'data') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'href') el.setAttribute(k, /^(https?:\/\/|#|\/(?!\/))/i.test(String(v)) ? String(v) : '#');
      else if (['value', 'checked', 'selected', 'disabled'].includes(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    el.append(...children.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false && x !== '').map((x) => (x instanceof Node ? x : String(x))));
    return el;
  };
  const cell = (c) => (c && typeof c === 'object' && !(c instanceof Node) && !Array.isArray(c) ? h('td', { class: c.cls }, c.v) : h('td', null, c));
  return {
    h,
    chip: (s) => h('span.chip', s || '—'),
    card: (title, body, extra = null) => h('div.card', h('div.hd', h('h3', null, title), extra), h('div.bd', body)),
    table: (headers, rows) => h('table', h('thead', h('tr', headers.map((x) => h('th', null, x)))), h('tbody', rows.map((r) => h('tr', { data: { href: r.href } }, r.cells.map(cell))))),
    note: (msg, cls = 'bad') => h('div', { class: `note ${cls}` }, msg),
    loading: () => h('div.loading'),
    extLink: (href, label) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label),
  };
}

function fakeDeps() {
  const toasts = [];
  const api = async (method, path) => {
    const parts = new URL(path, 'http://x').pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[1] === 'functions' && parts[3] === 'access') return access.functionAccess(profile, parts[2]);
    throw new Error(`unexpected ${path}`);
  };
  return { ui: testUi(), api, toast: (m, bad) => toasts.push([m, !!bad]), alive: () => true, toasts };
}

const withDom = async (fn) => {
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeNode(t), body: new FakeNode('body') };
  try { return await fn(await import('../public/access.js')); } finally {
    delete globalThis.document;
    delete globalThis.Node;
  }
};

test('the access tab renders with DOM nodes only and fills the binding from the record', () => withDom(async (ui) => {
  const tab = new FakeNode('div');
  await ui.renderFunctionAccess(tab, { id: FUNC, ...fakeDeps() });
  const text = tab.textContent;
  assert.match(text, /internal-api-66666666-6\.private\.telnyxcompute\.com/);
  assert.match(text, /172\.27\.0\.2/);
  assert.match(text, new RegExp(IFACE));
  const iface = tab.find((n) => n.tagName === 'INPUT' && n.attrs.name === 'interface');
  assert.equal(iface.value, IFACE, 'the interface id comes from the function record');
  const pre = tab.find((n) => n.tagName === 'PRE');
  assert.match(pre.textContent, /\[network\.PRIVATE_NET\]\nid = "33333333-3333-4333-8333-333333333333"\ningress = true/);
  assert.equal(tab.find((n) => n.tagName === 'SELECT'), null, 'no picker loaded from another API');
  assert.equal(tab.find((n) => n.tagName === 'A' && /#\/networks/.test(n.attrs.href || '')), null, 'no link to a Networks page');

  // Typing an id redraws the lines.
  iface.value = '  88888888-8888-4888-8888-888888888888 ';
  iface.listeners.input[0]();
  assert.match(pre.textContent, /id = "88888888-8888-4888-8888-888888888888"/);
}));

test('the access tab on a function with no private access or bindings', () => withDom(async (ui) => {
  const tab = new FakeNode('div');
  await ui.renderFunctionAccess(tab, { id: PLAIN_FUNC, ...fakeDeps() });
  assert.match(tab.textContent, /Not set up/);
  assert.equal(tab.find((n) => n.tagName === 'INPUT' && n.attrs.name === 'interface').value, '');
}));

// ---------- through server.js ----------

test('server: /api/functions/:id/access is routed and validated; /api/networks is gone', async () => {
  const { startPanel, client } = await import('./harness.js');
  const panel = await startPanel({ apiBase: process.env.TELNYX_API_BASE });
  try {
    const transcript = [];
    const c = client(panel.base, transcript);
    assert.equal((await c.req('POST', '/auth/login', { apiKey: KEY, profileName: 'Access' })).status, 200);

    const from = requests.length;
    const acc = await c.req('GET', `/api/functions/${FUNC}/access`);
    assert.equal(acc.status, 200, JSON.stringify(acc.data));
    assert.equal(acc.data.privateAccess.status, 'active');
    assert.equal((await c.req('GET', `/api/functions/${FUNC}/access?x=1`)).status, 400);
    assert.equal((await c.req('POST', `/api/functions/${FUNC}/access`, {})).status, 405);
    assert.ok(onlyFunctionRequests(from), 'the tab calls only the Edge function endpoint');

    for (const p of ['/api/networks', '/api/networks/regions?service=cloud_vpn', `/api/networks/${IFACE}`]) {
      const r = await c.req('GET', p);
      assert.ok(r.status === 404 || r.status === 400, `${p} answered ${r.status}`);
    }
    assert.ok(!requests.slice(from).some((r) => /networks|wireguard|dns_servers|network_coverage/.test(r.url)), 'no Networking API is called');
    assert.doesNotMatch(panel.output(), /KEY_ACCESS_TEST/, 'no API key in the server log');
    assert.ok(transcript.every((t) => !t.includes(KEY)), 'the API key never comes back');
  } finally {
    panel.stop();
  }
});
