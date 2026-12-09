# Security

## Reporting a problem

Please do not open a public issue for a security problem. Report it privately by email to **security@telnyx.com**.

Include the version of the app, your operating system, and the steps to reproduce the problem. Never include a real Telnyx API key in a report.

## What the app does with your keys

- API keys are sent only to `api.telnyx.com`, from a server that runs on your own computer.
- Profiles are stored in a vault on your computer, encrypted with AES-256-GCM. The key is derived with scrypt from the API key you sign in with.
- Saved sign-ins are kept by the operating system: the Keychain on a Mac, Credential Manager on Windows.
- The window only ever shows the last four characters of a key.

The details are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#sign-in-and-profiles).

## Security review for 1.1.0

What was checked, and what was done about it.

**Fixed**

- **Page building.** Every page is now built with DOM APIs. No name, status, log line or value from Telnyx or from you is ever parsed as HTML, and the CSP enforces it.
- **Sessions.** Every sign-in now starts a new session and ends the browser's previous one. *Sign out everywhere* (`POST /auth/logout-all`) ends every session of the vault. The CSRF token is compared in constant time.
- **Cross-site requests.** API requests are refused when `Sec-Fetch-Site` is `cross-site` or `same-site`, or when an `Origin` header is sent and is not the panel itself. A request without these headers, which browsers always send, passes this check (the Windows app's own sign-in relies on that). This also covers reads that return data, such as raw JSON, SQL exports and KV values. Bodies must be JSON, which a cross-site form cannot send.
- **Input checks.** Every route checks its method, ids, query parameters, and body shape and size. Unknown sub-paths and parameters are refused instead of ignored. Malformed URL encoding and malformed cookies no longer cause a server error.
- **Path traversal to other Telnyx endpoints.** An id of `..`, or an explorer path with an encoded `%2e%2e`, could reach Telnyx endpoints outside Edge Compute with the profile's key. Such paths are now refused before anything is sent.
- **Redirects.** The Telnyx client no longer follows redirects, so a key can only go to the configured API host. `TELNYX_API_BASE` must be `https://` (or `http://` on loopback).
- **Key leaks.** Anything that looks like a key or bearer token is masked in error messages and in the server log, and errors the panel did not expect answer with a generic message.
- **Vault storage.** Writes are atomic, with a private temp file per write. The data folder and its files are set to owner-only, also when an older build left them more open. `server.key` cannot be overwritten by a second server starting at the same time. The key derivation is stronger (scrypt N=2^15), and the vault id is bound to the ciphertext. 1.0.x vaults still open and are upgraded at the next sign-in.
- **Sign-in throttling.** Failed sign-ins are now also counted per key. An IPv6 address counts as its whole /64, and IPv4-mapped addresses count as IPv4. `TRUST_PROXY=1` reads the client address from a reverse proxy.
- **Headers.** The CSP is stricter (`default-src 'none'`, `object-src 'none'`, `style-src 'self'` without inline styles, and Trusted Types, so no string can be written into the page as HTML). The panel also sends `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` and `Permissions-Policy`, and `Strict-Transport-Security` when `COOKIE_SECURE=1`. Dot files under `public/` are not served.
- **Host checks off loopback.** `ALLOWED_HOSTS` limits the host names the panel answers to.
- **Mac and Windows apps.** The window only loads the panel. Other links open in the browser only if they are `http`/`https` and the user clicked them, and new windows are refused. Downloads are allowed only from the panel and from `blob:` URLs its own page made. Bridge messages are accepted only from the panel's main frame, and each command and its arguments are checked. The server gets a minimal environment, and keys are masked in logs. New Keychain items ask to stay on this Mac and not sync (see the accepted risks for what that means for an ad hoc signed app). The app's own sign-in request skips any system proxy and does not follow redirects. On Windows, developer tools (in release builds), autofill, password saving and permission requests are off.
- **Builds and releases.** Every GitHub Action is pinned to a full commit SHA. The workflow is read-only by default, and only the release job, which runs on tags alone, can write. Checkouts do not keep the token. Release checksums are verified after they are written. The Node.js downloads are matched exactly against nodejs.org's SHA-256 list, over HTTPS only.

**Accepted risks**

- The vault key, and the decrypted profiles, stay in the server's memory while a session is open. The server needs them to call Telnyx.
- A vault upgraded to format 2 cannot be opened by a 1.0.x build.
- The Node.js checksum list is trusted because it comes over HTTPS from nodejs.org. Its GPG signature is not checked.
- On a Mac, an app signed ad hoc keeps saved sign-ins in the file-based login keychain, which ignores the this-device-only and no-sync attributes. Access is guarded by the per-app permission macOS asks for. Items saved by older builds keep their old attributes.
- Between the desktop app picking a free port and the server binding it, another local program could take that port. The app then stops with an error, and never loads another program's page.
- Region checks call `*.telnyxcompute.com` directly, taking the host from the function's Telnyx URL. No other host can be checked.
