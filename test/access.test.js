// Private access and networking: lib/access.js against its own small mock of the
// Telnyx Networks, WireGuard, DNS server, coverage and function endpoints.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

const KEY = 'KEY_ACCESS_TEST_0123456789';
const NET = '11111111-1111-4111-8111-111111111111';
const OTHER_NET = '22222222-2222-4222-8222-222222222222';
const IFACE = '33333333-3333-4333-8333-333333333333';
const OTHER_IFACE = '44444444-4444-4444-8444-444444444444';
const PEER = '55555555-5555-4555-8555-555555555555';
const FUNC = '66666666-6666-4666-8666-666666666666';
const PLAIN_FUNC = '77777777-7777-4777-8777-777777777777';
const PUBKEY = `${'A'.repeat(43)}=`;

const db = {
  networks: new Map([[NET, { id: NET, record_type: 'network', name: 'acme', created_at: '2026-12-01T00:00:00Z' }], [OTHER_NET, { id: OTHER_NET, name: 'other' }]]),
  interfaces: new Map([
    [IFACE, { id: IFACE, record_type: 'wireguard_interface', name: 'acme-ashburn-va', network_id: NET, status: 'provisioned', region_code: 'ashburn-va', endpoint: '64.16.243.3:5167', public_key: 'pub=' }],
    [OTHER_IFACE, { id: OTHER_IFACE, name: 'other-if', network_id: OTHER_NET, status: 'provisioned', region_code: 'prod-ld6' }],
  ]),
  peers: new Map([[PEER, { id: PEER, name: 'laptop', wireguard_interface_id: IFACE, last_seen: null }]]),
  dns: new Map(),
  funcs: new Map([
    [FUNC, {
      id: FUNC, name: 'internal-api', status: 'deploy_ok', invoke_url: 'https://internal-api-66666666-6.telnyxcompute.com',
      bindings: [{ binding_type: 'network', env_name: 'PRIVATE_NET', status: 'ready', network_interface_id: IFACE, ingress: true }, { binding_type: 'kv', env_name: 'CACHE', kv_id: 'kv1' }],
      private_access: { network_interface_id: IFACE, wireguard_peer_id: 'peer-ingress', address: '172.27.0.2', hostnames: ['internal-api-66666666-6.private.telnyxcompute.com', 'internal-api-66666666-6.telnyxcompute.com'], status: 'active', extra: 'dropped' },
    }],
    [PLAIN_FUNC, { id: PLAIN_FUNC, name: 'public-fn', status: 'deploy_ok', invoke_url: 'https://public-fn-77777777-7.telnyxcompute.com', bindings: [] }],
  ]),
};
const requests = [];
let mock, access, profile;

const page = (rows) => ({ data: rows, meta: { page_number: 1, total_pages: 1, total_results: rows.length } });
const notFound = (res) => { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ errors: [{ title: 'Not found' }] })); };

function handle(req, res, body) {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop v2
  const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { errors: [{ title: 'Authentication failed' }] });
  const M = req.method;
  const [r, id, sub] = parts;
  const table = { networks: db.networks, wireguard_interfaces: db.interfaces, wireguard_peers: db.peers, dns_servers: db.dns }[r];
  if (r === 'network_coverage') return json(200, page([
    { location: { code: 'ashburn-va', name: 'Ashburn VA, US', region: 'AMER' }, available_services: ['cloud_vpn', 'dns_server', 'tailscale_subnet_router'] },
    { location: { code: 'chicago-il', name: 'Chicago IL, US', region: 'AMER' }, available_services: ['virtual_cross_connect', 'cloud_vpn'] },
    { location: { code: 'frankfurt-de', name: 'Frankfurt, DE' }, available_services: ['virtual_cross_connect'] },
  ]));
  if (r === 'compute' && id === 'funcs') {
    if (!sub && M === 'GET') return json(200, page([...db.funcs.values()])); // sign-in key check
    const f = db.funcs.get(sub);
    return f ? json(200, { data: f }) : notFound(res);
  }
  if (!table) return notFound(res);
  if (!id) {
    if (M === 'GET') {
      let rows = [...table.values()];
      for (const [k, v] of url.searchParams) {
        const m = /^filter\[(\w+)\]$/.exec(k);
        if (m) rows = rows.filter((x) => x[m[1]] === v);
      }
      return json(200, page(rows));
    }
    if (M === 'POST') {
      const item = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
      if (r === 'wireguard_interfaces') item.status = 'provisioning';
      if (r === 'dns_servers') Object.assign(item, { status: 'provisioning', address: '172.27.240.14' });
      table.set(item.id, item);
      // A generated key pair comes back once with the private key.
      if (r === 'wireguard_peers' && !body.public_key) return json(201, { data: { ...item, private_key: 'PRIVATE_KEY_ONCE=' } });
      return json(201, { data: item });
    }
    return json(405, {});
  }
  const item = table.get(id);
  if (!item) return notFound(res);
  if (r === 'wireguard_peers' && sub === 'config' && M === 'GET') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('[Interface]\nPrivateKey = <your private key>\nAddress = 172.27.0.3/32\n\n[Peer]\nPublicKey = pub=\nAllowedIPs = 172.27.0.0/24\nEndpoint = 64.16.243.3:5167\n');
  }
  if (sub) return notFound(res);
  if (M === 'GET') return json(200, { data: item });
  if (M === 'PATCH') { Object.assign(item, body); return json(200, { data: item }); }
  if (M === 'DELETE') { table.delete(id); return json(200, { data: item }); }
  return json(405, {});
}

