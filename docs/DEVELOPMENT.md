# Telnyx Edge Control Panel: development

This page is for people working on the code. To install and use the desktop apps, see the [README](../README.md).

A web control panel for **Telnyx Edge Compute** that works with more than one account. It has no dependencies and runs on Node ≥ 22.

```bash
npm start            # http://127.0.0.1:3007
npm run dev          # same, with auto-reload
npm test             # integration tests against a mock Telnyx API
npm run mac          # build the Mac app and .dmg into dist/ (npm run mac:install copies it to /Applications)
```

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `3007` | Panel port |
| `HOST` | `127.0.0.1` | Bind address. Behind HTTPS on another host, also set `COOKIE_SECURE=1` |
| `COOKIE_SECURE` | — | `1` adds `Secure` to the session cookie |
| `ALLOWED_HOSTS` | — | Off loopback: the host names the panel answers to, comma separated. Requests for any other `Host` are refused |
| `TRUST_PROXY` | — | `1` takes the client address for sign-in throttling from the last `X-Forwarded-For` hop. Set it only behind your own reverse proxy |
| `SESSION_IDLE_HOURS` | `8` | Idle timeout (at most 24). Sessions also end after 24 h |
| `EDGE_CP_DATA_DIR` | `./data` | Encrypted vaults and the server HMAC key |
| `TELNYX_API_BASE` | `https://api.telnyx.com` | Telnyx API base URL (the tests point it at a mock). Must be `https://`, or `http://` on a loopback address, with no path |
| `TELNYX_TIMEOUT_MS` | `30000` | Timeout of each Telnyx request (SQL queries allow 120 s) |
| `EDGE_CP_POLL_MS` | `10000` | How often background jobs check a new database or namespace while it provisions |
| `EDGE_CP_EXIT_WITH_PARENT` | — | Set by the Mac and Windows apps: the server exits when the app does |

## Sign-in and profiles

- **Sign in with a Telnyx API key.** The panel checks the key live against Telnyx (`GET /v2/compute/funcs`), so only keys that can read Edge Compute get in. Wrong keys are throttled: 8 failures from one address (an IPv6 address counts as its whole /64) or with one key lock sign-in for 15 minutes.
- **Your vault.** The sign-in key unlocks a vault of **profiles**. A profile is a named, colored Telnyx API key, so one person can work across several accounts or environments. The vault is:
  - encrypted with AES-256-GCM, using a key derived by scrypt from the sign-in key (format 2: N=2^15, r=8, p=1, stored in the file, and the vault id bound as associated data). Vaults from 1.0.x (format 1) still open, and are rewritten in format 2 at the next sign-in. Once rewritten, a 1.0.x build can no longer open them;
  - written atomically (a private temp file, flushed, then renamed). The data folder and `vaults/` are `0700`, and `server.key` and each vault `0600`, also when an older build left them more open;
  - stored under an HMAC of that key, so nothing on disk shows who owns it;
  - opened only by the same sign-in key. Signing in with another key opens a different vault.
