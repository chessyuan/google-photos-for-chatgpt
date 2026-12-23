# Data flow and permission inventory

The [GitHub manifest](../../dist/manifest.json) lists five Chrome permissions and six host patterns. No backend, remote executable code, extension-operated upload endpoint, advertising or telemetry is configured.

## Requests and page access

| Origin or service | Trigger and purpose | Data and controls |
|---|---|---|
| chrome-extension origin | Connection notice, toolbar popup, settings and offline policy | Packaged HTML, CSS, icons and JS. A random review key and extension window ID bind a pending decision to its top-level document. Only the extension can address privileged runtime operations. |
| https://chatgpt.com | Content script locates composer controls, injects the attachment button and monitors upload UI. | Sender and document checks on operations. The worker compares a job-specific route hash and the content script checks the current URL. Choosing Done in the Picker triggers the download and handoff to the upload input or drop target. No transcript export or automatic Send. The page controls further upload. |
| Chrome Identity | Primary account lookup, OAuth, grant reuse, eviction and clearing | Explicit notice precedes access. Chrome manages native token caching. identity.email provides profile ID and email to the extension. The email is for display. |
| https://accounts.google.com/o/oauth2/v2/auth | Web chooser, deliberate switch or same-account silent renewal | Public Web client ID, generated Chrome redirect, Picker scope, optional openid, state and optional subject hint. Chrome’s identity flow handles navigation. No host-wide accounts permission or embedded Google code. |
| https://&lt;item-id&gt;.chromiumapp.org/ | Return path from chrome.identity.getRedirectURL() | Extension checks HTTPS origin, exact path, state and token response before accepting it. Never log or forward a callback URL. |
| https://openidconnect.googleapis.com/v1/userinfo | Same-account subject after OpenID grant | Bearer in header. CORS request, no host grant, no credentials cookies. Live production CORS remains to be verified. |
| https://oauth2.googleapis.com/tokeninfo and /revoke | Existing Picker-only account check and best-effort disconnect | POST body to Google, no query token. Legacy account check also validates the client audience. Live legacy POST behavior remains to be verified. |
| https://photospicker.googleapis.com/v1 | Accepted connection check, empty standby session, create, poll, list and delete | Only Picker operations. Authenticated API fetches reject redirects. Poll intervals and expiry come from Google. An empty standby session gives no library contents. |
| https://photos.google.com | Google-owned selection, popup or installed app link handoff | Opens the particular Picker URL from Google. Only tracked session windows are inspected for known error states. Reconnect probes check window, tab, path and document. No scraper, cookie access or general Photos content script. |
| https://lh3.googleusercontent.com | Selected media fetch | HTTPS starting host allowlist, no URL credentials, authorization header, no ambient cookies, no-store and no-referrer. In-memory file assembly and size limits. |
| https://*.googlevideo.com | Variable video CDN redirect | No direct bearer request to this wildcard. The isolated cross-origin redirect test recorded no Authorization on the synthetic CDN hop. This observation does not prove future provider redirects. |
| User-opened policy, support, data controls and revocation links | Deliberate navigation to Google, OpenAI, GitHub or site help | Normal web navigation by the browser. No extension credentials or photos included in the links. Public website files are static and separate from extension functionality. |

The MV3 CSP restricts extension scripts to self. Object, frame and base are disabled. The extension’s connect-src includes only the Picker API, OAuth service, UserInfo endpoint, initial media host and Google video subdomains. This policy does not govern requests made by the host site or the browser’s identity UI. There is no remotely supplied logic, tracking pixel, fallback relay, arbitrary file fetch or dynamic code execution service.

## Storage boundaries

| Location | Contents | Lifetime and removal |
|---|---|---|
| chrome.storage.local | Notice version, disconnect preference and AES-GCM envelope containing only the account binding and renewal context. | Trusted contexts only. Binding removed on disconnect, consent reset after disconnect or material change. Uninstall removes settings. Existing plaintext v1.3.7 credentials are removed before retaining an allowlisted encrypted hint. No promise of forensic erasure from disk remnants or backups. |
| Extension IndexedDB | Non-exportable Web Crypto AES-256 key. Unique random 96-bit IV per write. | Separate from the envelope. Deleted on disconnect. Origin isolation cannot protect a compromised browser, malware, a privileged debugger or a compromised update. No claim of HSM equivalence. |
| Chrome Identity | Native Google token cache and browser-controlled account state. | Expiry, retry after unauthorized response, cached credential clearing and best-effort revocation. User can remove remaining third-party access at Google. |
| chrome.storage.session | Web bearer, expiry, renewal backoff, status, active Picker metadata, a per-job hash of the chat path and temporary chat setting, warnings and job state. | Trusted extension contexts, scoped to the browser session. Survives worker sleep. Cleared on disconnect or session reset. Terminal media lists and route hashes released. Old finished job records pruned on later cleanup, normally after one hour. |
| Volatile memory | Pending notices, one-time document-bound download permits, streamed bytes, File objects and temporary upload checks. | Pending notices and permits expire on worker restart. Cancel or abort releases in-flight work. No extension-managed photo files or downloader database. Recipient copies have an independent lifetime. |
| Google and OpenAI | Provider grants, server sessions and recipient-side uploads | Attempt session cleanup. Use [Google connections](https://myaccount.google.com/connections), ChatGPT conversation and file controls, and applicable workspace rules for external deletion. |

## What to inspect

- [Worker entry points](../../src/background.ts) and [notice boundary](../../src/background/privacy.ts) gate account access and file transfer. The content script can render the button before consent. No account lookup, Picker request, OAuth, warm session or file retrieval is required to render it.
- [Authorization](../../src/background/google-auth.ts) and [account protection](../../src/background/account-binding.ts) separate a disk hint from session credentials. The signed-out test profile validates migration without a real account.
- [Picker launch](../../src/background/picker-launch.ts), [page check](../../src/background/picker-page.ts), [API](../../src/background/picker-api.ts), [download](../../src/background/download-stream.ts) and [composer](../../src/content.ts) limit the requested work. A completed handoff reaches the page before any Send action.
- [Manifest generation](../../vite.config.ts), [ZIP validation](../../scripts/release.mjs) and [artifact reports](../test-reports/RESULTS.md) identify the packaged code. [Chrome Identity](https://developer.chrome.com/docs/extensions/reference/api/identity) and [Chrome Storage](https://developer.chrome.com/docs/extensions/reference/api/storage) describe browser behavior. [Picker media access](https://developers.google.com/photos/picker/guides/media-items) describes Google’s content delivery.