before(async () => {
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ method: req.method, url: req.url, body });
      handle(req, res, body);
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.TELNYX_API_BASE = `http://127.0.0.1:${mock.address().port}`;
  access = await import('../lib/access.js');
  profile = { id: 'p-access', apiKey: KEY };
});

after(() => mock?.close());

const route = (method, path, body, query = '') => access.networkRoute(profile, method, path.split('/').filter(Boolean), new URLSearchParams(query), async () => body);
const rejects = (p, status, re) => assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; });

test('function access reports Private Ingress, network bindings and interfaces', async () => {
  const a = await access.functionAccess(profile, FUNC);
  assert.equal(a.function.name, 'internal-api');
  assert.equal(a.private, null, 'not reported unless the record carries it');
  assert.equal(a.privateAccess.status, 'active');
  assert.equal(a.privateAccess.address, '172.27.0.2');
  assert.equal(a.privateAccess.extra, undefined, 'only documented fields pass');
  assert.equal(a.privateName, 'internal-api-66666666-6.private.telnyxcompute.com');
  assert.equal(a.networkBindings.length, 1);
  assert.deepEqual(a.networkBindings[0].fields, [['network_interface_id', IFACE], ['ingress', 'true']]);
  const iface = a.interfaces.find((x) => x.id === IFACE);
  assert.equal(iface.network_name, 'acme');
  assert.equal(iface.region_code, 'ashburn-va');

  const plain = await access.functionAccess(profile, PLAIN_FUNC);
  assert.equal(plain.privateAccess, null);
  assert.deepEqual(plain.networkBindings, []);

  db.funcs.get(PLAIN_FUNC).private = true;
  assert.equal((await access.functionAccess(profile, PLAIN_FUNC)).private, true);
  await rejects(access.functionAccess(profile, '../x'), 400, /Invalid id/);
});

test('coverage lists regions per service and rejects unknown services', async () => {
  const vpn = await route('GET', 'regions', undefined, 'service=cloud_vpn');
  assert.deepEqual(vpn.regions.map((r) => r.code), ['ashburn-va', 'chicago-il']);
  const dns = await route('GET', 'regions', undefined, 'service=dns_server');
  assert.deepEqual(dns.regions.map((r) => r.code), ['ashburn-va']);
  await rejects(route('GET', 'regions', undefined, 'service=virtual_cross_connect'), 400, /service/);
});

test('networks: list, create, rename, detail and delete with validation', async () => {
  const list = await route('GET', '');
  assert.equal(list.items.find((n) => n.id === NET).interfaces, 1);
  await rejects(route('POST', '', { name: '   ' }), 400, /name is required/);
  await rejects(route('POST', '', { name: 'x'.repeat(101) }), 400);
  await rejects(route('POST', '', { name: 'a\nb' }), 400);
  await rejects(route('POST', '', 'not an object'), 400);
  const created = await route('POST', '', { name: '  lab  ', extra: 'ignored' });
  assert.equal(created.item.name, 'lab');
  const sent = requests.findLast((r) => r.method === 'POST' && r.url === '/v2/networks');
  assert.deepEqual(sent.body, { name: 'lab' }, 'only documented fields are sent');
  assert.equal((await route('PATCH', created.item.id, { name: 'lab2' })).item.name, 'lab2');

  const d = await route('GET', NET);
  assert.equal(d.item.name, 'acme');
  assert.equal(d.interfaces.length, 1);
  assert.equal(d.interfaces[0].peers[0].name, 'laptop');
  assert.deepEqual(d.dns, []);

  assert.deepEqual(await route('DELETE', created.item.id), { ok: true });
  await rejects(route('GET', 'not-a-uuid'), 400, /Invalid network id/);
  await rejects(route('PUT', NET), 405);
  await rejects(route('GET', `${NET}/routes`), 404);
});

