// Page help: the "?" tooltip next to each page title (scope + Telnyx docs link)
// and the collapsible help column on the right. Keys come from helpKey() in app.js.
// Text is plain, never HTML: `code` and **bold** are the only markup, and
// helpText() in app.js escapes everything before applying them.

const DOCS = 'https://developers.telnyx.com/docs/edge-compute';

/**
 * The sidebar: related pages grouped the way they are used. Each item is
 * [hash route, label, icon]. Every route has a TOPICS and a HELP entry.
 */
export const NAV = [
  { group: null, items: [['', 'Overview', 'home']] },
  { group: 'Compute', items: [['functions', 'Functions', 'fn'], ['actors', 'Actors', 'actor'], ['regions', 'Regions', 'map']] },
  { group: 'Configuration', items: [['secrets', 'Secrets', 'lock'], ['bindings', 'API key bindings', 'link'], ['domains', 'Custom domains', 'globe'], ['networks', 'Networks', 'net']] },
  { group: 'Storage', items: [['sqldbs', 'SQL databases', 'db'], ['kvs', 'KV namespaces', 'kv'], ['cloudfs', 'CloudFS filesystems', 'folder']] },
  { group: 'Tools', items: [['explorer', 'API explorer', 'terminal'], ['jobs', 'Background jobs', 'jobs']] },
  { group: 'Account', items: [['profiles', 'Profiles', 'users']] },
];

/**
 * Tabs of each detail page, as [sub-route, label]. '' is the first tab. Each tab
 * has HELP under `<kind>/detail` (first tab) or `<kind>/detail/<sub-route>`.
 * Function tabs added at run time (see FUNCTION_TABS in app.js) go before Raw JSON.
 */
export const TABS = {
  functions: [['', 'Overview'], ['metrics', 'Metrics'], ['revisions', 'Revisions'], ['logs', 'Logs'], ['regions', 'Regions'], ['settings', 'Log export'], ['access', 'Access & networking'], ['raw', 'Raw JSON']],
  actors: [['', 'Overview'], ['raw', 'Raw JSON']],
  secrets: [['', 'Overview'], ['raw', 'Raw JSON']],
  bindings: [['', 'Overview'], ['raw', 'Raw JSON']],
  domains: [['', 'Overview'], ['raw', 'Raw JSON']],
  sqldbs: [['', 'Tables'], ['query', 'Query'], ['schema', 'Schema'], ['info', 'Info']],
  kvs: [['', 'Keys'], ['info', 'Info']],
  cloudfs: [['', 'Overview'], ['raw', 'Raw JSON']],
};

export const TOPICS = {
  overview: { scope: 'A summary of everything on Telnyx Edge for the active profile: counts, failures and recent changes.', doc: ['Edge Compute overview', `${DOCS}/overview`] },
  functions: { scope: 'Serverless functions: containerized HTTP handlers deployed to the Telnyx edge network.', doc: ['Edge Compute functions', `${DOCS}/overview`] },
  actors: { scope: 'Stateful actors: long-lived objects with their own persisted state, addressed by type and key.', doc: ['Stateful actors', `${DOCS}/stateful-actors`] },
  regions: { scope: 'Where each function served requests in the last 24 hours, and a check of its regional URLs. Telnyx chooses the region; it cannot be set.', doc: ['Edge Compute overview', `${DOCS}/overview`] },
  secrets: { scope: 'Encrypted values injected into functions as environment variables. Values are write-only.', doc: ['Configuration', `${DOCS}/configuration`] },
  bindings: { scope: 'Telnyx API key bindings: give a function credentials to call the Telnyx API without hard-coding a key.', doc: ['Telnyx API from functions', `${DOCS}/telnyx-api`] },
  domains: { scope: 'Custom domains: serve a function from your own hostname, with DNS verification and TLS.', doc: ['Custom domains', `${DOCS}/custom-domains`] },
  sqldbs: { scope: 'SQLite-compatible SQL databases that functions use through a binding.', doc: ['SQL databases', `${DOCS}/sqldb`] },
  kvs: { scope: 'Key-value namespaces: fast, globally readable storage that functions use through a binding.', doc: ['KV storage', `${DOCS}/kv`] },
  cloudfs: { scope: 'CloudFS filesystems (beta): shared POSIX filesystems you mount with JuiceFS. Data lives in an S3 bucket, metadata in a PostgreSQL database.', doc: ['Edge Compute overview', `${DOCS}/overview`] },
  networks: { scope: 'Private networking: Networks, WireGuard Interfaces, peers and DNS servers that functions join to reach private hosts or to be reached privately.', doc: ['Private Ingress', `${DOCS}/private-ingress`] },
  explorer: { scope: 'Send raw requests to the Edge REST API with the active profile’s key.', doc: ['Telnyx API reference', 'https://developers.telnyx.com/api-reference'] },
  jobs: { scope: 'Background work started from this panel in this session, such as copying a database.', doc: null },
  profiles: { scope: 'Named Telnyx API keys stored in your encrypted vault. Switch between accounts from the sidebar.', doc: ['API keys and authentication', 'https://developers.telnyx.com/docs/development/api-fundamentals/authentication'] },
};

