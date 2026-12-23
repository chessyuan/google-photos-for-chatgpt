# YuanPick security policy

[简体中文](SECURITY.zh-CN.md)

Report a possible vulnerability privately through [GitHub private reporting](https://github.com/chessyuan/google-photos-for-chatgpt/security/advisories/new) when available. If disabled, request a private contact through the project without publishing the details. Include the affected version, sanitized reproduction steps, expected behavior and impact. Never submit credentials, private URLs, media, chats, profile identifiers or unredacted logs. Security fixes target the current maintained version. Legacy builds may retain access credentials locally.

The 1.4.0 release confines web tokens to trusted session memory. Chrome handles the native cache. A non-exportable Web Crypto key protects the minimal persistent binding. No extension-managed media archive, refresh token, client secret, analytics or remote executable code. See the [security boundaries](release/compliance/DATA-FLOW.md).

If access is suspected to be compromised, disconnect, remove grants at [Google](https://myaccount.google.com/connections), review the profile and remove recipient copies separately. No local encryption protects an already compromised browser. The browser cannot enforce an external recipient’s training or deletion behavior. [Privacy policy](PRIVACY.md)