test('interfaces and DNS servers validate input and must belong to the Network', async () => {
  await rejects(route('POST', `${NET}/interfaces`, { region_code: 'Bad Region!' }), 400, /region/);
  const made = await route('POST', `${NET}/interfaces`, { region_code: 'chicago-il', name: 'acme-chicago' });
  assert.equal(made.item.status, 'provisioning');
  assert.deepEqual(requests.findLast((r) => r.url === '/v2/wireguard_interfaces' && r.method === 'POST').body, { network_id: NET, region_code: 'chicago-il', name: 'acme-chicago' });
  await rejects(route('DELETE', `${NET}/interfaces/${OTHER_IFACE}`), 404, /not found/);
  assert.ok(db.interfaces.has(OTHER_IFACE), 'an interface of another Network is not deleted');
  assert.deepEqual(await route('DELETE', `${NET}/interfaces/${made.item.id}`), { ok: true });

  await rejects(route('POST', `${NET}/dns`, { region_code: 'ashburn-va' }), 400, /name is required/);
  const dns = await route('POST', `${NET}/dns`, { region_code: 'ashburn-va', name: 'acme-dns' });
  assert.equal(dns.item.address, '172.27.240.14');
  await rejects(route('DELETE', `${OTHER_NET}/dns/${dns.item.id}`), 404);
  assert.deepEqual(await route('DELETE', `${NET}/dns/${dns.item.id}`), { ok: true });
});

test('peers: the private key comes back once inside the config and is never stored', async () => {
  const listed = await route('GET', `${NET}/interfaces/${IFACE}/peers`);
  assert.equal(listed.items[0].id, PEER);
  await rejects(route('GET', `${OTHER_NET}/interfaces/${IFACE}/peers`), 404);
  await rejects(route('POST', `${NET}/interfaces/${IFACE}/peers`, { name: 'x', public_key: 'short' }), 400, /public key/);

  const made = await route('POST', `${NET}/interfaces/${IFACE}/peers`, { name: 'laptop2' });
  assert.equal(made.item.private_key, undefined);
  assert.equal(made.privateKeyIncluded, true);
  assert.match(made.config, /^PrivateKey = PRIVATE_KEY_ONCE=$/m);
  assert.ok(!made.config.includes('<your private key>'));

  const own = await route('POST', `${NET}/interfaces/${IFACE}/peers`, { name: 'server', public_key: PUBKEY });
  assert.equal(own.privateKeyIncluded, false);
  assert.deepEqual(requests.findLast((r) => r.url === '/v2/wireguard_peers' && r.method === 'POST').body, { wireguard_interface_id: IFACE, name: 'server', public_key: PUBKEY });

  const cfg = await route('GET', `${NET}/interfaces/${IFACE}/peers/${PEER}/config`);
  assert.match(cfg.config, /\[Peer\]/);
  await rejects(route('GET', `${NET}/interfaces/${OTHER_IFACE}/peers/${PEER}/config`), 404);
  // Upper-case UUIDs in the URL are the same objects: ids are compared once normalised.
  const upper = await route('GET', `${NET.toUpperCase()}/interfaces/${IFACE.toUpperCase()}/peers/${PEER.toUpperCase()}/config`);
  assert.match(upper.config, /\[Peer\]/);
  const detail = await route('GET', NET);
  assert.ok(!JSON.stringify(detail).includes('PRIVATE_KEY_ONCE'), 'peer lists never carry a private key');
  assert.deepEqual(await route('DELETE', `${NET}/interfaces/${IFACE}/peers/${made.item.id}`), { ok: true });
  await rejects(route('DELETE', `${NET}/interfaces/${IFACE}/peers/not-a-uuid`), 400);
});

