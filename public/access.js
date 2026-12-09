// Access & networking: Private Ingress, network bindings and the Networks they use.
//
// Everything here is built with DOM APIs; no string from Telnyx or the user is
// parsed as HTML. The page code receives its helpers by injection:
//
//   deps = {
//     ui                                            the app's element builders (UI in app.js):
//                                                   h, chip, card, table, note, loading, empty, extLink
//     api(method, path, body) -> Promise<json>   the panel's fetch wrapper (CSRF headers)
//     toast(message, isError)                      a short notice
//     alive() -> boolean                            false once the user navigated away
//     refresh()                                     re-render the current page
//     copy?(text) -> Promise                        clipboard (defaults to navigator.clipboard)
//     save?(fileName, text) -> Promise              save a file (defaults to a browser download)
//     confirmDanger?({title, message, name, action, onConfirm}) -> Promise
//                                                  the app's delete dialog (defaults to a second click)
//     onLoad?(network)                              renderNetworkDetail: called with the Network once loaded
//   }
//
// Exports:
//   ACCESS_TAB                                  ['access', 'Access & networking'] for the function tab list
//   NETWORKS_PAGE                               nav/page metadata for the Networks page
//   tomlSnippet(options) -> {text, warnings}    func.toml lines for private access / a network binding
//   renderFunctionAccess(el, {id, ...deps})     the function detail tab
//   renderNetworks(el, deps)                    the Networks list page
//   renderNetworkDetail(el, {id, ...deps})      one Network: interfaces, peers, DNS servers

export const ACCESS_TAB = ['access', 'Access & networking'];
export const NETWORKS_PAGE = { key: 'networks', title: 'Networks', one: 'network', href: '#/networks' };

const DOCS = {
  ingress: 'https://developers.telnyx.com/docs/edge-compute/private-ingress',
  settings: 'https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/settings',
  binding: 'https://developers.telnyx.com/docs/edge-compute/runtime/bindings/network',
  network: 'https://developers.telnyx.com/docs/network/overview',
};

// ---------- func.toml snippet (pure, no DOM) ----------

const tomlString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f]/g, '')}"`;
export const BINDING_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

/**
 * The func.toml lines for the chosen setup, following the Private Ingress
 * settings: `private` in [edge_compute]; `id`, `peer` and `ingress` in a
 * [network.<NAME>] block. `peer` defaults to true and is written only when false,
 * which happens only next to `ingress = true` (ship rejects `peer = false` alone).
 */
export function tomlSnippet({ funcId = '', funcName = '', isPrivate = false, bindingName = 'PRIVATE_NET', interfaceId = '', peer = true, ingress = false } = {}) {
  const warnings = [];
  const lines = ['[edge_compute]'];
  if (funcId) lines.push(`func_id = ${tomlString(funcId)}`);
  if (funcName) lines.push(`func_name = ${tomlString(funcName)}`);
  lines.push(`private = ${isPrivate ? 'true' : 'false'}`);
  const wantsNetwork = peer || ingress;
  if (wantsNetwork && !interfaceId) warnings.push('Pick a WireGuard Interface to add the network binding.');
  if (!wantsNetwork && interfaceId) warnings.push('Check peer, ingress or both to add a network binding for this interface.');
  if (wantsNetwork && interfaceId) {
    const name = BINDING_NAME.test(bindingName) ? bindingName : 'PRIVATE_NET';
    if (name !== bindingName) warnings.push('Binding names use capital letters, digits and _, and start with a letter or _. PRIVATE_NET is used instead.');
    lines.push('', `[network.${name}]`, `id = ${tomlString(interfaceId)}`);
    if (!peer) lines.push('peer = false');
    if (ingress) lines.push('ingress = true');
  }
  if (isPrivate && !(ingress && interfaceId)) warnings.push('With private = true and no ingress binding, nothing can reach the function.');
  if (!wantsNetwork && !isPrivate && !interfaceId) warnings.push('These are the defaults: a public function without a network binding.');
  return { text: `${lines.join('\n')}\n`, warnings };
}

// ---------- DOM helpers ----------

const enc = encodeURIComponent;
const networkHref = (id) => `${NETWORKS_PAGE.href}/${enc(id)}`;
const fileName = (name) => `${String(name).replace(/[^\w.-]/g, '_')}.conf`;

