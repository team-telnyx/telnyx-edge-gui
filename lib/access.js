// Private access and private networking for Edge functions.
//
// What Telnyx offers (see docs/PRIVATE-NETWORKING.md for sources):
// - Private Ingress: `private = true` in the [edge_compute] block of func.toml turns
//   the public URL off; a [network.<NAME>] binding with `ingress = true` lets hosts
//   on a Network reach the function by its private name.
// - Network binding: a [network.<NAME>] binding (peer = true, the default) joins the
//   function to a WireGuard Interface so it can call hosts on the Network.
// Both settings live in func.toml and are applied by `telnyx-edge ship`; the REST
// API has no call that changes them on an existing function. The API reports them
// (`private_access` and the function's bindings), and the Networks, WireGuard
// Interfaces, WireGuard peers, DNS servers and coverage they rely on are regular
// REST resources, which this module manages.

import { call, listAll } from './telnyx.js';
import { checkId, get as getObject } from './edge.js';
import { httpError as bad, body as jsonBody, str } from './validate.js';

const enc = encodeURIComponent;

export const NET_PATHS = {
  networks: '/v2/networks',
  interfaces: '/v2/wireguard_interfaces',
  peers: '/v2/wireguard_peers',
  dns: '/v2/dns_servers',
  coverage: '/v2/network_coverage',
};

/** Region services this panel lists: WireGuard Interfaces and DNS servers. */
export const SERVICES = ['cloud_vpn', 'dns_server'];

// ---------- validation ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function checkUuid(id, what = 'id') {
  if (typeof id !== 'string' || !UUID.test(id)) throw bad(400, `Invalid ${what}`);
  return id.toLowerCase();
}

export function checkName(v, what = 'name') {
  if (typeof v === 'string' && !v.trim()) throw bad(400, `${what} is required`);
  return str(v, what, { trim: true, min: 1, max: 100, pattern: /^[^\u0000-\u001f\u007f]*$/ });
}

export function checkRegion(v) {
  if (typeof v !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(v)) throw bad(400, 'Invalid region code');
  return v;
}

/** A WireGuard public key: 32 bytes in base64. */
export function checkPublicKey(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(v.trim())) throw bad(400, 'The public key must be a WireGuard public key (44 base64 characters)');
  return v.trim();
}

const body = (input) => jsonBody(input ?? {});
const one = (data) => data?.data ?? data ?? {};
const list = (apiKey, path, filter = {}) => listAll(apiKey, path, { pageSize: 250, maxPages: 8, query: filter });

// ---------- function access ----------

const BINDING_META = new Set(['record_type', 'binding_id', 'binding_type', 'env_name', 'status', 'created_at', 'updated_at']);
const PRIVATE_ACCESS_FIELDS = ['network_interface_id', 'wireguard_peer_id', 'address', 'hostnames', 'status'];