- **Managing profiles.** Switch profiles from the sidebar. On the *Profiles* page you can add a profile, rename or recolor it, replace its key (the new key is verified first), test it, duplicate it, or remove it. The sign-in profile is the vault's key, so removing it means deleting the whole vault. That action asks you to type its name first.
- **Keys stay on the server.** The browser only ever sees the last 4 characters. Every Telnyx call is made server-side with the active profile's key.
- **Session protection.** The session is an `HttpOnly; SameSite=Strict` cookie, and every sign-in starts a new session and ends the one the browser had. *Sign out* ends this session; `POST /auth/logout-all` ends every session of the vault. Sessions end after 8 idle hours or 24 hours.
- **Request checks.** API requests whose `Sec-Fetch-Site` is `cross-site` or `same-site`, or that send an `Origin` that is not the panel itself, are refused. A request with neither header (not from a browser, like the Windows app's own sign-in) passes this check. Mutations also need an `X-Panel` header, a per-session CSRF token (compared in constant time) and a JSON body. On loopback, requests for other `Host` names are refused (DNS-rebinding guard). Every route checks its method, ids, query parameters and body shape and size (`lib/validate.js`), and answers 400, 404, 405, 413 or 415 otherwise.
- **Telnyx calls.** Keys only go to `TELNYX_API_BASE`. Redirects are not followed, and a path that is not under `/v2/` or that walks up with `..` (also encoded) is refused before it is sent. Anything that looks like a key or bearer token is masked in errors and in the server log, and unexpected errors answer with a generic message.
- **Headers.** A strict CSP (`default-src 'none'`, scripts only from the panel), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `Cross-Origin-Opener-Policy` and `-Resource-Policy: same-origin`, and a `Permissions-Policy` that turns off camera, microphone and location. No CORS headers are sent.

## Mac app

`npm run mac` builds **Telnyx Edge.app** and `TelnyxEdge-<version>.dmg`. The app is a native macOS window around the panel. It is universal (Apple silicon and Intel) and bundles Node.js (`NODE_VERSION`, an LTS release, checked against the release's SHA-256 sums). The Mac that runs it needs nothing installed. Building needs only the Xcode command line tools.

- **Runs the panel privately.** The app starts the server on a random `127.0.0.1` port and stops it when you quit. If the app crashes, the server exits too. The server gets only the environment it needs (`PATH`, `HOME`, `TMPDIR`, `LANG`, the proxy variables and `NODE_EXTRA_CA_CERTS`, and its own settings), so `TELNYX_API_BASE` and the other variables above do not reach it. Its error output is passed on with keys masked.
- **Stays on the panel.** The window only loads the panel itself. Other `http`/`https` links you click open in your browser; other schemes, new windows and pop-ups are refused. Files download only from the panel and from `blob:` URLs its own page made. The page's messages to the app are accepted only from the panel's main frame, and each command and its arguments are checked.
- **Remembers sign-ins.** Tick *Remember on this Mac* when you sign in and the key is stored in the macOS Keychain. Next time, the app signs in with the key you used most recently. The sign-in screen lists every saved key, so you can pick another one. Saved keys never go to the page: the app signs in by itself and passes only the session cookie to the window.
- **Profiles stay on disk.** Vaults live in `~/Library/Application Support/Telnyx Edge Control Panel/` (*Telnyx Edge → Show Data Folder in Finder*), separate from the web version's `data/`.
- **Removing things:**
  - **Forget** (trash icon next to a saved sign-in, or *Telnyx Edge → Forget All Saved Sign-ins…*) removes the key from the Keychain. The vault and its profiles stay, and open again when you sign in with that key.
  - **Remove** on the Profiles page deletes one profile from the vault.
  - **Delete vault** (trash icon on the sign-in profile) deletes every profile in the vault, signs you out, and in the app also forgets the saved key. It is also available in the web version (`DELETE /auth/vault`).
- **Links and downloads.** External links open in your browser, and `.sql` exports open a Save dialog.
- The build is signed ad hoc, so macOS treats each rebuild as a new app. The first time a new build opens the Keychain, macOS asks for permission. Choose *Always Allow*.

## Windows app

`windows/` is the same idea for Windows: a C# (.NET 10, WinForms + WebView2) window around the panel. It has the same protections as the Mac app: only the panel loads in the window, messages are accepted only from the panel and are checked, the server gets a minimal environment, keys are masked in `app.log`, and in release builds developer tools, autofill, password saving and the browser's context menu items are off. Saved sign-ins go in **Windows Credential Manager**, one generic credential per key (`TelnyxEdge/<id>`), and the page talks to the app over WebView2 messages. The window menu (Alt+Space) has *Show data folder* and *Forget all saved sign-ins…*. Profiles live in `%LOCALAPPDATA%\Telnyx Edge Control Panel\`, and the log is in `logs\app.log` there.

Build on Windows with the .NET 10 SDK, PowerShell 7 and [Inno Setup 6](https://jrsoftware.org/isinfo.php) (for the installer):

```powershell
pwsh windows/build.ps1 -Arch x64 -SmokeTest   # or -Arch arm64
```

It publishes a self-contained single-file `TelnyxEdge.exe`, bundles `node.exe` (checked against Node's SHA-256 sums) and the server files, and writes `dist\TelnyxEdge-<version>-win-<arch>.zip` and `…-Setup.exe`. The installer is per user, needs no admin rights, and installs to `%LOCALAPPDATA%\Programs\Telnyx Edge`. `TelnyxEdge.exe --smoke-test` starts the bundled server, checks `/` and `/auth/me`, round-trips a Credential Manager entry, checks WebView2 is present, and exits 0 or 1. The results go to the log.

The C# code also compiles on macOS or Linux (`EnableWindowsTargeting`), for example in Docker:

```bash
docker run --rm -v "$PWD/windows":/src -w /src mcr.microsoft.com/dotnet/sdk:10.0 dotnet publish -c Release -r win-x64 -o out
```

## Objects

Every Edge object type has its own page: a filterable list with per-row **open / edit / duplicate / delete** actions, and a detail page with all of its fields plus the raw JSON.

| Page | Explore | Edit | Duplicate |
|---|---|---|---|
| **Functions** | Details, the region requests ran in, bindings resolved to storage names, metrics (1h/6h/24h/7d), revisions with serving flag and failure reasons, the last ship inspection, runtime and request logs, custom domains, CLI commands | Log export destination, reset a failed function, roll back to a revision | New function, with the log export copied. Code is shipped with `telnyx-edge ship` |
| **SQL databases** | Tables with row counts, paged table browser, query console (⌘/Ctrl+Enter, asks before write statements), full schema, `.sql` export | Rename, run any SQL, delete even while functions bind it | New DB with the schema only, or schema plus rows (background job) |
| **KV namespaces** | Keys with prefix search and paging; values shown with JSON formatting | Add, edit and delete keys; rename | New namespace, optionally with every key (background job) |
| **Secrets** | Metadata only. Telnyx never returns values | Replace the value | New name with a value you enter |
| **API key bindings** | Details, validate | JSON patch | New env name |
| **Custom domains** | Verification status, DNS TXT record, certificate status | Route to another function, verify, upload a TLS cert | New hostname |
| **Actors** | Details, placement and persisted instances | — (registered by shipping) | — |
| **CloudFS filesystems** (beta) | Details and mount settings; the metadata token is shown once, after create or rotate | Rename, rotate the metadata token | — |
| **Networks** | WireGuard Interfaces, peers and DNS servers of each Network | Rename; add or delete interfaces, peers and DNS servers | — |

Each function also has an **Access & networking** tab (`GET /api/functions/{id}/access`): its public URL, the Private Ingress status the API reports in `private_access`, its network bindings, and a `func.toml` helper. Private access and network bindings are set in `func.toml` and applied by `telnyx-edge ship`; the API has no call to change them on a deployed function. The Networks page uses `/v2/networks`, `/v2/wireguard_interfaces`, `/v2/wireguard_peers`, `/v2/dns_servers` and `/v2/network_coverage` through `/api/networks/…` routes (see `networkRoute` in `lib/access.js`). Details and sources: [PRIVATE-NETWORKING.md](PRIVATE-NETWORKING.md).

Deletes of functions, databases and namespaces require typing the name. **Jobs** lists background duplicates with a live log. The **API explorer** sends any request under `/v2/compute/…` or `/v2/storage/…` with the active profile's key, and can copy it as `curl`.

## Regions

Telnyx chooses where a function runs. The API has no region field on functions, SQL databases or KV namespaces, and nothing accepts one on create, so the panel has no region selector. The only place a region appears is on each request log. The Functions list, the function's **Regions** tab and the **Regions** page read the last 24 hours of request logs (up to 250 requests, cached for a minute) and show the regions found there, busiest first. A function with no requests in that window shows `—`.

Each function is also reachable per region at `<name>.<region>.telnyxcompute.com` (the region list is `REGIONS` in `lib/edge.js`). Each region in the list has its own address and a valid certificate. `eu-central-1` (Frankfurt) is left out for now: it currently points to the same address as the main URL, so a check would not show Frankfurt. Add it back once it has its own address. `POST /api/functions/{id}/region-check` requests `/` on the main URL and on every regional URL from the panel server, and reports the status and time of each. A regional URL answers 404 where the function is not deployed, so a region is reported as not deployed only when the main URL does not answer 404 itself. The check is not covered by the tests, because it calls `telnyxcompute.com` directly.

## API coverage

The read endpoints (lists, function detail, revisions, `metric_aggregates`, logs, log export, storage detail, KV keys, bindings) were checked against the live API. The write endpoints use the request shapes of the `telnyx-edge` CLI v0.5.x (for example `POST /funcs/{id}/actions/rollback`, `POST /sqldbs/{id}/actions/query`, `PUT /kvs/{id}/keys/{key}`, `POST /domains/{id}/actions/verify`), and they have been exercised only against the mock. Added in 1.1.0 and taken from the public OpenAPI specification: `GET /funcs/{id}/ship_inspection`, `DELETE /sqldbs/{id}?force=true`, CloudFS under `/v2/storage/cloudfs` (create and `actions/rotate-meta-token` send an `Idempotency-Key`), and the Networks, WireGuard and DNS server endpoints listed in [PRIVATE-NETWORKING.md](PRIVATE-NETWORKING.md#endpoints-the-app-uses). If Telnyx answers differently, the panel shows the Telnyx error as-is, and the API explorer can send the corrected request. The endpoint paths are all in `lib/edge.js`.

## Files

```
server.js          HTTP server: auth, profiles, Edge routes, static UI
lib/telnyx.js      Telnyx REST client (pagination, errors, key check)
lib/vault.js       encrypted profile vaults and sessions
lib/edge.js        Edge objects: list/get/create/update/delete, details, SQL, KV, CloudFS, duplicates, jobs, explorer
lib/access.js      function access (Private Ingress, network bindings) and Networks, WireGuard, DNS servers
lib/validate.js    input checks, API path checks and key masking shared by the server and the libraries
public/            UI (vanilla JS, no build)
test/              node:test suite + mock Telnyx API (node:sqlite for SQL)
macos/             Mac app: main.swift (window, Keychain, server process) and build.sh
windows/           Windows app: C# WebView2 shell, Credential Manager, build.ps1, installer.iss
docs/              development notes, approving unsigned apps, screenshot
data/              vaults + server.key (git-ignored)
```

## Releasing

1. Bump `version` in `package.json` on a branch. It is the version of both apps; the Windows build passes it to `dotnet publish`. Keep the fallback `<Version>` in `windows/TelnyxEdge.csproj` and the `assemblyIdentity` version in `windows/app.manifest` in step, and add an entry to [CHANGELOG.md](../CHANGELOG.md).
2. Merge it into `main` through a pull request (`main` is protected), then tag the merge and push the tag: `git tag v1.1.0 && git push origin v1.1.0`.
3. The **Build and release** GitHub Action publishes a GitHub release with the Mac `.dmg`, the Windows installers and zips (x64 and arm64), and `SHA256SUMS.txt`. The tag must match `package.json`.

On every pull request and push to `main`, the action runs the tests on macOS and Windows and builds all the apps. It checks their architectures and runs the x64 Windows smoke test. The builds are attached to the run as artifacts, so you can try a pull request's build before merging and tagging it.

Neither app is signed with a paid certificate. Users approve each version once; see [APPROVING-UNSIGNED-APPS.md](APPROVING-UNSIGNED-APPS.md). To remove that step:

- **Mac:** sign with a Developer ID certificate, use the hardened runtime with the `allow-jit` and `allow-unsigned-executable-memory` entitlements (Node's JavaScript engine needs them), and notarize with `xcrun notarytool`.
- **Windows:** sign `TelnyxEdge.exe` and the installer with a code-signing certificate or Azure Trusted Signing (`signtool sign /fd SHA256 /tr <timestamp-url> /td SHA256`). Inno Setup can sign through its `SignTool` setting. `node.exe` is already signed by the Node.js project.
