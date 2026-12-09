# Telnyx Edge for Mac and Windows

[![Latest release](https://img.shields.io/github/v/release/team-telnyx/telnyx-edge-gui?label=release)](https://github.com/team-telnyx/telnyx-edge-gui/releases/latest)
[![Build](https://github.com/team-telnyx/telnyx-edge-gui/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/team-telnyx/telnyx-edge-gui/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/team-telnyx/telnyx-edge-gui/total)](https://github.com/team-telnyx/telnyx-edge-gui/releases)

![macOS 13+](https://img.shields.io/badge/macOS-13%2B-000000?logo=apple&logoColor=white)
![Windows 11](https://img.shields.io/badge/Windows-11-0078D4)
![Apple silicon and Intel](https://img.shields.io/badge/Mac-Apple%20silicon%20%7C%20Intel-555555)
![x64 and ARM64](https://img.shields.io/badge/Windows-x64%20%7C%20ARM64-555555)

![Node.js 24 LTS bundled](https://img.shields.io/badge/Node.js-24%20LTS%20bundled-5FA04E?logo=nodedotjs&logoColor=white)
![Runs on Node.js 22.5 or later](https://img.shields.io/badge/node-%E2%89%A5%2022.5-5FA04E?logo=nodedotjs&logoColor=white)
![Swift](https://img.shields.io/badge/Mac%20app-Swift-F05138?logo=swift&logoColor=white)
![.NET 10](https://img.shields.io/badge/Windows%20app-.NET%2010-512BD4?logo=dotnet&logoColor=white)
![WebView2](https://img.shields.io/badge/Windows%20UI-WebView2-0078D4)
![No npm dependencies](https://img.shields.io/badge/npm%20dependencies-0-brightgreen)

A desktop app for managing **Telnyx Edge Compute**: functions, actors, secrets, API key bindings, custom domains, SQL databases, KV namespaces, CloudFS filesystems, and the private Networks functions join. You can switch between several Telnyx accounts without signing in again each time.

![Telnyx Edge, Overview page (sample data)](docs/screenshot.png)

> This is an open-source tool, provided as is under the [MIT License](LICENSE). It is not an officially supported Telnyx product.

## What you need

- **A Mac with macOS 13 Ventura or later**, Apple silicon or Intel.
  **Or a PC with Windows 11**, Intel/AMD or ARM.
- **A Telnyx API key** for each account you want to manage, with access to Edge Compute. You can create one in the [Telnyx portal → API Keys](https://portal.telnyx.com/#/api-keys).

You don't need to install anything else. The app includes everything it needs, including its own copy of Node.js.

## Install

Open the [latest release](https://github.com/team-telnyx/telnyx-edge-gui/releases/latest) and download the file for your computer:

| Computer | Download |
|---|---|
| Mac | `TelnyxEdge-<version>.dmg` |
| Windows 11, most PCs (Intel or AMD) | `TelnyxEdge-<version>-win-x64-Setup.exe` |
| Windows 11 on ARM (e.g. Snapdragon laptops) | `TelnyxEdge-<version>-win-arm64-Setup.exe` |

If you're not sure which Windows PC you have, open **Settings → System → About** and look at *System type*.

**Mac:** open the `.dmg` and drag **Telnyx Edge** onto **Applications**, then open it from Applications.

**Windows:** run the `Setup.exe`. It installs just for you, so it doesn't need admin rights, and adds **Telnyx Edge** to the Start menu. There's also a portable `.zip` you can extract and run `TelnyxEdge.exe` from, without installing.

### The first time you open it

The app isn't signed with a paid Apple or Microsoft certificate. So the first time you open each new version, your computer warns you and asks you to approve it:

- **Mac:** click **Done**, then go to **System Settings → Privacy & Security → Open Anyway**. Or run one Terminal command:
  `xattr -dr com.apple.quarantine "/Applications/Telnyx Edge.app"`
- **Windows:** on *Windows protected your PC*, click **More info → Run anyway**.

**[Step-by-step guide for every macOS and Windows version →](docs/APPROVING-UNSIGNED-APPS.md)**
It also covers company-managed computers, Windows Smart App Control, and how to check that your download is genuine.

## First sign-in

1. Paste a Telnyx API key, and optionally give it a name, such as *Acme production*.
2. Leave **Remember on this Mac / PC** ticked if you want the app to sign you in automatically next time.
3. Click **Sign in**. The key is checked with Telnyx before you get in.
4. **Mac only:** macOS may ask whether *TelnyxEdge* may use *Telnyx Edge saved sign-ins* in your keychain. Enter your Mac password and click **Always Allow**.

From then on, the app opens straight into the account you used last.

## How it works

- **Profiles.** A profile is a named, colour-coded Telnyx API key. Add one per account or environment on the **Profiles** page, and switch between them from the menu at the top of the sidebar. Every page shows data for the profile you've selected.
- **Your vault.** Your profiles are stored in an encrypted *vault* on your computer. The key you signed in with is what unlocks it, so signing in with a different key opens a different vault with its own profiles.
- **Saved sign-ins.** Keys you choose to remember are kept by your operating system, not by the app. On a Mac that's the **Keychain**. On Windows it's **Credential Manager**, under *Windows Credentials* as `TelnyxEdge/…`. When you sign out, the sign-in screen lists them so you can pick one.
- **Everything stays on your computer.** The app runs a small private server that only your computer can reach. It talks directly to `api.telnyx.com` using the selected profile's key, and refuses requests from other websites. The window only ever shows the last four characters of a key.
- **Signing out.** **Sign out** ends this window's session. **Sign out everywhere** ends every browser and app window signed in to the same vault. Sessions also end after 8 idle hours, and after 24 hours at most.
- **Finding your way.** The sidebar groups the pages the way you use them:

  | Group | Pages |
  |---|---|
  | | **Overview**: counts, failures and recent changes, grouped like the sidebar |
  | **Compute** | **Functions**, **Actors**, **Regions** |
  | **Configuration** | **Secrets**, **API key bindings**, **Custom domains**, **Networks** |
  | **Storage** | **SQL databases**, **KV namespaces**, **CloudFS filesystems** |
  | **Tools** | **API explorer**, **Background jobs** |
  | **Account** | **Profiles** |

  Every page has the same layout: the title with its **?**, the page's buttons on the right, then the list or the object's tabs. The bar at the top shows where you are, for example *Production / Compute / Functions / hello / Logs*; click any part to go back to it.
- **Working with Edge objects.** Each object type has a page with a filterable list and actions to open, edit, duplicate and delete. Deleting a function, database, namespace or filesystem asks you to type its name first. There's also:
  - an **SQL console**;
  - a **KV key browser**;
  - **function metrics, logs and revisions**, with rollback, and the **last ship** result: which stage failed and why;
  - the **region** each function is running in (see [Regions](#regions));
  - **CloudFS filesystems** (beta): create, rename, delete and rotate the metadata token;
  - each function's **Access & networking** tab, and the **Networks** page (see [Private functions and networks](#private-functions-and-networks));
  - an **API explorer** for any `/v2/compute` or `/v2/storage` request.
- **Help on every page.** Hover the **?** next to a page title for what the page is for and a link to the Telnyx docs. The **Help** column on the right explains everything on the current page and tab; collapse it with the button at its top.
- **Links and downloads.** Links to other sites open in your browser. SQL exports ask where to save the file.

### App menu

| | Mac: **Telnyx Edge** menu | Windows: window menu (**Alt+Space**, or right-click the title bar) |
|---|---|---|
| Open the folder with your profiles | Show Data Folder in Finder | Show data folder |
| Forget every saved key | Forget All Saved Sign-ins… | Forget all saved sign-ins… |
| Reload / zoom | View menu, ⌘R, ⌘+ / ⌘− | F5, Ctrl + / Ctrl − |

## Removing profiles and keys

| To… | Do this | What happens |
|---|---|---|
| Stop the app remembering a key | On the sign-in screen, click the 🗑 next to it. To remove all of them at once, use *Forget all saved sign-ins* in the [app menu](#app-menu). | The key is removed from the Keychain or Credential Manager. The vault and its profiles stay, and come back if you sign in with that key again. |
| Remove one profile | **Profiles** page → 🗑 on that row | The profile is removed from your vault. Nothing changes on Telnyx. |
| Remove everything for a key | **Profiles** page → 🗑 on the row marked *sign-in key* → type its name → **Delete vault** | Every profile in that vault is deleted, you're signed out, and the saved key is removed. Nothing changes on Telnyx. |

## Regions

The **Regions** page (under **Compute**) shows every function with the regions its requests ran in, for example `us-east-2`. The **Functions** page has the same **Region** column, and each function has a **Regions** tab.

- **Where it comes from.** Telnyx reports the region on each request, not on the function itself. The app reads the function's requests from the last 24 hours (up to 250 of them) and lists the regions it finds, busiest first. If there is more than one, each shows its share of those requests.
- **`—` means no recent requests.** A function that served nothing in the last 24 hours has no region to show yet. Send it a request and refresh.
- **`?` means the request logs couldn't be read** for that function.
- **You can't choose the region.** Telnyx decides where functions run, and it doesn't accept a region when you create a function, an SQL database or a KV namespace. That's why the app has no region selector. SQL databases and KV namespaces show no region, because Telnyx doesn't report one for them.
- **Regional URLs.** Telnyx Edge runs in `us-east-1` (Atlanta), `us-east-2` (New York), `us-west-1` (Los Angeles), `eu-west-1` (Amsterdam), `ap-southeast-2` (Sydney) and `me-central-1` (Abu Dhabi). A function at `<name>.telnyxcompute.com` can also be reached in one region at `<name>.<region>.telnyxcompute.com`. The function's **Regions** tab lists these URLs. **Check**, there or on the **Regions** page, sends one request for `/` to each and shows which regions answer. A region where the function isn't deployed answers 404 and shows *not deployed*.
- The column is filled in a moment after the list appears, and it's refreshed at most once a minute. The filter box matches regions too.

## Private functions and networks

- **Private functions.** Telnyx calls this *Private Ingress*. With `private = true` in `func.toml`, a function has no public URL: it answers 404 there. A `[network.<NAME>]` binding with `ingress = true` lets hosts on your Network request it by a private name such as `my-func-1a2b3c4d-5.private.telnyxcompute.com`.
- **Reaching private hosts.** A `[network.<NAME>]` binding with the id of a WireGuard Interface joins the function to that Network, and `env.<NAME>.fetch()` reaches the hosts on it.
- **Where to set them.** Both settings live in `func.toml` and take effect when you run `telnyx-edge ship`. Telnyx has no API to change them on a deployed function, so the app has no switch for them. A function's **Access & networking** tab shows what is set and writes the `func.toml` lines for you.
- **Networks page.** Under **Configuration → Networks**, create Networks, WireGuard Interfaces, peers and DNS servers. When you add a peer, its configuration, with the private key, is shown once: copy or save it then. Interfaces, DNS servers and the ingress are billed monthly by Telnyx.

See [docs/PRIVATE-NETWORKING.md](docs/PRIVATE-NETWORKING.md) for the details and sources.

## CloudFS filesystems

CloudFS (beta) is a shared filesystem that functions and your own machines can mount with [JuiceFS](https://juicefs.com). Its files live in an S3 bucket and its metadata in a database reached through a *metadata URL*.

- **Create** one from **Storage → CloudFS filesystems → New filesystem**, with a name and a region (`us-central-1`, `us-east-1` or `us-west-1`).
- **Copy the token straight away.** Telnyx shows the metadata token, and the metadata URL that contains it, only once: right after you create the filesystem or rotate its token. The app shows them in a dialog with copy buttons and doesn't keep them.
- **Rotate token** on a filesystem's page issues a new token. The old one stops working immediately.
- **Needs format.** A filesystem marked `needs_format` must be formatted with `juicefs format` and its metadata URL before the first mount.
- Telnyx refuses to delete a filesystem while it's provisioning or while its bucket still holds data.

## Updating

Your version is shown at the bottom of the sidebar and on the sign-in screen. Click it to see what's in it and whether there's a newer one.

Download the newer version from [Releases](https://github.com/team-telnyx/telnyx-edge-gui/releases), then:

- **Mac:** drag the app to Applications again and choose **Replace**.
- **Windows:** run the new `Setup.exe`. It closes the running app and updates it in place.

Approve the new version once, as in [The first time you open it](#the-first-time-you-open-it). Your profiles and saved sign-ins are kept. What changed in each version is in [CHANGELOG.md](CHANGELOG.md). On a Mac, click **Always Allow** if the Keychain asks again.

## Uninstalling

| | Mac | Windows |
|---|---|---|
| The app | Drag **Telnyx Edge** from Applications to the Bin | **Settings → Apps → Installed apps → Telnyx Edge → Uninstall** (or delete the portable folder) |
| Your profiles | Delete `~/Library/Application Support/Telnyx Edge Control Panel` | Delete `%LOCALAPPDATA%\Telnyx Edge Control Panel` |
| Saved keys | **Keychain Access** → search *Telnyx Edge saved sign-ins* → delete | **Credential Manager → Windows Credentials** → remove each `TelnyxEdge/…` entry |

Removing the app keeps your profiles and saved keys, so reinstalling brings them back. Delete them as above if you want them gone.

## Troubleshooting

| Problem | Fix |
|---|---|
| The Mac says *Not Opened* or *is damaged*; Windows says *Windows protected your PC* or *Smart App Control blocked…* | See [Opening Telnyx Edge when your computer blocks it](docs/APPROVING-UNSIGNED-APPS.md). |
| Sign-in fails with *Telnyx rejected this API key* | The key is wrong, revoked, or has no Edge Compute access. Create a new key in the Telnyx portal. |
| The Mac asks for the Keychain password on every launch | You clicked *Allow* instead of *Always Allow*. Click **Always Allow** next time it asks. |
| Windows: *The Microsoft Edge WebView2 Runtime is not installed* | It comes with Windows 11. On other systems, [install it from Microsoft](https://go.microsoft.com/fwlink/p/?LinkId=2124703). |
| *The panel server stopped* | Quit and reopen the app. Your profiles are safe. If it keeps happening, send the developer the log. On Windows it's `%LOCALAPPDATA%\Telnyx Edge Control Panel\logs\app.log`. On a Mac, run `"/Applications/Telnyx Edge.app/Contents/MacOS/TelnyxEdge"` in Terminal and copy what it prints. |
| A save or delete fails with a Telnyx error | The error message comes straight from Telnyx. Changes to Edge objects follow the request formats of the `telnyx-edge` CLI, and Telnyx may have changed them. You can send a corrected request from the **API explorer**. |
| A function's last ship failed | Open the function's **Revisions** tab. **Last ship** shows the stage that failed, the reason and a log excerpt from Telnyx. |
| A function's **Region** shows `—` | It served no requests in the last 24 hours, so there is nothing to read the region from. See [Regions](#regions). |
| A private function's public URL answers 404 | That is what `private = true` does. Reach it by its private name from a host on the Network, with the Network's DNS server. |
| You're signed out after a while | Sessions end after 8 hours without use, or 24 hours in total. Pick your saved sign-in to continue. |

## For developers

For building, testing, the web version and releasing, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). To propose a change, see [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

The code is released under the [MIT License](LICENSE). The software is provided as is, without warranty of any kind.

The Telnyx name and logo are trademarks of Telnyx and are not covered by the MIT License. The bundled Inter font and Node.js have their own licenses: see [THIRD-PARTY.md](THIRD-PARTY.md).
