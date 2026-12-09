// Access & networking: a function's Private Ingress and network bindings, as the
// function record reports them, and the func.toml lines that set them.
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
//     copy?(text) -> Promise                        clipboard (defaults to navigator.clipboard)
//   }
//
// Exports:
//   ACCESS_TAB                                  ['access', 'Access & networking'] for the function tab list
//   tomlSnippet(options) -> {text, warnings}    func.toml lines for private access / a network binding
//   renderFunctionAccess(el, {id, ...deps})     the function detail tab

export const ACCESS_TAB = ['access', 'Access & networking'];

const DOCS = {
  ingress: 'https://developers.telnyx.com/docs/edge-compute/private-ingress',
  settings: 'https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/settings',
  binding: 'https://developers.telnyx.com/docs/edge-compute/runtime/bindings/network',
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
  if (wantsNetwork && !interfaceId) warnings.push('Enter a WireGuard Interface id to add the network binding.');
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

/**
 * The builders this module uses: the app's own (deps.ui), plus a few small
 * compositions of them. Nothing here builds elements without deps.ui.
 */
function kit(deps) {
  const { h, chip, card, table, note, loading, extLink } = deps.ui;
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

  return { h, chip, card, table, note, loading, muted, docLink, codeText, input, copyButton };
}

// ---------- function detail tab ----------

export async function renderFunctionAccess(el, { id, ...deps }) {
  const { h, chip, card, table, note, loading, muted, docLink, codeText } = kit(deps);
  el.replaceChildren(loading());
  let d;
  try { d = await deps.api('GET', `/api/functions/${enc(id)}/access`); } catch (e) { if (deps.alive()) el.replaceChildren(note(e.message, 'bad')); return; }
  if (!deps.alive()) return;
  const fn = d.function;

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
      h('dt', {}, 'WireGuard Interface'), h('dd', {}, pa.network_interface_id ? codeText(pa.network_interface_id) : '—'),
      h('dt', {}, 'Ingress peer'), h('dd', {}, pa.wireguard_peer_id ? codeText(pa.wireguard_peer_id) : '—'))
    : [h('p', { class: 'muted' }, 'Not set up: hosts on your Networks cannot request this function by a private name.'),
      muted(['A network binding with ', codeText('ingress = true'), ' puts the function behind the Network\'s ingress (HTTP on port 80). ', docLink(DOCS.ingress, 'Private Ingress docs')])]);

  const bindings = card('Network bindings', d.networkBindings.length
    ? table(['Env', 'Type', 'Settings', 'Status'], d.networkBindings.map((b) => ({ cells: [
      { v: b.env_name || '—', cls: 'mono' }, b.binding_type,
      { v: b.fields.length ? b.fields.map(([k, v]) => h('div', {}, `${k}: `, codeText(v))) : '—', cls: 'small' },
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
  const iface = input('interface', 'WireGuard Interface id', { class: 'mono', maxlength: 64 });
  const bindingId = (d.networkBindings.flatMap((b) => b.fields).find(([k]) => /interface_id|^id$/.test(k)) || [])[1];
  iface.value = d.privateAccess?.network_interface_id || bindingId || '';
  if (d.privateAccess) ingress.checked = true;
  if (d.private === true) priv.checked = true;
  const draw = () => {
    const r = tomlSnippet({ funcId: fn.id, funcName: fn.name, isPrivate: priv.checked, bindingName: name.value.trim(), interfaceId: iface.value.trim(), peer: peer.checked, ingress: ingress.checked });
    out.textContent = r.text;
    warn.replaceChildren(...r.warnings.map((w) => note(w, 'warn')));
  };
  for (const x of [priv, peer, ingress]) x.addEventListener('change', draw);
  for (const x of [name, iface]) x.addEventListener('input', draw);
  draw();
  const check = (box, label, hint) => h('label', { class: 'check' }, box, ` ${label}`, hint ? h('div', { class: 'muted small' }, hint) : null);
  return card('Set up in func.toml', [
    h('p', { class: 'muted small' }, 'These settings live in func.toml and take effect when you ship; the Telnyx API has no call that changes them on a deployed function. Pick what you need and copy the lines into the function\'s func.toml.'),
    h('div', { class: 'stack' },
      check(priv, 'Private: turn the public URL off', 'private = true; the public URL answers 404.'),
      h('label', { class: 'field' }, 'WireGuard Interface', iface, h('span', { class: 'hint' }, 'The id of the WireGuard Interface to join, not the Network id. ', docLink(DOCS.binding, 'Network binding docs'))),
      h('label', { class: 'field' }, 'Binding name', name, h('span', { class: 'hint' }, 'Becomes env.<NAME> in the function.')),
      check(peer, 'Reach hosts on the Network (peer)', 'The function joins the interface as a peer and calls hosts with env.<NAME>.fetch().'),
      check(ingress, 'Receive requests from the Network (ingress)', 'Hosts on the Network request the function by its private name. Billed per Network ingress.')),
    warn,
    out,
    h('div', { class: 'row' }, copyButton(() => out.textContent), h('span', { class: 'muted small' }, 'Then run '), codeText('telnyx-edge ship'), docLink(DOCS.settings, 'Function settings')),
  ]);
}