/**
 * The builders this module uses: the app's own (deps.ui), plus a few small
 * compositions of them. Nothing here builds elements without deps.ui.
 */
function kit(deps) {
  const { h, chip, card, table, note, loading, empty, extLink } = deps.ui;
  const muted = (text) => h('div', { class: 'muted small' }, text);
  const docLink = (href, text) => extLink(href, text);
  const codeText = (s) => h('code', {}, s);
  const input = (name, placeholder, attrs = {}) => h('input', { name, placeholder, autocomplete: 'off', spellcheck: 'false', ...attrs });

  const copyButton = (getText, label = 'Copy') => h('button', {
    type: 'button',
    class: 'btn sm',
    onclick: () => {
      const text = getText();
      const p = deps.copy ? deps.copy(text) : navigator.clipboard?.writeText(text);
      Promise.resolve(p).then(() => deps.toast('Copied'), () => deps.toast('Could not copy', true));
    },
  }, label);

  const saveButton = (name, getText) => h('button', {
    type: 'button',
    class: 'btn sm',
    onclick: () => {
      if (deps.save) { Promise.resolve(deps.save(name, getText())).catch((e) => deps.toast(e.message, true)); return; }
      const url = URL.createObjectURL(new Blob([getText()], { type: 'text/plain' }));
      const a = h('a', { download: name });
      // Set on the element, not through h(): h() lets only http(s) and panel links
      // through, and this one is the blob: URL made just above, never outside data.
      a.href = url;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  }, 'Save as file');

  /**
   * A delete button. With deps.confirmDanger (the app's confirm dialog) it opens
   * that dialog, asking to type `name` when one is given. The dialog shows
   * `question` as text; it is a constant string all the same, so the message
   * carries no Telnyx data (the object's name goes in `name`).
   * Without it, the button asks for a second click instead.
   */
  const confirmButton = (label, question, onConfirm, { title, name } = {}) => {
    if (deps.confirmDanger) {
      return h('button', {
        type: 'button',
        class: 'btn sm danger',
        onclick: () => Promise.resolve(deps.confirmDanger({ title: title || label, message: question, name: name || undefined, action: label, onConfirm }))
          .catch((e) => deps.toast(e.message, true)),
      }, label);
    }
    const wrap = h('span', { class: 'row' });
    const ask = h('button', { type: 'button', class: 'btn sm danger' }, label);
    ask.addEventListener('click', () => {
      const yes = h('button', { type: 'button', class: 'btn sm danger solid' }, label);
      const no = h('button', { type: 'button', class: 'btn sm' }, 'Cancel');
      no.addEventListener('click', () => wrap.replaceChildren(ask));
      yes.addEventListener('click', async () => {
        yes.disabled = true; no.disabled = true;
        try { await onConfirm(); } catch (e) { deps.toast(e.message, true); wrap.replaceChildren(ask); }
      });
      wrap.replaceChildren(h('span', { class: 'small' }, question), yes, no);
    });
    wrap.append(ask);
    return wrap;
  };

  /** An inline form; `onSubmit(values, form)` may throw to show the error and keep the form. */
  const inlineForm = (fields, submitLabel, onSubmit) => {
    const err = h('span', { class: 'err small lvl-error' });
    const submit = h('button', { type: 'submit', class: 'btn primary sm' }, submitLabel);
    const form = h('form', { class: 'row', novalidate: true }, fields, submit, err);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      submit.disabled = true;
      try { await onSubmit(Object.fromEntries(new FormData(form)), form); } catch (ex) { err.textContent = ex.message; } finally { submit.disabled = false; }
    });
    return form;
  };

  const regionSelect = async (service) => {
    const sel = h('select', { name: 'region_code', required: true }, h('option', { value: '' }, 'Region…'));
    const r = await deps.api('GET', `/api/networks/regions?service=${enc(service)}`).catch((e) => ({ error: e.message, regions: [] }));
    for (const x of r.regions || []) sel.append(h('option', { value: x.code }, `${x.code}${x.name ? ` · ${x.name}` : ''}`));
    if (r.error) sel.title = r.error;
    return sel;
  };

  return { h, chip, card, table, note, loading, empty, muted, docLink, codeText, input, copyButton, saveButton, confirmButton, inlineForm, regionSelect };
}

