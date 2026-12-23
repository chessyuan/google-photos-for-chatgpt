# YuanPick

[简体中文](README.zh-CN.md) · [Privacy](PRIVACY.md) · [Terms](TERMS.md) · [Download v1.4.2](https://github.com/chessyuan/google-photos-for-chatgpt/releases/download/v1.4.2/YuanPick-1.4.2-github.zip)

Pick photos and ready-to-download videos in Google Photos and attach them to your current ChatGPT draft. One small button beside the composer opens Google’s Picker. Choosing **Done** adds the files directly to the draft. You decide when to send.

YuanPick was previously called **Google Photos for ChatGPT**. The [repository](https://github.com/chessyuan/google-photos-for-chatgpt), [release history](https://github.com/chessyuan/google-photos-for-chatgpt/releases) and unpacked extension ID are unchanged. YuanPick is independent software under the [MIT license](LICENSE). Google Photos is a trademark of Google LLC. OpenAI and ChatGPT are trademarks of OpenAI. No affiliation or endorsement.

**GitHub release 1.4.2.** This is an unpacked Chrome extension. There is no Chrome Web Store listing or new Google OAuth verification. Google may limit sign-in to approved accounts. Read the [sharing restrictions](release/compliance/POLICY.md) before connecting.

## Install or update

1. Use desktop Chrome 120 or newer. Extract the GitHub ZIP and select the folder that contains manifest.json under Developer mode → Load unpacked at `chrome://extensions`. The checked-in `dist/` is the same channel. Use only authorized data and a destination that meets the privacy requirements.
2. Open a draft on chatgpt.com. Click the YuanPick icon, read the disclosure and decide whether to connect. No Google account lookup or warm-up takes place before consent. Choose the Chrome account or another Google account in Connection and privacy. Verify the identity and scope before granting access.
3. Check the destination before choosing Done. Select one or more items and choose Done to attach them, or cancel in the Picker. Review the attachments and send the message yourself. To change accounts or disconnect, use the toolbar popup or settings.

The extension applies a 20 MiB image limit, 100 MiB video limit and 200 MiB transfer budget. ChatGPT may apply different limits and may reject videos or other formats. Attaching a file does not imply the model can analyze it.

## Privacy before sharing

Only your chosen files are retrieved. They are processed in browser memory. There is no developer upload server, ad network or telemetry. ChatGPT may upload the files **before you send a message**. Personal content and feedback can be used for training. Only use an authorized private destination that excludes training and onward sharing. Cancel when uncertain. The extension cannot enforce downstream behavior.

The picker-only scope is `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`. The alternate account flow also requests `openid` for same-account renewal. Chrome manages native grants. Web tokens stay in session memory. Disconnecting cannot erase files already received by a third party.

## Development and support

[Build and test](docs/DEVELOPMENT.md) · [OAuth design](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.md) · [Troubleshooting](troubleshooting.md) · [Security](SECURITY.md) · [Report a sanitized issue](https://github.com/chessyuan/google-photos-for-chatgpt/issues)

For an upgrade, keep the original unpacked folder path, replace its contents with a clean extract, then reload the extension. The first use after upgrading from 1.4.1 or earlier shows the updated notice once. No separate attachment prompt appears after you choose Done. See the [release notes](https://github.com/chessyuan/google-photos-for-chatgpt/releases/tag/v1.4.2).
