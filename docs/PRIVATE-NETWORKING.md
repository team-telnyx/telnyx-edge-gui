# Private functions and private networking

This page records what Telnyx Edge Compute offers to (1) make a function private and (2) let a function reach private resources over a VPN, how each works, and what the app does with it. It was checked against the Telnyx docs, the public OpenAPI specification and read-only requests to the live API in December 2026.

## Summary

| Option | What Telnyx calls it | Exists | Set through the REST API | What the app does |
| --- | --- | --- | --- | --- |
| Make a function private | **Private Ingress**: `private = true` in `func.toml` | Yes | No. Applied by `telnyx-edge ship` | Shows whether it is on and the ingress status, and writes the `func.toml` lines |
| Reach private resources over a VPN | **Network binding**: `[network.<NAME>]` in `func.toml`, joined to a **WireGuard Interface** on a **Network** | Yes | The binding: no, applied by `telnyx-edge ship`. Networks, WireGuard Interfaces, peers and DNS servers: yes | Shows the function's network bindings, writes the `func.toml` lines, and manages Networks, WireGuard Interfaces, peers and DNS servers |

Neither setting can be switched on a deployed function from the app, because the Telnyx API has no call for it. The function list endpoint is read-only in the public specification, and the function record has no writable `private` or network field. Changes go into `func.toml` and take effect with the next `telnyx-edge ship`. The app does not show a switch that would do nothing.

## 1. Private functions: Private Ingress

Sources: [Private Ingress](https://developers.telnyx.com/docs/edge-compute/private-ingress), [Function Settings](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/settings), [Private Names](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/private-names), [Ingress](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/ingress), [Status](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/status).

- `private = true` in the `[edge_compute]` block of `func.toml` turns the public URL off. The public URL then answers `404`. The default is `false`.
- On its own, `private = true` makes the function unreachable. To reach it from your own networks, add a network binding with `ingress = true`. Hosts on the Network then request the function by its **private name**, `{func-name}-{func-id-prefix}.private.telnyxcompute.com`. The **ingress** is one address per Network that accepts HTTP on port 80 and picks the function by the `Host` header.
- Hosts resolve private names through the Network's **DNS resolver** (`POST /v2/dns_servers`). A Tailscale Subnet Router can give a whole tailnet access.
- `telnyx-edge ship` applies the setting. `peer = false` without `ingress = true` is rejected.
- Status: `GET /v2/compute/funcs/{id}` returns a `private_access` object for a function with `ingress = true`. It holds `network_interface_id`, `wireguard_peer_id`, `address`, `hostnames` (the private name first) and `status` (`provisioning`, `active` or `error`). A function without ingress has no `private_access`.
- Billing: $50 a month per ingress. There is one ingress per Network, shared by all its functions.

The documented function record has no field that says whether `private` is on. The app shows it only when the record carries a boolean `private` field. Otherwise it says the API does not report it, and points to **Check** on the function's Regions tab, where a private function's public URL answers `404`.

Other ways to restrict access exist but are not a "private" switch. A function can check a token or signature in its own code (see the `jwt-auth` example of the CLI), and API key bindings give a function a Telnyx key without exposing one. Neither is a platform setting the app could turn on.

## 2. Private networking: network bindings, Networks and WireGuard

Sources: [Network binding](https://developers.telnyx.com/docs/edge-compute/runtime/bindings/network), [Network](https://developers.telnyx.com/docs/network/overview), [WireGuard Interface](https://developers.telnyx.com/docs/network/wireguard-interfaces), [Coverage](https://developers.telnyx.com/docs/network/coverage), [DNS](https://developers.telnyx.com/docs/network/dns), and the public OpenAPI specification at `https://raw.githubusercontent.com/team-telnyx/openapi/master/openapi/spec3.json`.

- A **Network** is your isolated private address space at Telnyx (a VRF) with its own routes and DNS resolver.
- A **WireGuard Interface** is an interface on a Network in one region. Hosts join it as **WireGuard peers**. An Edge function joins it through a network binding:

  ```toml
  [network.PRIVATE_NET]
  id = "<wireguard-interface-uuid>"   # the interface id, not the Network id
  ```

  On deploy, the function becomes a peer named `func-<function-id>`, and `env.PRIVATE_NET.fetch()` sends HTTP requests through the interface to hosts on the Network. `peer = true` is the default. The typed `env.<NAME>.fetch()` handle is TypeScript only.
- The binding is set in `func.toml` and applied by `telnyx-edge ship`. Bindings appear in the `bindings` array of the function record.
- Tunnels, routes, Tailscale Subnet Routers and Virtual Cross Connects extend a Network to other sites and clouds. The app does not manage them. Use `telnyx-edge network` or the Telnyx portal.

### Endpoints the app uses

All of them are in the public OpenAPI specification. The `name` of a WireGuard peer is not in the specification, but the live API accepts and returns it, and the `telnyx-edge network peer` commands use it.

| Use | Operation |
| --- | --- |
| Function status, `private_access`, bindings | `GET /v2/compute/funcs/{id}` |
| Regions offering `cloud_vpn` / `dns_server` | `GET /v2/network_coverage` (filtered in the app) |
| Networks | `GET`, `POST /v2/networks`; `GET`, `PATCH`, `DELETE /v2/networks/{id}` |
| WireGuard Interfaces | `GET /v2/wireguard_interfaces?filter[network_id]=…`, `POST /v2/wireguard_interfaces` (`network_id`, `region_code`, `name`), `GET`, `DELETE /v2/wireguard_interfaces/{id}` |
| WireGuard peers | `GET /v2/wireguard_peers?filter[wireguard_interface_id]=…`, `POST /v2/wireguard_peers` (`wireguard_interface_id`, `name`, optional `public_key`), `GET`, `DELETE /v2/wireguard_peers/{id}`, `GET /v2/wireguard_peers/{id}/config` |
| DNS servers | `GET /v2/dns_servers?filter[network_id]=…`, `POST /v2/dns_servers` (`name`, `network_id`, `region_code`), `GET`, `DELETE /v2/dns_servers/{id}` |

When Telnyx generates a peer's key pair, the response carries the private key once. The app puts it into the peer's `wg-quick` configuration and shows that once, with **Copy** and **Save as file**. It never stores or logs the key, and peer lists never include it. A peer created with your own public key gets a template where you fill in `PrivateKey`.

Before deleting an interface, peer or DNS server, or reading a peer's configuration, the app checks that the object belongs to the Network or interface named in the request.

## Not available

- **Switching a deployed function to private, or public, from the app.** Telnyx has no API call for it. It is a `func.toml` setting applied by `telnyx-edge ship`, and the app writes those lines for you.
- **Adding or removing a network binding from the app.** Same reason: bindings come from `func.toml` at ship time. `/v2/compute/bindings` holds only Telnyx API key bindings.
- **Reading `private` reliably.** The documented function record has no such field. The app shows `private_access` (the ingress) and, when the record carries one, a boolean `private`.
- **IP allow-lists, auth policies or other ingress rules on the public URL.** Telnyx does not offer these for Edge functions. Restrict access in the function's code, or make it private.