const dateText = (v) => (v ? new Date(v).toLocaleString() : '—');

// ---------- function detail tab ----------

export async function renderFunctionAccess(el, { id, ...deps }) {
  const { h, chip, card, table, note, loading, muted, docLink, codeText } = kit(deps);
  el.replaceChildren(loading());
  let d;
  try { d = await deps.api('GET', `/api/functions/${enc(id)}/access`); } catch (e) { if (deps.alive()) el.replaceChildren(note(e.message, 'bad')); return; }
  if (!deps.alive()) return;
  const fn = d.function;
  const ifaceById = new Map(d.interfaces.map((x) => [x.id, x]));
  const ifaceLabel = (iid) => {
    const x = ifaceById.get(iid);
    if (!x) return codeText(iid);
    return h('a', { href: networkHref(x.network_id) }, `${x.name || x.id}${x.network_name ? ` (${x.network_name})` : ''}`);
  };

  const pub = card('Public access', [
    fn.invoke_url ? h('div', {}, 'Public URL: ', h('a', { href: /^https?:/.test(fn.invoke_url) ? fn.invoke_url : `https://${fn.invoke_url}`, target: '_blank', rel: 'noopener' }, fn.invoke_url)) : muted('No public URL yet.'),
    d.private === true ? note('Public access is off (private = true): the public URL answers 404 and the function is reached only through Private Ingress.', 'warn')
      : d.private === false ? h('p', {}, 'Public access is on.')
        : h('p', { class: 'muted small' }, 'The API record does not say whether public access is off. ', codeText('private = true'), ' in func.toml turns the public URL off at the next ship; it then answers 404. Check on the Regions tab shows what the public URL answers.'),
  ]);

  const pa = d.privateAccess;
  const ingress = card('Private Ingress', pa
    ? h('dl', { class: 'kv' },
      h('dt', {}, 'Status'), h('dd', {}, chip(pa.status)),
      h('dt', {}, 'Private name'), h('dd', {}, pa.hostnames?.length ? pa.hostnames.map((n, i) => h('div', {}, codeText(n), i === 0 ? null : h('span', { class: 'muted small' }, ' also accepted'))) : '—'),
      h('dt', {}, 'Ingress address'), h('dd', {}, pa.address ? codeText(pa.address) : '—'),
      h('dt', {}, 'WireGuard Interface'), h('dd', {}, pa.network_interface_id ? ifaceLabel(pa.network_interface_id) : '—'),
      h('dt', {}, 'Ingress peer'), h('dd', {}, pa.wireguard_peer_id ? codeText(pa.wireguard_peer_id) : '—'))
    : [h('p', { class: 'muted' }, 'Not set up: hosts on your Networks cannot request this function by a private name.'),
      muted(['A network binding with ', codeText('ingress = true'), ' puts the function behind the Network\'s ingress (HTTP on port 80). ', docLink(DOCS.ingress, 'Private Ingress docs')])]);

  const bindings = card('Network bindings', d.networkBindings.length
    ? table(['Env', 'Type', 'Settings', 'Status'], d.networkBindings.map((b) => ({ cells: [
      { v: b.env_name || '—', cls: 'mono' }, b.binding_type,
      { v: b.fields.length ? b.fields.map(([k, v]) => h('div', {}, `${k}: `, ifaceById.has(v) ? ifaceLabel(v) : codeText(v))) : '—', cls: 'small' },
      chip(b.status)] })))
    : [h('p', { class: 'muted' }, 'None: the function cannot reach hosts on a private Network.'),
      muted(['A ', codeText('[network.<NAME>]'), ' binding joins the function to a WireGuard Interface as a peer; ', codeText('env.<NAME>.fetch()'), ' then reaches hosts on that Network. ', docLink(DOCS.binding, 'Network binding docs')])]);

  el.replaceChildren(h('div', { class: 'grid two' }, h('div', { class: 'stack' }, pub, ingress, bindings), h('div', { class: 'stack' }, builder(fn, d, deps))));
}

