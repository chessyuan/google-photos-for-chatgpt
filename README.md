# Google Photos for ChatGPT

Google Photos for ChatGPT is a local-first Chrome Extension that lets you select cloud photos and ready videos with the official Google Photos Picker and attach them directly to a ChatGPT conversation.

```text
ChatGPT → Google Photos Picker → select photos → Done
        → photos appear in the ChatGPT attachment area
```

No Windows file chooser is opened, no photo is intentionally saved to Downloads, and no companion server is required.

> This project is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Google or OpenAI.

[简体中文](README.zh-CN.md) · [OAuth, privacy, and architecture](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.md) · [Privacy Policy](PRIVACY.md) · [Security](SECURITY.md)

## v1.3.0 release

Chrome can now renew authorization for the profile that owns your Photos library. If you use a different Google account, the extension remembers it and tries to reconnect silently. Opening the Picker can reuse a matching session request already in progress. [Download the Chrome extension](https://github.com/chessyuan/google-photos-for-chatgpt/releases/download/v1.3.0/google-photos-for-chatgpt-v1.3.0.zip) · [Release notes and upgrade instructions](https://github.com/chessyuan/google-photos-for-chatgpt/releases/tag/v1.3.0)

Public Google OAuth verification is pending confirmation. Some accounts may need test-user access. See the [OAuth verification checklist](docs/GOOGLE_OAUTH_VERIFICATION.md).

### Important notice for testers

Depending on the project's Google OAuth publishing and verification status, Google may display **“Google hasn't verified this app”** or restrict access to registered test users. The project owner can confirm the current status in Google Cloud.

Only continue when the consent screen says **Google Photos for ChatGPT** and requests exactly `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`. See [OAuth, privacy, and architecture](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.md) for the complete explanation and data flow.

## Quick start

1. Download the latest release.
2. Extract it.
3. Load the extension in Google Chrome.
4. Open ChatGPT.
5. Click the Google Photos icon.
6. Sign in to and authorize your Google account the first time.
7. Pick photos and press **Done**.

If your library belongs to the account signed into Chrome, open the extension popup → **Connection and privacy** → **Use current Chrome account (automatic renewal)**. After consent, Chrome supplies a valid token on demand. For a library on a different account, use the Google account chooser. Upgrades keep your existing selection.

## Features

- Choose Chrome-managed authorization for your primary profile or use Google's account chooser for another library.
- No token, Client ID, Google Cloud, npm, or development setup for normal release users.
- Official Google Photos Picker with single- and multi-select.
- Only `https://www.googleapis.com/auth/photospicker.mediaitems.readonly` for Google Photos access.
- English and Simplified Chinese extension UI through Chrome `_locales`.
- Connection settings identify the active mode and let you switch accounts.
- Product-facing authorization errors without exposing raw OAuth errors or tokens.
- In-memory image processing; no intentional writes to Downloads.
- Standby Picker sessions, atomic session consumption, expiration handling, and MV3 alarms without hidden Google Photos windows or tabs.
- Fast authorized-user path with silent auth and no repeated interactive consent.
- SPA redraw recovery and resilient ChatGPT file-input / drag-and-drop attachment strategies.
- Manifest V3 support in Google Chrome. Other Chromium browsers require separate compatibility testing.

## Install the release ZIP

For an existing unpacked installation, extract the ZIP into the folder Chrome already loads, replace the old files, then click **Reload** on the extension card in `chrome://extensions`. The card should show **1.3.0**.

For a first installation, follow these steps.

1. Download the extension ZIP from [GitHub Releases](https://github.com/chessyuan/google-photos-for-chatgpt/releases/latest).
2. Extract it to a permanent folder.
3. Open `chrome://extensions`.
4. Enable **Developer mode**.
5. Choose **Load unpacked**.
6. Select the extracted folder whose root contains `manifest.json`.
7. Reload any already-open `https://chatgpt.com/` tab.

The unpacked extension ID is fixed as `igacbcmbkglkglkindhcpmagafnboolj`.

The supported and tested browser for this release is Google Chrome.

## Connect and use Google Photos

The extension never asks for a Google password. On the first user-initiated click:

```text
Click Google Photos
→ Chrome/Google OAuth authorization
→ Picker session is created automatically
→ Google Photos Picker opens
→ select photos and press Done
→ selected photos are attached to ChatGPT
```

No second click is required after authorization. On later clicks, the extension first requests authorization silently. If the cached grant is still valid, no Google prompt appears.

The popup and options page show:

- **Connected** only after Chrome reports the required scope and a real Google Photos Picker `sessions.create` request succeeds.
- **Checking** when account authorization exists but Picker API access has not yet been verified.
- **Error** with a non-sensitive diagnostic code when the Picker API rejects or cannot complete the verification request.
- **Connect Google Photos** when user interaction is required.
- **Choose another Google account** opens Google's official account chooser. A developer build with only a Chrome Extension OAuth client instead says **Reconnect current Chrome account** and displays that profile account explicitly.
- **Disconnect Google Photos** to clear the extension's Chrome Identity state and suppress background prewarming until the user connects again.

Disconnect does not send a revoke request to a custom server and does not affect unrelated applications. The extension has no token backend.

## How it works

```text
Google account chooser or explicitly selected Chrome profile account
→ POST https://photospicker.googleapis.com/v1/sessions
→ open pickerUri/autoclose
→ poll using Google's pollingConfig
→ GET /v1/mediaItems with pagination
→ fetch selected media into browser memory
→ Blob → File[] → ChatGPT
→ DELETE the Picker session
```

Chrome profile mode obtains tokens on demand through `getAuthToken` and remembers the selected profile ID. Signing out or changing the primary account prompts you to choose how to reconnect. Web chooser mode renews silently when Google permits. If an ordinary click requires sign-in again, the extension passes the previously verified account hint and checks the returned identity. Explicit account switching opens Google's account chooser. [Chrome Identity](https://developer.chrome.com/docs/extensions/reference/api/identity)

If consent recurs about once a week, the maintainer can check **Google Auth Platform → Audience → Publishing status**. In an External project in Testing, consent for the Photos scope expires seven days after the test user grants it. The Picker page also requires a browser sign-in to the account that owns the session. [Google publishing status](https://support.google.com/cloud/answer/15549945?hl=en) · [Google Photos session reference](https://developers.google.com/photos/picker/reference/rest/v1/sessions)

## Privacy

The project has no custom backend, analytics, or telemetry. Google OAuth is managed by Chrome and Google Identity. OAuth tokens are never displayed to users, written to repository files, or sent to a project-controlled server. In chooser mode, a short-lived token and account binding are kept in `chrome.storage.local` restricted to `TRUSTED_CONTEXTS`, with a session copy, and are removed on disconnect. Google's token expiry remains authoritative. Selected photo bytes are handled in browser memory and are given to ChatGPT only after the user explicitly selects them.

Read the full [Privacy Policy](PRIVACY.md), [简体中文隐私政策](PRIVACY.zh-CN.md), or the detailed [OAuth, privacy, and architecture guide](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.md).

## Permissions

| Permission | Purpose |
|---|---|
| `identity` | Obtains and refreshes Google OAuth tokens through Chrome Identity. |
| `identity.email` | Displays the Chrome profile account and checks that it matches the user's selected account. |
| `storage` | Stores temporary Picker/job state, the disconnect preference, and chooser authorization in trusted extension storage. It never stores photo bytes. |
| `activeTab` | Lets the popup act on the ChatGPT tab selected by the user. |
| `scripting` | Reattaches the bundled content script to already-open ChatGPT tabs after extension updates, preserving page drafts. |
| `alarms` | Handles standby Picker expiry and wakes the worker to renew authorization for the same account. |
| `https://chatgpt.com/*` | Adds the shortcut and hands selected files to the active ChatGPT composer. |
| `https://photospicker.googleapis.com/*` | Creates, polls, lists, and deletes Picker sessions. |
| `https://oauth2.googleapis.com/*` | Revokes the chooser-mode access token when the user disconnects. |
| `https://lh3.googleusercontent.com/*` | Downloads only media returned by the user's Picker selection. |
| `https://*.googlevideo.com/*` | Follows video download redirects to Google's video CDN. |

The extension Content Security Policy allows local scripts only: `script-src 'self'; object-src 'self'`.

## Screenshots / demo

Screenshots and the OAuth review demo video will be added after the production OAuth configuration has been verified. The required capture list and an exact video script are prepared in [docs/GOOGLE_OAUTH_VERIFICATION.md](docs/GOOGLE_OAUTH_VERIFICATION.md).

## Development

Development, fork, and self-hosted OAuth configuration is intentionally separate from the normal-user installation path. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

The complete quality suite is:

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run verify:dist
```

## Known limitations

- Google Photos API applications must pass Google's applicable OAuth review before public use. Repository code cannot reveal the Cloud project's current Audience, Publishing status, branding status, or data-access verification status.
- A Google OAuth app in Testing mode only works for configured test users; this is a Google Cloud configuration limit, not an extension-side login feature.
- Only Google Chrome is tested for this release; other Chromium browsers are not claimed as supported.
- ChatGPT is a frequently updated SPA without a stable third-party attachment API. The extension uses semantic elements and standard browser events, but future changes may require an update.
- ChatGPT controls accepted file formats, file-size limits, multi-image limits, and server-side upload behavior.
- WEBP, HEIC, and HEIF are passed through with their Google-provided MIME types, but ChatGPT may reject unsupported formats.
- Ready videos returned by the Picker are downloaded using Google's `=dv` endpoint and handed to a general file-upload input. Google may transcode them; the response MIME and filename are kept consistent. ChatGPT acceptance depends on the account and upload method.
- Local memory safeguards: images up to 20 MB, videos up to 100 MB, and 200 MB per selection. These are extension limits, not a promise about account upload limits. Videos still processing in Google Photos are skipped with a warning.

See [troubleshooting.md](troubleshooting.md) for diagnostics.

## Contributing

Issues and focused pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and run the full quality suite before submitting changes. Never include access tokens, credentials, private photo URLs, or personal filenames in an issue.

Security reports should follow [SECURITY.md](SECURITY.md).

## License

Released under the [MIT License](LICENSE).