test('fillConfig puts the key in [Interface] whatever the template holds', () => {
  assert.equal(access.fillConfig('[Interface]\nPrivateKey = x\n', 'K='), '[Interface]\nPrivateKey = K=\n');
  assert.equal(access.fillConfig('[Interface]\nAddress = 1\n', 'K='), '[Interface]\nPrivateKey = K=\nAddress = 1\n');
  assert.equal(access.fillConfig('Address = 1\n', 'K='), '[Interface]\nPrivateKey = K=\nAddress = 1\n');
  assert.equal(access.fillConfig('[Interface]\n', ''), '[Interface]\n');
});

test('func.toml snippet follows the documented settings', async () => {
  const { tomlSnippet } = await import('../public/access.js');
  const ingressOnly = tomlSnippet({ funcId: FUNC, funcName: 'internal-api', isPrivate: true, interfaceId: IFACE, peer: false, ingress: true });
  assert.equal(ingressOnly.text, `[edge_compute]\nfunc_id = "${FUNC}"\nfunc_name = "internal-api"\nprivate = true\n\n[network.PRIVATE_NET]\nid = "${IFACE}"\npeer = false\ningress = true\n`);
  assert.deepEqual(ingressOnly.warnings, []);
  const peerOnly = tomlSnippet({ interfaceId: IFACE, bindingName: 'DB_NET' });
  assert.match(peerOnly.text, /\[network\.DB_NET\]\nid = ".+"\n$/);
  assert.ok(!/peer =|ingress =/.test(peerOnly.text), 'peer defaults to true and is not written');
  const unreachable = tomlSnippet({ isPrivate: true, peer: false });
  assert.ok(unreachable.warnings.some((w) => /nothing can reach/.test(w)));
  const neither = tomlSnippet({ interfaceId: IFACE, peer: false, ingress: false });
  assert.ok(!/\[network|peer = false/.test(neither.text), 'no binding without peer or ingress');
  assert.ok(neither.warnings.some((w) => /peer, ingress or both/.test(w)));
  assert.ok(!neither.warnings.some((w) => /peer = false|default/.test(w)), 'no warning about lines that are not written');
  assert.deepEqual(tomlSnippet({ peer: false }).warnings, ['These are the defaults: a public function without a network binding.']);
  const injected = tomlSnippet({ funcName: 'a"b\\c\nd', interfaceId: IFACE, bindingName: 'bad name]' });
  assert.match(injected.text, /func_name = "a\\"b\\\\cd"/);
  assert.match(injected.text, /\[network\.PRIVATE_NET\]/);
});

test('the API key never appears in results', async () => {
  const out = JSON.stringify([await access.functionAccess(profile, FUNC), await route('GET', ''), await route('GET', NET)]);
  assert.ok(!out.includes(KEY));
});

// A minimal stand-in for the DOM: enough for public/access.js to build its nodes.
class FakeNode {
  constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.dataset = {}; this.className = ''; this.value = ''; this.checked = false; this.disabled = false; this.clicks = 0; }
  append(...xs) { for (const x of xs) this.children.push(x); }
  click() { this.clicks += 1; }
  // Like a form reset: inputs go back to their value attribute (h() sets value as a property).
  reset() { this.find((n) => { if (n.tagName === 'INPUT') n.value = n.attrs.value ?? ''; return false; }); }
  replaceChildren(...xs) { this.children = xs.filter((x) => x !== null && x !== undefined); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  remove() {}
  get textContent() { return this.children.map((c) => (c instanceof FakeNode ? c.textContent : String(c))).join(''); }
  set textContent(v) { this.children = [String(v)]; }
  find(pred) { if (pred(this)) return this; for (const c of this.children) { const f = c instanceof FakeNode && c.find(pred); if (f) return f; } return null; }
}

// FormData over FakeNode: the named inputs and selects of a form.
class FakeFormData {
  constructor(form) { this.entries = []; form.find((n) => { if ((n.tagName === 'INPUT' || n.tagName === 'SELECT') && n.attrs.name) this.entries.push([n.attrs.name, n.value]); return false; }); }
  [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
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
    empty: (...msg) => h('div.empty', ...msg),
    extLink: (href, label) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label),
  };
}

function fakeDeps() {
  const toasts = [];
  const api = async (method, path, body) => {
    const u = new URL(path, 'http://x');
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[1] === 'functions' && parts[3] === 'access') return access.functionAccess(profile, parts[2]);
    if (parts[1] === 'networks') return access.networkRoute(profile, method, parts.slice(2), u.searchParams, async () => body);
    throw new Error(`unexpected ${path}`);
  };
  return { ui: testUi(), api, toast: (m, bad) => toasts.push([m, !!bad]), alive: () => true, refresh: () => {}, toasts };
}