/** The func.toml helper: pick the options, copy the lines, ship. */
function builder(fn, d, deps) {
  const { h, card, note, input, docLink, codeText, copyButton } = kit(deps);
  const out = h('pre', { class: 'code' });
  const warn = h('div', { class: 'stack' });
  const priv = h('input', { type: 'checkbox', name: 'private' });
  const peer = h('input', { type: 'checkbox', name: 'peer', checked: true });
  const ingress = h('input', { type: 'checkbox', name: 'ingress' });
  const name = input('binding', 'PRIVATE_NET', { value: 'PRIVATE_NET', class: 'mono' });
  const iface = h('select', { name: 'interface' }, h('option', { value: '' }, d.interfaces.length ? 'WireGuard Interface…' : 'No WireGuard Interfaces yet'),
    d.interfaces.map((x) => h('option', { value: x.id }, `${x.name || x.id} · ${x.network_name || x.network_id || '?'} · ${x.region_code || '?'} · ${x.status || '?'}`)));
  const bindingId = (d.networkBindings.flatMap((b) => b.fields).find(([, v]) => d.interfaces.some((x) => x.id === v)) || [])[1];
  if (d.privateAccess?.network_interface_id || bindingId) iface.value = d.privateAccess?.network_interface_id || bindingId;
  if (d.privateAccess) ingress.checked = true;
  if (d.private === true) priv.checked = true;
  const draw = () => {
    const r = tomlSnippet({ funcId: fn.id, funcName: fn.name, isPrivate: priv.checked, bindingName: name.value.trim(), interfaceId: iface.value, peer: peer.checked, ingress: ingress.checked });
    out.textContent = r.text;
    warn.replaceChildren(...r.warnings.map((w) => note(w, 'warn')));
  };
  for (const x of [priv, peer, ingress, iface]) x.addEventListener('change', draw);
  name.addEventListener('input', draw);
  draw();
  const check = (box, label, hint) => h('label', { class: 'check' }, box, ` ${label}`, hint ? h('div', { class: 'muted small' }, hint) : null);
  return card('Set up in func.toml', [
    h('p', { class: 'muted small' }, 'These settings live in func.toml and take effect when you ship; the Telnyx API has no call that changes them on a deployed function. Pick what you need and copy the lines into the function\'s func.toml.'),
    h('div', { class: 'stack' },
      check(priv, 'Private: turn the public URL off', 'private = true; the public URL answers 404.'),
      h('label', { class: 'field' }, 'WireGuard Interface', iface, h('span', { class: 'hint' }, 'The binding takes the interface id, not the Network id. ', h('a', { href: NETWORKS_PAGE.href }, 'Manage Networks'))),
      h('label', { class: 'field' }, 'Binding name', name, h('span', { class: 'hint' }, 'Becomes env.<NAME> in the function.')),
      check(peer, 'Reach hosts on the Network (peer)', 'The function joins the interface as a peer and calls hosts with env.<NAME>.fetch().'),
      check(ingress, 'Receive requests from the Network (ingress)', 'Hosts on the Network request the function by its private name. Billed per Network ingress.')),
    warn,
    out,
    h('div', { class: 'row' }, copyButton(() => out.textContent), h('span', { class: 'muted small' }, 'Then run '), codeText('telnyx-edge ship'), docLink(DOCS.settings, 'Function settings')),
  ]);
}

// ---------- Networks list ----------

export async function renderNetworks(el, deps) {
  const { h, card, table, note, loading, empty, muted, docLink, input, inlineForm } = kit(deps);
  el.replaceChildren(loading());
  let r;
  try { r = await deps.api('GET', '/api/networks'); } catch (e) { if (deps.alive()) el.replaceChildren(note(e.message, 'bad')); return; }
  if (!deps.alive()) return;
  const create = inlineForm([input('name', 'New Network name', { required: true, maxlength: 100 })], 'Create Network', async (v) => {
    const out = await deps.api('POST', '/api/networks', { name: v.name });
    deps.toast('Network created');
    location.hash = networkHref(out.item.id);
  });
  const rows = r.items.map((n) => ({
    href: networkHref(n.id),
    cells: [h('a', { href: networkHref(n.id) }, h('b', {}, n.name || n.id)), { v: n.id, cls: 'mono small' },
      n.interfaces === null ? '—' : String(n.interfaces), { v: dateText(n.created_at), cls: 'small' }],
  }));
  el.replaceChildren(
    card('Networks', [
      h('p', { class: 'muted small' }, 'A Network is your private address space at Telnyx. Functions join it through a WireGuard Interface: to call hosts on it (network binding) or to be called from it (Private Ingress). ', docLink(DOCS.network, 'Network docs')),
      r.items.length ? table(['Name', 'ID', 'WireGuard Interfaces', 'Created'], rows) : empty('No Networks yet.'),
    ]),
    card('New Network', [create, muted('Creating a Network is free; WireGuard Interfaces, DNS servers and the ingress are billed monthly.')]),
  );
}

