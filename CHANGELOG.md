# Changelog

## 1.1.0

- **Clearer navigation.** The sidebar is grouped into **Compute** (Functions, Actors, Regions), **Configuration** (Secrets, API key bindings, Custom domains), **Storage** (SQL databases, KV namespaces, CloudFS filesystems), **Tools** (API explorer, Background jobs) and **Account** (Profiles). The Overview tiles follow the same groups, and the bar at the top shows the group, the object and the tab you're on.
- **Same layout on every page.** Every object page has tabs, ending with **Raw JSON**, and its buttons in the same place.
- **Regions page.** Every function's regions on one page, with **Check** for each. A function's regional URLs moved to its own **Regions** tab.
- **Last ship.** A function's **Revisions** tab shows Telnyx's verdict on the last ship: the stage that failed, the reason and a log excerpt. The overview shows it too while a ship is failing or building.
- **CloudFS filesystems** (beta): list, create, rename, delete, and rotate the metadata token. The token is shown once, when Telnyx issues it.
- **Actor placement**: where an actor type is placed, with the result for each cluster.
- **SQL databases** can be deleted while functions still use them, if you tick **Delete even if functions use it**.
- **Fixes.** Certificate uploads use the method Telnyx documents. The DNS record to verify a custom domain is shown as `_telnyx-verification.<domain>`. KV key names are checked against Telnyx's rules before saving. Logs fetch at most 250 lines, Telnyx's limit. Request logs show the request size. Duplicating a function says that log export headers must be entered again, because Telnyx never returns them.
- **Safer pages.** Every page is built without parsing HTML, so names and values from Telnyx are always shown as plain text.

Upgrading from 1.0.3 keeps your profiles, vaults and saved sign-ins.

## 1.0.3

- **Version shown** at the bottom of the sidebar and on the sign-in screen. Click it to open its release notes, where you can also see whether there's a newer version.

Upgrading from 1.0.2 keeps your profiles, vaults and saved sign-ins.

## 1.0.2

- **Regional URLs.** A function's overview lists its address in each region (`<name>.<region>.telnyxcompute.com`), and **Check** shows which regions answer and where the function isn't deployed.
- **City names** next to region codes, for example `us-east-2 · New York`.

Upgrading from 1.0.1 keeps your profiles, vaults and saved sign-ins.

## 1.0.1

- **Date and time** at the bottom of the sidebar.
- **Page help.** Hover the **?** next to any page title to see what the page is for, with a link to the matching Telnyx Edge Compute docs.
- **Help column** on the right of every page and tab, explaining each column, card and action. Collapse it with the button at its top; the choice is remembered.

Upgrading from 1.0.0 keeps your profiles, vaults and saved sign-ins. Nothing changes in how they are stored.

## 1.0.0

First release: Mac and Windows apps and the web version, with multiple profiles, functions, actors, secrets, API key bindings, custom domains, SQL databases, KV namespaces, the API explorer and background jobs.
