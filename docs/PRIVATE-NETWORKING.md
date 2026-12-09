# Private functions and network bindings

This page records what Telnyx Edge Compute offers to (1) make a function private and (2) let a function reach private hosts, how each works, and what the app does with it. It was checked against the Telnyx Edge Compute docs and read-only requests to the live API in December 2026.

## Summary

| Option | What Telnyx calls it | Exists | Set through the REST API | What the app does |
| --- | --- | --- | --- | --- |
| Make a function private | **Private Ingress**: `private = true` in `func.toml` | Yes | No. Applied by `telnyx-edge ship` | Shows whether it is on and the ingress status, and writes the `func.toml` lines |
| Reach private hosts | **Network binding**: `[network.<NAME>]` in `func.toml`, with the id of a WireGuard Interface | Yes | No. Applied by `telnyx-edge ship` | Shows the function's network bindings and writes the `func.toml` lines |

Neither setting can be switched on a deployed function from the app, because the Telnyx API has no call for it. The function record has no writable `private` or network field. Changes go into `func.toml` and take effect with the next `telnyx-edge ship`. The app does not show a switch that would do nothing.

Everything the app shows comes from the function record (`GET /v2/compute/funcs/{id}`). It calls no other API for this.

## 1. Private functions: Private Ingress

Sources: [Private Ingress](https://developers.telnyx.com/docs/edge-compute/private-ingress), [Function Settings](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/settings), [Private Names](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/private-names), [Ingress](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/ingress), [Status](https://developers.telnyx.com/docs/edge-compute/private-ingress/how-it-works/status).

- `private = true` in the `[edge_compute]` block of `func.toml` turns the public URL off. The public URL then answers `404`. The default is `false`.
- On its own, `private = true` makes the function unreachable. To reach it privately, add a network binding with `ingress = true`. Hosts then request the function by its **private name**, `{func-name}-{func-id-prefix}.private.telnyxcompute.com`. The **ingress** accepts HTTP on port 80 and picks the function by the `Host` header.
- `telnyx-edge ship` applies the setting. `peer = false` without `ingress = true` is rejected.
- Status: `GET /v2/compute/funcs/{id}` returns a `private_access` object for a function with `ingress = true`. It holds `network_interface_id`, `wireguard_peer_id`, `address`, `hostnames` (the private name first) and `status` (`provisioning`, `active` or `error`). A function without ingress has no `private_access`.

The documented function record has no field that says whether `private` is on. The app shows it only when the record carries a boolean `private` field. Otherwise it says the API does not report it, and points to **Check** on the function's Regions tab, where a private function's public URL answers `404`.

Other ways to restrict access exist but are not a "private" switch. A function can check a token or signature in its own code (see the `jwt-auth` example of the CLI), and API key bindings give a function a Telnyx key without exposing one. Neither is a platform setting the app could turn on.

## 2. Reaching private hosts: network bindings

Source: [Network binding](https://developers.telnyx.com/docs/edge-compute/runtime/bindings/network).

```toml
[network.PRIVATE_NET]
id = "<wireguard-interface-uuid>"   # the interface id, not the Network id
```

- On deploy, the function becomes a peer of that WireGuard Interface, and `env.PRIVATE_NET.fetch()` sends HTTP requests through it to private hosts. `peer = true` is the default. The typed `env.<NAME>.fetch()` handle is TypeScript only.
- The binding is set in `func.toml` and applied by `telnyx-edge ship`. Bindings appear in the `bindings` array of the function record, which the app shows.
- The app does not list or manage WireGuard Interfaces: you paste the interface id into the `func.toml` helper, and the helper fills it in when the function already has a binding.

## Not available

- **Switching a deployed function to private, or public, from the app.** Telnyx has no API call for it. It is a `func.toml` setting applied by `telnyx-edge ship`, and the app writes those lines for you.
- **Adding or removing a network binding from the app.** Same reason: bindings come from `func.toml` at ship time. `/v2/compute/bindings` holds only Telnyx API key bindings.
- **Reading `private` reliably.** The documented function record has no such field. The app shows `private_access` (the ingress) and, when the record carries one, a boolean `private`.
- **IP allow-lists, auth policies or other ingress rules on the public URL.** Telnyx does not offer these for Edge functions. Restrict access in the function's code, or make it private.