// ---------- one Network ----------

export async function renderNetworkDetail(el, { id, ...deps }) {
  const { h, chip, card, table, note, loading, empty, muted, codeText, input, copyButton, saveButton, confirmButton, inlineForm, regionSelect } = kit(deps);
  el.replaceChildren(loading());
  let d;
  try { d = await deps.api('GET', `/api/networks/${enc(id)}`); } catch (e) { if (deps.alive()) el.replaceChildren(note(e.message, 'bad')); return; }
  if (!deps.alive()) return;
  const base = `/api/networks/${enc(id)}`;
  const net = d.item;
  deps.onLoad?.(net);

  // A new peer's private key is shown once. While it is on screen, a refresh
  // (which would wipe it) waits for Done, and nothing else may replace it.
  let keyShown = false;
  const done = (msg) => {
    if (keyShown) { deps.toast(`${msg}. The page updates when you click Done.`); return; }
    deps.toast(msg);
    deps.refresh();
  };
  const keepKey = () => { if (keyShown) throw new Error('Save the peer configuration shown on this page first, then click Done.'); };
  const finish = () => { keyShown = false; deps.refresh(); };

  const rename = inlineForm([input('name', 'Name', { value: net.name || '', required: true, maxlength: 100 })], 'Rename', async (v) => {
    await deps.api('PATCH', base, { name: v.name });
    done('Network renamed');
  });
  const head = card(net.name || net.id, [
    h('dl', { class: 'kv' }, h('dt', {}, 'ID'), h('dd', {}, codeText(net.id)), h('dt', {}, 'Created'), h('dd', {}, dateText(net.created_at))),
    rename,
    h('div', { class: 'row' }, confirmButton('Delete Network', 'Delete this Network? Remove its interfaces first.', async () => {
      await deps.api('DELETE', base);
      deps.toast('Network deleted');
      location.hash = NETWORKS_PAGE.href;
    }, { title: 'Delete Network', name: net.name || net.id })),
  ]);

  const peersBlock = (x) => {
    const ibase = `${base}/interfaces/${enc(x.id)}`;
    const result = h('div', { class: 'stack' });
    const add = inlineForm([input('name', 'Peer name, e.g. laptop', { required: true, maxlength: 100 }), input('public_key', 'Public key (optional)', { class: 'mono', maxlength: 44 })], 'Add peer', async (v, form) => {
      keepKey();
      const out = await deps.api('POST', `${ibase}/peers`, { name: v.name, public_key: v.public_key || undefined });
      form.reset();
      // Shown once: the private key is not kept anywhere and cannot be fetched again.
      keyShown = !!out.privateKeyIncluded;
      const pre = h('pre', { class: 'code' }, out.config || '');
      result.replaceChildren(note(out.privateKeyIncluded
        ? 'Save this configuration now. It holds the peer\'s private key, which Telnyx returns only once.'
        : 'Configuration template. Fill in PrivateKey with the private key that matches the public key you gave.', 'warn'), pre,
      h('div', { class: 'row' }, copyButton(() => pre.textContent), saveButton(fileName(v.name), () => pre.textContent), h('button', { type: 'button', class: 'btn sm', onclick: finish }, 'Done')));
    });
    const rows = (x.peers || []).map((p) => ({ cells: [
      p.name || '—', { v: p.id, cls: 'mono small' },
      { v: p.last_seen ? new Date(p.last_seen).toLocaleString() : 'never', cls: 'small' },
      { cls: 'acts', v: [
        h('button', { type: 'button', class: 'btn sm', onclick: async () => {
          try {
            keepKey();
            const c = await deps.api('GET', `${ibase}/peers/${enc(p.id)}/config`);
            const pre = h('pre', { class: 'code' }, c.config || '');
            keepKey();
            result.replaceChildren(muted('Configuration template: PrivateKey is not included, because Telnyx does not keep it.'), pre, h('div', { class: 'row' }, copyButton(() => pre.textContent)));
          } catch (e) { deps.toast(e.message, true); }
        } }, 'Config'),
        confirmButton('Remove', 'Remove this peer?', async () => { await deps.api('DELETE', `${ibase}/peers/${enc(p.id)}`); done('Peer removed'); }, { title: 'Remove WireGuard peer' })] }] }));
    return h('div', { class: 'stack' },
      h('h4', {}, 'Peers'),
      x.peersError ? note(x.peersError, 'bad') : rows.length ? table(['Name', 'ID', 'Last seen', ''], rows) : muted('No peers yet.'),
      add, result);
  };

  const ifaceCards = d.interfaces.map((x) => card(`WireGuard Interface · ${x.name || x.id}`, [
    h('dl', { class: 'kv' },
      h('dt', {}, 'ID'), h('dd', {}, codeText(x.id)),
      h('dt', {}, 'Region'), h('dd', {}, x.region_code || x.region?.code || '—'),
      h('dt', {}, 'Status'), h('dd', {}, chip(x.status)),
      h('dt', {}, 'Endpoint'), h('dd', {}, x.endpoint ? codeText(x.endpoint) : '—'),
      h('dt', {}, 'Public key'), h('dd', {}, x.public_key ? codeText(x.public_key) : '—')),
    h('div', {}, h('div', { class: 'muted small' }, 'Bind a function to this interface in func.toml:'),
      h('pre', { class: 'code' }, `[network.PRIVATE_NET]\nid = "${x.id}"`)),
    peersBlock(x),
  ], confirmButton('Delete', 'Delete this interface and its peers? Functions bound to it lose their network binding until they are shipped with another interface.', async () => { await deps.api('DELETE', `${base}/interfaces/${enc(x.id)}`); done('Interface deletion requested'); }, { title: 'Delete WireGuard Interface', name: x.name || x.id })));

  const newIface = inlineForm([await regionSelect('cloud_vpn'), input('name', 'Name (optional)', { maxlength: 100 })], 'Create interface', async (v) => {
    await deps.api('POST', `${base}/interfaces`, { region_code: v.region_code, name: v.name || undefined });
    done('Interface created; it takes a few minutes to provision');
  });

  const dnsRows = d.dns.map((x) => ({ cells: [
    x.name || '—', x.region_code || '—', x.address ? codeText(x.address) : '—', chip(x.status),
    { cls: 'acts', v: confirmButton('Delete', 'Delete this DNS server?', async () => { await deps.api('DELETE', `${base}/dns/${enc(x.id)}`); done('DNS server deletion requested'); }, { title: 'Delete DNS server' }) }] }));
  const newDns = inlineForm([await regionSelect('dns_server'), input('name', 'Name', { required: true, maxlength: 100 })], 'Create DNS server', async (v) => {
    await deps.api('POST', `${base}/dns`, { region_code: v.region_code, name: v.name });
    done('DNS server created; it takes a few minutes to provision');
  });
  if (!deps.alive()) return;

  el.replaceChildren(h('div', { class: 'stack' },
    head,
    d.interfacesError ? note(d.interfacesError, 'bad') : null,
    ...(ifaceCards.length ? ifaceCards : [card('WireGuard Interfaces', empty('No WireGuard Interfaces on this Network.'))]),
    card('New WireGuard Interface', [newIface, muted('Functions and devices join the Network through an interface. Provisioning takes minutes, and each interface is billed monthly.')]),
    card('DNS servers', [
      d.dnsError ? note(d.dnsError, 'bad') : dnsRows.length ? table(['Name', 'Region', 'Address', 'Status', ''], dnsRows) : muted('None. Hosts need a DNS server to resolve the private names of functions (*.private.telnyxcompute.com).'),
      newDns,
      muted('Create it in a region where the Network has a WireGuard Interface. Each DNS server is billed monthly.'),
    ]),
  ));
  return net;
}