const STATUS = ['Status', 'The state Telnyx reports. Green means working (for example `deploy_ok`, `provision_ok`, `active`), amber means in progress, red means it failed and needs attention.'];
const DETAILS = ['Details', 'Every field Telnyx returns for this object. Fields ending in `_id` can be clicked to copy; dates show the exact time on hover.'];
const RAW = ['Raw JSON', 'The unmodified API response. Useful for scripting or for reporting a problem to Telnyx support.'];
const ACTIONS = ['Edit · Duplicate · Delete', 'Change, copy or remove this object. Deleting asks you to type its name, because it cannot be undone.'];
const rawTab = (contents) => ({ sections: [['Raw JSON', [['Contents', contents], ['Use', 'Scripting, or reporting a problem to Telnyx support.']]]] });
const LIST = [
  ['Filter', 'The box at the top filters the rows on this page as you type. Press `/` to jump to it.'],
  ['Status buttons', 'When rows have different statuses, a button per status filters the table to just that status.'],
  ['Row actions', 'Open, edit, duplicate or delete a row with the icons on its right. Click anywhere else on the row to open it.'],
  ['Refresh', 'Reloads from Telnyx. Lists are cached for a few seconds to stay fast.'],
];

export const HELP = {
  overview: {
    sections: [
      ['On this page', [
        ['Tiles', 'One per kind of object, under the same headings as the sidebar (Compute, Configuration, Storage), with how many exist and their most common statuses. Click a tile to open its list.'],
        ['Needs attention', 'Objects whose status is failing (a failed deploy, a domain that did not verify…). Click a row to see the error.'],
        ['Recently changed', 'The objects updated most recently, across every kind.'],
        ['Profile', 'Everything shown belongs to the account of the active profile (top of the sidebar). Switching profile switches account.'],
      ]],
    ],
  },

  functions: {
    sections: [
      ['Columns', [
        ['Name', 'The function name, also used by the CLI: `telnyx-edge logs <name>`.'],
        STATUS,
        ['Invoke URL', 'The public HTTPS address of the function. Opens in your browser.'],
        ['Region', 'Where the function served requests in the last 24 hours, read from its request logs. Telnyx chooses the region; it cannot be set. The **Regions** page has the detail.'],
        ['Bindings', 'How many storage or API bindings (KV, SQL, Telnyx API) the function has.'],
        ['Updated', 'Last time the function record changed, usually the last ship.'],
      ]],
      ['Tips', [['New function', 'Creates an empty function record. Ship code to it from its folder with `telnyx-edge ship`.'], ...LIST]],
    ],
  },
  'functions/detail': {
    sections: [
      ['Header', [
        STATUS,
        ['Open', 'Opens the invoke URL in your browser.'],
        ['Reset', 'Only shown when a deploy failed. Puts the function back in the created state so it can be shipped again.'],
        ACTIONS,
      ]],
      ['Overview tab', [
        DETAILS,
        ['Last ship', 'Only shown when the last ship failed or is still building: the stage it stopped at and why. The Revisions tab has the full card.'],
        ['Region', 'A one-line summary of the regions that served the last 24 hours of requests. The link opens the Regions tab.'],
        ['Bindings', 'Resources injected into the function’s environment. **Env** is the variable name the code reads, **Type** is what it points at (`kv`, `sqldb`, `telnyx-sdk`), **Target** links to the bound object. Declare them in `func.toml` and ship.'],
        ['Last 24 hours', 'Request count, success rate, errors, latency percentiles, CPU and memory. **More** opens the Metrics tab.'],
        ['Custom domains', 'Your own hostnames routed to this function, with their verification status.'],
        ['CLI', 'Handy `telnyx-edge` commands for this function.'],
      ]],
      ['Other tabs', [
        ['Metrics', 'The same aggregates over 1 hour to 7 days.'],
        ['Revisions', 'Every ship, newest first, and the **Last ship** card. **serving** marks the live one. **Roll back to this** serves an older revision that built successfully.'],
        ['Logs', '**Runtime** is what your code printed; **Requests** is one row per HTTP request with status, duration, size and region.'],
        ['Regions', 'Where the function served requests, and its address in each region with a **Check**.'],
        ['Log export', 'Pushes this function’s logs to your own HTTPS endpoint, with optional headers such as an `Authorization` token.'],
        ['Access & networking', 'Whether the public URL is on, the function’s Private Ingress and network bindings, and the `func.toml` lines that set them up.'],
        RAW,
      ]],
    ],
  },
  'functions/detail/metrics': { sections: [['Metrics', [
    ['Range', 'The time window the aggregates cover.'],
    ['Requests', 'Total HTTP requests handled.'],
    ['Success rate', 'Share of requests that did not return a 5xx error.'],
    ['4xx · 5xx errors', 'Client errors (bad requests, not found…) and server errors (your code failed or timed out).'],
    ['Latency p50 · p95 · p99', 'Half, 95% and 99% of requests finished faster than this. p99 shows the slowest outliers.'],
    ['CPU · Memory', 'Average and peak resources used by the function’s instances.'],
  ]]] },
  'functions/detail/revisions': { sections: [
    ['Last ship', [
      ['Stage', 'Where Telnyx’s inspection of the last ship stopped: `build`, `pre_build`, `platform`, `deploy` or `security_review`. `none` means it succeeded, `pending` that it is still building.'],
      ['Reason · Log', 'Why it failed, with a snippet of the log.'],
      ['When', 'The time of the inspection.'],
    ]],
    ['Revisions', [
      ['Revision', 'The ID of one shipped build. Click to copy.'],
      ['Shipped', 'When it was uploaded.'],
      ['Build · Deploy', 'Whether the image built, and whether it went live. A failure shows the stage and reason underneath.'],
      ['Commit', 'The git commit it was shipped from, if any.'],
      ['Roll back to this', 'Serve this revision again instead of the current one. Only offered for revisions that built.'],
    ]],
  ] },
  'functions/detail/logs': { sections: [['Logs', [
    ['Runtime / Requests', '**Runtime**: lines your code wrote, with a level (info, warn, error). **Requests**: one row per HTTP call, with status, duration and request size.'],
    ['Range · Limit', 'How far back to look and how many lines to fetch, up to 250. Newest first.'],
    ['Region', 'The edge location that handled the request.'],
    ['Follow live', 'For a live tail, use the CLI: `telnyx-edge logs <name> --follow`.'],
  ]]] },
  'functions/detail/regions': { sections: [['Regions', [
    ['Region', 'Regions that served the last 24 hours of requests, with each one’s share. Empty when there was no traffic.'],
    ['Regional URLs', 'The function’s address in each region, `<name>.<region>.telnyxcompute.com`, which reaches it in that region only.'],
    ['Check', 'Requests `/` on each regional URL and shows **responds**, **not deployed** (the region answered 404) or an error, with the time taken.'],
    ['Choosing a region', 'Telnyx chooses where a function runs; the region cannot be set.'],
  ]]] },
  'functions/detail/settings': { sections: [['Log export', [
    ['Endpoint', 'An HTTPS URL that receives the logs as they are produced.'],
    ['Headers', 'Sent with every push, one `KEY=VALUE` per line. Use it for authentication. Telnyx never returns saved headers, so enter them again every time you save. Duplicating the function cannot copy them.'],
    ['Runtime · Request logs', 'Which of the two log streams to export.'],
    ['Stop exporting', 'Removes the destination. Logs stay readable in the Logs tab.'],
  ]]] },
  'functions/detail/access': {
    sections: [['Access & networking', [
      ['Public access', 'Whether the public URL answers. `private = true` in func.toml turns it off at the next ship; it then answers 404. Telnyx does not report this setting on every function.'],
      ['Private Ingress', 'With a network binding that has `ingress = true`, hosts on the Network request the function by its private name over HTTP on port 80. Shows the status, private name and ingress address.'],
      ['Network bindings', 'Bindings that join the function to a WireGuard Interface, so `env.<NAME>.fetch()` reaches hosts on the Network.'],
      ['Set up in func.toml', 'These settings cannot be changed through the Telnyx API. Pick the options, copy the lines into func.toml and run `telnyx-edge ship`.'],
    ]]],
  },
  'functions/detail/raw': rawTab('The function record, its revisions, its log export destination, its latest metrics and the last ship inspection, as returned by the API.'),

  actors: {
    sections: [
      ['Columns', [
        ['Actor type', 'A StatefulActor class declared by a function. Each type can have many instances, one per key.'],
        STATUS,
        ['Owner function', 'The function whose code implements this actor type.'],
        ['Created', 'When the type was first registered.'],
      ]],
      ['Tips', [['Creating actors', 'Actor types cannot be created here: they are registered when a function that declares them is shipped.'], ...LIST]],
    ],
  },
  'actors/detail': {
    sections: [['On this page', [
      DETAILS,
      ['Placement', 'Where the actor type runs, when Telnyx returns it: the policy (`everywhere` or `single_site`) and the result in each cluster.'],
      ['Instances', 'Actor instances that have persisted state, one per key. Instances with no saved state are not listed.'],
      ['Delete', 'Removes the actor type. Its persisted instances may be removed too.'],
    ]]],
  },
  'actors/detail/raw': rawTab('The actor type record, as returned by the API.'),

  regions: {
    sections: [
      ['Functions', [
        ['Regions', 'One row per function, with the regions that served its requests in the last 24 hours and each one’s share. Empty when there was no traffic.'],
        ['Check', 'Requests `/` on each of the function’s regional URLs, `<name>.<region>.telnyxcompute.com`, and shows **responds**, **not deployed** (the region answered 404) or an error, with the time taken.'],
      ]],
      ['Telnyx regions', [
        ['Regions · Cities', 'Every region Telnyx Edge runs in, and the city it is in.'],
        ['Choosing a region', 'Telnyx chooses where a function runs; the region cannot be set.'],
      ]],
    ],
  },

  secrets: {
    sections: [
      ['Columns', [
        ['Name', 'The environment variable name your function reads, e.g. `env.MY_SECRET`.'],
        ['Value', 'Always hidden: Telnyx never returns a secret value once it is stored.'],
        ['Created · Updated', 'When the secret was added and last replaced.'],
      ]],
      ['Tips', [['Changes', 'Functions pick up a new or changed secret on their next deploy.'], ...LIST]],
    ],
  },
  'secrets/detail': {
    sections: [['On this page', [
      DETAILS,
      ['About secret values', 'Values are write-only. **Edit** replaces the value; there is no way to read the old one.'],
      ['Duplicate', 'Creates a secret with a new name. You must type the value again.'],
      ['Delete', 'Functions that read it stop getting it on their next deploy.'],
    ]]],
  },
  'secrets/detail/raw': rawTab('The secret record, as returned by the API. The value is never included.'),

  bindings: {
    sections: [
      ['Columns', [
        ['Env name', 'The environment variable the function reads the credentials from, e.g. `TELNYX`.'],
        ['Type', 'The kind of binding, usually `telnyx-sdk` for Telnyx API access.'],
        STATUS,
        ['ID', 'The binding ID. Click to copy.'],
      ]],
      ['Tips', [['New binding', 'Takes the JSON body sent to `POST /v2/compute/bindings`.'], ...LIST]],
    ],
  },
  'bindings/detail': {
    sections: [['On this page', [
      DETAILS,
      ['Validate', 'Asks Telnyx whether the binding still resolves to a working API key. The answer is shown in the Validation card.'],
      ['Edit', 'Sends the changed fields as `PATCH /v2/compute/bindings/{id}`.'],
      ['Delete', 'Functions using it lose their Telnyx API credentials.'],
    ]]],
  },
  'bindings/detail/raw': rawTab('The binding record, as returned by the API.'),

  domains: {
    sections: [
      ['Columns', [
        ['Hostname', 'Your domain, e.g. `api.example.com`.'],
        ['Verification', 'Whether Telnyx has seen the DNS TXT record proving you own the domain.'],
        ['Certificate', 'The TLS certificate status for HTTPS on this hostname.'],
        ['Function', 'The function that receives the traffic.'],
      ]],
      ['Tips', LIST],
    ],
  },
  'domains/detail': {
    sections: [['On this page', [
      DETAILS,
      ['DNS setup', 'At your DNS provider, add a TXT record named `_telnyx-verification.<domain>` with the value shown, then use **Verify**. DNS changes can take a while to propagate.'],
      ['Verify', 'Asks Telnyx to check the TXT record now.'],
      ['Upload certificate', 'Use your own TLS certificate chain and private key (PEM). The domain must be verified first. The key goes straight to Telnyx; the panel does not keep it.'],
      ['Function', 'The function this hostname routes to. **Edit** points it at another one.'],
    ]]],
  },
  'domains/detail/raw': rawTab('The custom domain record, as returned by the API.'),

  sqldbs: {
    sections: [
      ['Columns', [
        ['Name', 'The database name, used in `func.toml` bindings.'],
        STATUS,
        ['Created · Updated', 'When it was provisioned and last changed.'],
        ['ID', 'The database ID. Click to copy.'],
      ]],
      ['Tips', [['Provisioning', 'A new database can take several minutes before it is `provision_ok`.'], ['Duplicate', 'Copies the schema and optionally the rows, as a background job.'], ...LIST]],
    ],
  },
  'sqldbs/detail': {
    sections: [['On this page', [
      ['Export .sql', 'Downloads a SQL dump (schema and rows) you can keep as a backup or load elsewhere.'],
      ['Tables', 'Every table with its row count. **Browse** shows its rows, 50 at a time.'],
      ['Query', 'Run SQL against the live database. Statements that change data ask for confirmation first.'],
      ['Schema', 'The `CREATE` statements for every table, index, view and trigger.'],
      ['Info', 'All fields and the raw JSON of the database record.'],
      ACTIONS,
      ['Delete even if functions use it', 'An option in the delete dialog. Telnyx deletes the database even while functions are bound to it, and those functions lose it.'],
    ]]],
  },
  'sqldbs/detail/table': { sections: [['Browsing a table', [
    ['Rows', 'Cells longer than 160 characters are cut; hover to see more. `NULL` is shown in grey.'],
    ['Prev · Next', 'Page through the table 50 rows at a time.'],
    ['Query', 'Opens the Query tab with a `SELECT` for this table.'],
  ]]] },
  'sqldbs/detail/query': { sections: [['Query', [
    ['Run', 'Runs the statements. `⌘`/`Ctrl` + `Enter` also works.'],
    ['Writes', '`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `CREATE`… change the live database, so they ask first.'],
    ['Result', 'Rows from the last statement, with timing and metadata such as rows written.'],
    ['SQL dialect', 'SQLite. List tables with `SELECT name FROM sqlite_master`.'],
  ]]] },
  'sqldbs/detail/schema': { sections: [['Schema', [['Statements', 'The SQL that recreates every table, index, view and trigger, read from `sqlite_master`.']]]] },
  'sqldbs/detail/info': { sections: [['Info', [DETAILS, RAW]]] },

  kvs: {
    sections: [
      ['Columns', [
        ['Name', 'The namespace name, used in `func.toml` bindings.'],
        STATUS,
        ['Created · Updated', 'When it was provisioned and last changed.'],
        ['ID', 'The namespace ID. Click to copy.'],
      ]],
      ['Tips', [['Duplicate', 'Copies every key and value into a new namespace, as a background job.'], ...LIST]],
    ],
  },
  'kvs/detail': {
    sections: [['On this page', [
      ['Keys', 'The keys in this namespace with size and update time. A **+** on the count means more can be loaded.'],
      ['Prefix', 'Lists only keys starting with the text, e.g. `call/`. Searched on Telnyx, unlike the page filter.'],
      ['Open a key', 'Click a row to view or edit the value. JSON values are pretty-printed and saved compact.'],
      ['Add key', 'Writes a new key. Writing an existing key overwrites it.'],
      ['Key names', 'Letters, digits and `- _ / = .`, up to 256 characters. Names cannot start with `_`, which is reserved.'],
      ['Info', 'All fields and the raw JSON of the namespace record.'],
      ACTIONS,
    ]]],
  },
  'kvs/detail/info': { sections: [['Info', [DETAILS, RAW]]] },

  cloudfs: {
    sections: [
      ['Columns', [
        ['Name', 'The filesystem name.'],
        ['Status', '`provisioning` while Telnyx sets it up, `ready` to mount, `deleting` while it is removed, `failed` when something went wrong. `needs_format`: run `juicefs format` with the metadata URL before mounting.'],
        ['Region', 'Where the data is kept: `us-central-1`, `us-east-1` or `us-west-1`.'],
        ['S3 bucket', 'The bucket that holds the file data. Metadata lives in a PostgreSQL database.'],
        ['Created', 'When the filesystem was created.'],
      ]],
      ['Tips', [
        ['New filesystem', 'Takes a name (lowercase letters, digits and `. _ -`, up to 63 characters) and a region.'],
        ['Metadata token', 'Shown once, with the full metadata URL, right after creation. Copy both: Telnyx never shows them again.'],
        ['Beta', 'CloudFS is in beta, so details may change.'],
        ...LIST,
      ]],
    ],
  },
  'cloudfs/detail': {
    sections: [['On this page', [
      DETAILS,
      ['Mount', 'The metadata URL without the credential, the S3 endpoint and bucket, and an example `juicefs mount` command. Add your metadata token to the URL before mounting.'],
      ['Rotate token', 'Issues a new metadata token and shows it once. The old token stops working immediately, so update every mount. Only offered when the filesystem is `ready` or `needs_format`.'],
      ['Edit', 'Renames the filesystem. Nothing else can be changed.'],
      ['Delete', 'Asks you to type its name. Fails while the filesystem is provisioning or while its bucket still holds data.'],
    ]]],
  },
  'cloudfs/detail/raw': rawTab('The filesystem record, as returned by the API.'),

  networks: {
    sections: [
      ['On this page', [
        ['Networks', 'Your private address spaces at Telnyx. Each one is isolated from the others. Click a row to open it.'],
        ['New Network', 'Creates an empty Network. It is free; the interfaces, DNS servers and ingress added to it are billed monthly.'],
      ]],
      ['On a Network', [
        ['Rename', 'Changes the Network’s name. Its id, interfaces and peers stay the same.'],
        ['WireGuard Interfaces', 'One per region. Devices join as peers, and a function joins through a `[network.<NAME>]` binding in func.toml with the interface id (not the Network id).'],
        ['Peers', '**Add peer** creates a device and shows its wg-quick configuration once, with the private key filled in. Save it then: Telnyx does not keep the key. **Config** shows the template without the key.'],
        ['DNS servers', 'Answer the private names of functions (`*.private.telnyxcompute.com`) for hosts on the Network. Create one in a region where the Network has an interface.'],
        ['Delete', 'Asks you to confirm; Networks and WireGuard Interfaces ask you to type their name. A Network with interfaces cannot be deleted: remove them first.'],
      ]],
    ],
  },
  explorer: {
    sections: [['On this page', [
      ['Method · Path', 'Any Edge endpoint under `/v2/compute/…` or `/v2/storage/…`. Replace `{id}` with a real ID.'],
      ['JSON body', 'Sent with POST, PUT and PATCH. Ignored for GET.'],
      ['Shortcuts', 'The buttons fill in common endpoints, including ship inspection and CloudFS.'],
      ['Confirmation', 'Anything but GET asks first, because it can change your account.'],
      ['Copy as curl', 'The same request as a `curl` command, with the key left as `$TELNYX_API_KEY`.'],
    ]]],
  },
  jobs: {
    sections: [['On this page', [
      ['Job', 'Long work started from the panel, such as duplicating a database or namespace.'],
      ['Status', '`running`, `done` or `failed`. The list refreshes while a job runs.'],
      ['Last step', 'The latest log line, or the error. Click a row for the full log.'],
      ['Lifetime', 'Jobs belong to this session and are not kept after the panel restarts.'],
    ]]],
  },
  profiles: {
    sections: [['On this page', [
      ['Profile', 'A name and color for one Telnyx API key. **active** is the one in use; **sign-in key** is the key that unlocks this vault.'],
      ['Key', 'Only the last characters are shown. Full keys never reach the page.'],
      ['Use', 'Switch the whole panel to that account.'],
      ['Test', 'Checks the key still works with Telnyx.'],
      ['Edit', 'Rename, recolor, or replace the key (checked with Telnyx first).'],
      ['Duplicate', 'Another profile with the same key, under a different name.'],
      ['Sign out everywhere', 'Ends every session of this vault, in every browser and app window, including this one. Profiles and saved sign-ins stay.'],
      ['Remove · Delete vault', 'Removing a profile deletes only that entry. Removing the sign-in key deletes the whole vault. Nothing changes on Telnyx either way.'],
    ]]],
  },
};