test('the access tab and Network page render with DOM nodes only', async () => {
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeNode(t), body: new FakeNode('body') };
  const ui = await import('../public/access.js');
  try {
    const tab = new FakeNode('div');
    await ui.renderFunctionAccess(tab, { id: FUNC, ...fakeDeps() });
    const text = tab.textContent;
    assert.match(text, /internal-api-66666666-6\.private\.telnyxcompute\.com/);
    assert.match(text, /172\.27\.0\.2/);
    const pre = tab.find((n) => n.tagName === 'PRE');
    assert.match(pre.textContent, /\[network\.PRIVATE_NET\]\nid = "33333333-3333-4333-8333-333333333333"\ningress = true/);

    const page = new FakeNode('div');
    const loaded = [];
    await ui.renderNetworkDetail(page, { id: NET, ...fakeDeps(), onLoad: (n) => loaded.push(n.name) });
    assert.deepEqual(loaded, ['acme'], 'onLoad gets the Network, for the breadcrumb');
    assert.match(page.textContent, /acme-ashburn-va/);
    assert.match(page.textContent, /laptop/);
    const regionOptions = [];
    page.find((n) => { if (n.tagName === 'OPTION') regionOptions.push(n.value); return false; });
    assert.ok(regionOptions.includes('ashburn-va') && regionOptions.includes('chicago-il'));

    const list = new FakeNode('div');
    await ui.renderNetworks(list, fakeDeps());
    assert.match(list.textContent, /acme/);
    assert.ok(list.find((n) => n.tagName === 'TR' && n.dataset.href === `#/networks/${NET}`), 'a Network row opens the Network');
  } finally {
    delete globalThis.document;
    delete globalThis.Node;
  }
});

test('deletes use the injected confirm dialog, typing the name for Networks and interfaces', async () => {
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeNode(t), body: new FakeNode('body') };
  const ui = await import('../public/access.js');
  try {
    const calls = [];
    const page = new FakeNode('div');
    await ui.renderNetworkDetail(page, { id: NET, ...fakeDeps(), confirmDanger: async (o) => { calls.push(o); return null; } });
    const click = (label) => page.find((n) => n.tagName === 'BUTTON' && n.textContent === label).listeners.click[0]();
    await click('Delete Network');
    await click('Delete');
    assert.equal(calls[0].name, 'acme');
    assert.equal(calls[0].action, 'Delete Network');
    assert.equal(typeof calls[0].onConfirm, 'function');
    assert.equal(calls[1].name, 'acme-ashburn-va');
    assert.equal(calls[1].title, 'Delete WireGuard Interface');
    for (const c of calls) assert.doesNotMatch(c.message, /acme/, 'the dialog message carries no Telnyx data');
    assert.ok(db.networks.has(NET) && db.interfaces.has(IFACE), 'nothing is deleted before the dialog confirms');
  } finally {
    delete globalThis.document;
    delete globalThis.Node;
  }
});

