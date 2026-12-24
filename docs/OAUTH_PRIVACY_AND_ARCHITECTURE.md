# YuanPick · OAuth, privacy and architecture

[简体中文](OAUTH_PRIVACY_AND_ARCHITECTURE.zh-CN.md) · [Data flow, endpoints and retention](../release/compliance/DATA-FLOW.md) · [Privacy policy](../PRIVACY.md)

## Connection and selection

The worker restricts local and session storage, clears legacy disk tokens and removes the old notice flag. A connection can resume from an existing account binding or a scoped session grant. A fresh installation and a disconnected account stay idle. Selecting files or connecting an account starts Google authorization as needed. The extension opens no confirmation page. After connection, an empty Picker session can be prepared in advance. The user opens the Picker in a captured web app or a dedicated Chrome window. The API lists only the items in that session.

Choosing Done in the Google Photos Picker triggers automatic attachment. The worker checks a per-job hash of the chat path and temporary chat setting against the original tab and issues a single-use download permit to the requesting top-level document. The content script checks for route changes and verifies permission again before passing File objects to the upload control. The page may upload immediately. YuanPick never clicks Send and cannot verify the recipient’s training, human-access or retention practices. Review the [release restrictions](../release/compliance/POLICY.md).

## Two account paths

- Chrome Identity manages the primary profile’s native grant for photospicker.mediaitems.readonly. Chrome supplies the profile ID and email through identity.email. An account change invalidates unprompted reuse.
- The Web client supports another Google account. Chrome Identity opens Google’s hosted chooser, checks the returned URL and state in the worker, and the extension uses openid for a stable subject. An older Picker-only grant keeps its scope during renewal. No refresh token or client secret. Manual implicit OAuth requires provider review.
- Web tokens stay in trusted session memory. A minimal encrypted binding lets the worker request silent same-account renewal after a browser restart. A failed user interaction or offline error cannot authorize a different account. Disconnect clears local access and requests revocation when possible. External files and other authorizations require their own deletion controls.

## Package identity

The unpacked package keeps the existing public key. A store draft obtains its own item ID before configuring separate OAuth clients. [Verification](GOOGLE_OAUTH_VERIFICATION.md) and [build instructions](DEVELOPMENT.md) cover both paths.
