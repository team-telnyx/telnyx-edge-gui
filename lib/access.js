// Private access and network bindings of Edge functions.
//
// What Telnyx offers (see docs/PRIVATE-NETWORKING.md for sources):
// - Private Ingress: `private = true` in the [edge_compute] block of func.toml turns
//   the public URL off; a [network.<NAME>] binding with `ingress = true` lets hosts
//   on a Network reach the function by its private name.
// - Network binding: a [network.<NAME>] binding (peer = true, the default) joins the
//   function to a WireGuard Interface so it can call hosts on the Network.
// Both settings live in func.toml and are applied by `telnyx-edge ship`; the REST
// API has no call that changes them on an existing function. The API reports them
// (`private_access` and the function's bindings), which this module reads from the
// function record. It calls no other API.

import { checkId, get as getObject } from './edge.js';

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
 * off, its Private Ingress status and its network bindings, all from the function record.
 */
export async function functionAccess(profile, id) {
  checkId(id);
  const fn = await getObject(profile, 'functions', id);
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
  };
}