test('a new peer: its config saves as a .conf download, the form resets and nothing wipes the key before Done', async () => {
  globalThis.Node = FakeNode;
  globalThis.FormData = FakeFormData;
  globalThis.document = { createElement: (t) => new FakeNode(t), body: new FakeNode('body') };
  const { createObjectURL, revokeObjectURL } = URL;
  const blobs = [];
  URL.createObjectURL = (b) => { blobs.push(b); return 'blob:http://127.0.0.1/0000-peer-conf'; };
  URL.revokeObjectURL = () => {};
  const ui = await import('../public/access.js');
  try {
    let refreshes = 0;
    const deps = { ...fakeDeps(), refresh: () => { refreshes += 1; } };
    const page = new FakeNode('div');
    await ui.renderNetworkDetail(page, { id: NET, ...deps });
    const button = (label) => page.find((n) => n.tagName === 'BUTTON' && n.textContent === label);
    const form = (label) => page.find((n) => n.tagName === 'FORM' && n.find((b) => b.tagName === 'BUTTON' && b.textContent === label));
    const field = (f, name) => f.find((n) => n.attrs.name === name);
    const submit = (f) => f.listeners.submit[0]({ preventDefault() {} });
    const peerPosts = () => requests.filter((r) => r.method === 'POST' && r.url === '/v2/wireguard_peers').length;

    const add = form('Add peer');
    field(add, 'name').value = 'my phone';
    await submit(add);
    assert.match(page.textContent, /PrivateKey = PRIVATE_KEY_ONCE=/);
    assert.equal(field(add, 'name').value, '', 'the Add peer form is reset');

    button('Save as file').listeners.click[0]();
    const a = document.body.children.find((n) => n.tagName === 'A');
    assert.equal(a.href, 'blob:http://127.0.0.1/0000-peer-conf', 'the link is the blob URL, not #');
    assert.equal(a.attrs.download, 'my_phone.conf');
    assert.equal(a.clicks, 1);
    assert.match(await blobs[0].text(), /PrivateKey = PRIVATE_KEY_ONCE=/);

    // While the key is on screen, a change elsewhere does not re-render the page…
    await submit(form('Rename'));
    assert.equal(refreshes, 0);
    assert.match(deps.toasts.at(-1)[0], /click Done/);
    // …and another peer is not added over it.
    const posts = peerPosts();
    field(add, 'name').value = 'second';
    await submit(add);
    assert.equal(peerPosts(), posts, 'no second peer while the first key is shown');
    assert.match(add.textContent, /click Done/);
    assert.match(page.textContent, /PRIVATE_KEY_ONCE/);

    button('Done').listeners.click[0]();
    assert.equal(refreshes, 1, 'Done refreshes the page');
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    for (const [k, p] of db.peers) if (p.name === 'my phone') db.peers.delete(k);
    delete globalThis.document;
    delete globalThis.FormData;
    delete globalThis.Node;
  }
});

// ---------- through server.js ----------

test('server: /api/networks and /api/functions/:id/access are routed, validated and keep keys out of the log', async () => {
  const { startPanel, client } = await import('./harness.js');
  const panel = await startPanel({ apiBase: process.env.TELNYX_API_BASE });
  try {
    const transcript = [];
    const c = client(panel.base, transcript);
    assert.equal((await c.req('POST', '/auth/login', { apiKey: KEY, profileName: 'Net' })).status, 200);

    const list = await c.req('GET', '/api/networks');
    assert.equal(list.status, 200, JSON.stringify(list.data));
    assert.ok(list.data.items.some((n) => n.id === NET));
    assert.equal((await c.req('GET', '/api/networks/regions?service=cloud_vpn')).status, 200);
    assert.equal((await c.req('GET', '/api/networks/regions?service=nope')).status, 400);
    assert.equal((await c.req('GET', '/api/networks?service=cloud_vpn')).status, 400, 'service only on /regions');
    assert.equal((await c.req('GET', '/api/networks?x=1')).status, 400);
    assert.equal((await c.req('GET', '/api/networks/not-a-uuid')).status, 400);
    assert.equal((await c.req('GET', `/api/networks/${NET}`)).status, 200);
    assert.equal((await c.req('GET', `/api/networks/${NET}/interfaces/${IFACE}/peers/${PEER}/config/x/y`)).status, 404);
    assert.equal((await c.req('PUT', `/api/networks/${NET}`, { name: 'x' })).status, 405);

    const acc = await c.req('GET', `/api/functions/${FUNC}/access`);
    assert.equal(acc.status, 200, JSON.stringify(acc.data));
    assert.equal(acc.data.privateAccess.status, 'active');
    assert.equal((await c.req('GET', `/api/functions/${FUNC}/access?x=1`)).status, 400);
    assert.equal((await c.req('POST', `/api/functions/${FUNC}/access`, {})).status, 405);

    const peer = await c.req('POST', `/api/networks/${NET}/interfaces/${IFACE}/peers`, { name: 'phone' });
    assert.equal(peer.status, 200, JSON.stringify(peer.data));
    assert.doesNotMatch(panel.output(), /PRIVATE_KEY_ONCE|KEY_ACCESS_TEST/, 'no private key or API key in the server log');
    assert.ok(transcript.every((t) => !t.includes(KEY)), 'the API key never comes back');
  } finally {
    panel.stop();
  }
});