/** A network binding's own fields, whatever the API names them, as plain strings. */
function bindingTargets(b) {
  return Object.entries(b)
    .filter(([k, v]) => !BINDING_META.has(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && v !== '')
    .map(([k, v]) => [k, String(v)]);
}

/**
 * How a function is reached: its public URL, whether the API reports public access
 * off, its Private Ingress status and its network bindings, plus the account's
 * WireGuard Interfaces for the func.toml helper.
 */
export async function functionAccess(profile, id) {
  checkId(id);
  const fn = await getObject(profile, 'functions', id);
  const [ifaces, nets] = await Promise.allSettled([list(profile.apiKey, NET_PATHS.interfaces), list(profile.apiKey, NET_PATHS.networks)]);
  const netNames = new Map((nets.value || []).map((n) => [n.id, n.name]));
  const interfaces = (ifaces.value || []).map((x) => ({
    id: x.id, name: x.name || null, network_id: x.network_id || null, network_name: netNames.get(x.network_id) || null,
    region_code: x.region_code || x.region?.code || null, status: x.status || null,
  }));
  const pa = fn.private_access && typeof fn.private_access === 'object' ? fn.private_access : null;
  const privateAccess = pa ? Object.fromEntries(PRIVATE_ACCESS_FIELDS.filter((k) => pa[k] !== undefined).map((k) => [k, k === 'hostnames' ? [].concat(pa[k]).map(String) : String(pa[k])])) : null;
  const networkBindings = (fn.bindings || [])
    .filter((b) => /network/i.test(String(b.binding_type || '')))
    .map((b) => ({ env_name: b.env_name || null, binding_type: b.binding_type, status: b.status || null, fields: bindingTargets(b) }));
  return {
    function: { id: fn._id, name: fn._name, invoke_url: fn.invoke_url || null, status: fn.status || null },
    // Only when the record itself says so; the documented API does not list this field.
    private: typeof fn.private === 'boolean' ? fn.private : null,
    privateAccess,
    privateName: privateAccess?.hostnames?.[0] || null,
    networkBindings,
    interfaces,
    interfacesError: ifaces.status === 'rejected' ? ifaces.reason.message : null,
  };
}

// ---------- coverage ----------

const coverageCache = new Map();
const COVERAGE_TTL = 10 * 60_000;

/** Regions that offer a network service, from GET /v2/network_coverage. */
export async function regions(profile, service = 'cloud_vpn') {
  if (!SERVICES.includes(service)) throw bad(400, `service must be one of: ${SERVICES.join(', ')}`);
  const hit = coverageCache.get(profile.id);
  let rows = hit && Date.now() - hit.at < COVERAGE_TTL ? hit.rows : null;
  if (!rows) {
    rows = (await list(profile.apiKey, NET_PATHS.coverage)).map((c) => ({
      code: c.location?.code || null, name: c.location?.name || null, region: c.location?.region || null,
      services: Array.isArray(c.available_services) ? c.available_services.map(String) : [],
    })).filter((r) => r.code);
    coverageCache.set(profile.id, { at: Date.now(), rows });
  }
  return { service, regions: rows.filter((r) => r.services.includes(service)) };
}

// ---------- networks ----------

export async function listNetworks(profile) {
  const [nets, ifaces] = await Promise.all([list(profile.apiKey, NET_PATHS.networks), list(profile.apiKey, NET_PATHS.interfaces).catch(() => null)]);
  const count = new Map();
  for (const x of ifaces || []) count.set(x.network_id, (count.get(x.network_id) || 0) + 1);
  return { items: nets.map((n) => ({ ...n, interfaces: ifaces ? count.get(n.id) || 0 : null })) };
}

export async function createNetwork(profile, input) {
  const name = checkName(body(input).name);
  return { item: one((await call(profile.apiKey, 'POST', NET_PATHS.networks, { body: { name } })).data) };
}

export async function renameNetwork(profile, id, input) {
  const name = checkName(body(input).name);
  return { item: one((await call(profile.apiKey, 'PATCH', `${NET_PATHS.networks}/${enc(checkUuid(id))}`, { body: { name } })).data) };
}

export async function deleteNetwork(profile, id) {
  await call(profile.apiKey, 'DELETE', `${NET_PATHS.networks}/${enc(checkUuid(id))}`);
  return { ok: true };
}

/** A Network with its WireGuard Interfaces, their peers, and its DNS servers. */
export async function networkDetail(profile, rawId) {
  const id = checkUuid(rawId);
  const item = one((await call(profile.apiKey, 'GET', `${NET_PATHS.networks}/${enc(id)}`)).data);
  const [ifaces, dns] = await Promise.allSettled([
    list(profile.apiKey, NET_PATHS.interfaces, { 'filter[network_id]': id }),
    list(profile.apiKey, NET_PATHS.dns, { 'filter[network_id]': id }),
  ]);
  const interfaces = await Promise.all((ifaces.value || []).map(async (x) => {
    const peers = await list(profile.apiKey, NET_PATHS.peers, { 'filter[wireguard_interface_id]': x.id }).then((p) => ({ p }), (e) => ({ e: e.message }));
    return { ...x, peers: (peers.p || []).map(stripKey), peersError: peers.e || null };
  }));
  return {
    item,
    interfaces,
    interfacesError: ifaces.status === 'rejected' ? ifaces.reason.message : null,
    dns: dns.value || [],
    dnsError: dns.status === 'rejected' ? dns.reason.message : null,
  };
}

// ---------- WireGuard Interfaces ----------

/** Read a child object and check that it belongs to `parentId` (both ids already checked by checkUuid). */
async function childOf(profile, path, id, field, parentId, what) {
  const x = one((await call(profile.apiKey, 'GET', `${path}/${enc(id)}`)).data);
  if (String(x[field] ?? '').toLowerCase() !== parentId) throw bad(404, `${what} not found on this ${field === 'network_id' ? 'Network' : 'interface'}`);
  return x;
}

export async function createInterface(profile, networkId, input) {
  const b = body(input);
  const req = { network_id: checkUuid(networkId, 'network id'), region_code: checkRegion(b.region_code) };
  if (b.name !== undefined && b.name !== '') req.name = checkName(b.name);
  return { item: one((await call(profile.apiKey, 'POST', NET_PATHS.interfaces, { body: req })).data) };
}

export async function deleteInterface(profile, rawNetworkId, rawId) {
  const networkId = checkUuid(rawNetworkId, 'network id');
  const id = checkUuid(rawId);
  await childOf(profile, NET_PATHS.interfaces, id, 'network_id', networkId, 'WireGuard Interface');
  await call(profile.apiKey, 'DELETE', `${NET_PATHS.interfaces}/${enc(id)}`);
  return { ok: true };
}

// ---------- WireGuard peers ----------

const stripKey = ({ private_key: _k, ...rest }) => rest;

/** Put the private key into the [Interface] section of a wg-quick config template. */
export function fillConfig(template, privateKey) {
  const text = String(template ?? '');
  if (!privateKey) return text;
  if (/^\s*PrivateKey\s*=.*$/m.test(text)) return text.replace(/^(\s*PrivateKey\s*=).*$/m, `$1 ${privateKey}`);
  if (/^\s*\[Interface\]\s*$/m.test(text)) return text.replace(/^(\s*\[Interface\]\s*)$/m, `$1\nPrivateKey = ${privateKey}`);
  return `[Interface]\nPrivateKey = ${privateKey}\n${text}`;
}

export async function listPeers(profile, rawNetworkId, rawInterfaceId) {
  const networkId = checkUuid(rawNetworkId, 'network id');
  const interfaceId = checkUuid(rawInterfaceId, 'interface id');
  await childOf(profile, NET_PATHS.interfaces, interfaceId, 'network_id', networkId, 'WireGuard Interface');
  return { items: (await list(profile.apiKey, NET_PATHS.peers, { 'filter[wireguard_interface_id]': interfaceId })).map(stripKey) };
}

/**
 * Add a peer. Without a public key Telnyx makes the key pair and returns the
 * private key once: it goes back inside the wg-quick config only, is never kept,
 * and cannot be fetched again.
 */
export async function createPeer(profile, rawNetworkId, rawInterfaceId, input) {
  const b = body(input);
  const networkId = checkUuid(rawNetworkId, 'network id');
  const interfaceId = checkUuid(rawInterfaceId, 'interface id');
  await childOf(profile, NET_PATHS.interfaces, interfaceId, 'network_id', networkId, 'WireGuard Interface');
  const req = { wireguard_interface_id: interfaceId, name: checkName(b.name) };
  if (b.public_key !== undefined && b.public_key !== '') req.public_key = checkPublicKey(b.public_key);
  const peer = one((await call(profile.apiKey, 'POST', NET_PATHS.peers, { body: req })).data);
  const template = peer.id ? await call(profile.apiKey, 'GET', `${NET_PATHS.peers}/${enc(peer.id)}/config`).then((r) => (typeof r.data === 'string' ? r.data : ''), () => '') : '';
  return { item: stripKey(peer), config: fillConfig(template, peer.private_key), privateKeyIncluded: !!peer.private_key };
}

export async function peerConfig(profile, rawNetworkId, rawInterfaceId, rawId) {
  const networkId = checkUuid(rawNetworkId, 'network id');
  const interfaceId = checkUuid(rawInterfaceId, 'interface id');
  await childOf(profile, NET_PATHS.interfaces, interfaceId, 'network_id', networkId, 'WireGuard Interface');
  const id = checkUuid(rawId, 'peer id');
  await childOf(profile, NET_PATHS.peers, id, 'wireguard_interface_id', interfaceId, 'WireGuard peer');
  const { data } = await call(profile.apiKey, 'GET', `${NET_PATHS.peers}/${enc(id)}/config`);
  return { config: typeof data === 'string' ? data : '' };
}

export async function deletePeer(profile, rawNetworkId, rawInterfaceId, rawId) {
  const networkId = checkUuid(rawNetworkId, 'network id');
  const interfaceId = checkUuid(rawInterfaceId, 'interface id');
  await childOf(profile, NET_PATHS.interfaces, interfaceId, 'network_id', networkId, 'WireGuard Interface');
  const id = checkUuid(rawId, 'peer id');
  await childOf(profile, NET_PATHS.peers, id, 'wireguard_interface_id', interfaceId, 'WireGuard peer');
  await call(profile.apiKey, 'DELETE', `${NET_PATHS.peers}/${enc(id)}`);
  return { ok: true };
}

// ---------- DNS servers ----------

export async function createDnsServer(profile, networkId, input) {
  const b = body(input);
  const req = { network_id: checkUuid(networkId, 'network id'), region_code: checkRegion(b.region_code), name: checkName(b.name) };
  return { item: one((await call(profile.apiKey, 'POST', NET_PATHS.dns, { body: req })).data) };
}

export async function deleteDnsServer(profile, rawNetworkId, rawId) {
  const networkId = checkUuid(rawNetworkId, 'network id');
  const id = checkUuid(rawId);
  await childOf(profile, NET_PATHS.dns, id, 'network_id', networkId, 'DNS server');
  await call(profile.apiKey, 'DELETE', `${NET_PATHS.dns}/${enc(id)}`);
  return { ok: true };
}

// ---------- routing ----------

/**
 * One entry point for the panel's /api/networks routes. `parts` are the path
 * segments after "networks", `query` a URLSearchParams and `readBody` a function
 * returning the parsed JSON body.
 *
 *   GET    /api/networks                                   list
 *   POST   /api/networks                                   create {name}
 *   GET    /api/networks/regions?service=cloud_vpn         coverage
 *   GET    /api/networks/:id                               detail
 *   PATCH  /api/networks/:id                               rename {name}
 *   DELETE /api/networks/:id
 *   POST   /api/networks/:id/interfaces                    {region_code, name?}
 *   DELETE /api/networks/:id/interfaces/:if
 *   GET    /api/networks/:id/interfaces/:if/peers
 *   POST   /api/networks/:id/interfaces/:if/peers          {name, public_key?}
 *   GET    /api/networks/:id/interfaces/:if/peers/:peer/config
 *   DELETE /api/networks/:id/interfaces/:if/peers/:peer
 *   POST   /api/networks/:id/dns                           {region_code, name}
 *   DELETE /api/networks/:id/dns/:dns
 */
export async function networkRoute(profile, method, parts, query, readBody) {
  const [id, sub, subId, leaf, leafId, tail] = parts;
  const M = method;
  if (parts.length > 6) throw bad(404, 'Not found');
  if (!id) {
    if (M === 'GET') return listNetworks(profile);
    if (M === 'POST') return createNetwork(profile, await readBody());
    throw bad(405, 'Method not allowed');
  }
  if (id === 'regions' && !sub) {
    if (M === 'GET') return regions(profile, query?.get('service') || 'cloud_vpn');
    throw bad(405, 'Method not allowed');
  }
  checkUuid(id, 'network id');
  if (!sub) {
    if (M === 'GET') return networkDetail(profile, id);
    if (M === 'PATCH') return renameNetwork(profile, id, await readBody());
    if (M === 'DELETE') return deleteNetwork(profile, id);
    throw bad(405, 'Method not allowed');
  }
  if (sub === 'interfaces') {
    if (!subId) {
      if (M === 'POST') return createInterface(profile, id, await readBody());
      throw bad(405, 'Method not allowed');
    }
    if (!leaf) {
      if (M === 'DELETE') return deleteInterface(profile, id, subId);
      throw bad(405, 'Method not allowed');
    }
    if (leaf === 'peers') {
      if (!leafId) {
        if (M === 'GET') return listPeers(profile, id, subId);
        if (M === 'POST') return createPeer(profile, id, subId, await readBody());
        throw bad(405, 'Method not allowed');
      }
      if (!tail && M === 'DELETE') return deletePeer(profile, id, subId, leafId);
      if (tail === 'config' && M === 'GET') return peerConfig(profile, id, subId, leafId);
    }
    throw bad(404, 'Not found');
  }
  if (sub === 'dns' && !leaf) {
    if (!subId && M === 'POST') return createDnsServer(profile, id, await readBody());
    if (subId && M === 'DELETE') return deleteDnsServer(profile, id, subId);
    throw bad(405, 'Method not allowed');
  }
  throw bad(404, 'Not found');
}
