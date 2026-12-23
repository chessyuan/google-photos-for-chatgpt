# YuanPick privacy policy

Effective 23 December 2026 · Notice 2026-12-23.2 · YuanPick 1.4.2 · Independent open-source extension maintained by chessyuan.

## What you choose

YuanPick adds attachments to a ChatGPT draft. Before any Google account lookup, authorization or Picker warm-up, YuanPick asks you to agree. Refusing or closing the notice blocks access. Consent is recorded on this device and requested again on a material change or after disconnection. It is separate from Google's own authorization screen.

Google Photos Picker lets YuanPick read only items you explicitly select in a session. Google supplies identifiers, filenames, dates, media types, dimensions and other available metadata, temporary URLs and the file contents. YuanPick cannot browse the rest of your library. The developer has no collection server, cannot view your library through YuanPick and receives no photos, credentials or conversations. No ads, analytics, tracking or sale of data.

## Account and Google requests

Chrome Identity can provide the current profile ID and email to identify the connected account and prevent account changes. Email is shown in the extension and is not saved by YuanPick. A separately chosen Google account may use OpenID to return a stable account identifier for same-account renewal. Google receives OAuth requests, account hints, token validation or revocation requests, Picker session operations and downloads. YuanPick does not ask for your Google password. Chrome and Google control their own sign-in state.

After consent, opening a supported tab, returning to it or checking the connection can silently renew access and prepare an empty Picker session. This does not select or download photos. YuanPick checks the destination tab and temporarily keeps a per-selection hash of the chat path and temporary chat setting in session memory to detect a switch. It locates upload controls, observes attachment UI changes and looks for specific connection errors in its own Picker window. It does not collect chat history, read draft text for transfer, send a message, or build browsing profiles.

## What reaches OpenAI

Check the destination before choosing Done in Google Photos. Cancel in the Picker if unsure. Done starts the download and adds the selection to the original draft without another prompt. Your browser passes the chosen files, including filenames, file type, date information and any embedded metadata, to the upload controls on chatgpt.com. ChatGPT can start uploading before you send a message, even if the draft is later abandoned. The extension does not send OAuth tokens, Google account identifiers or Picker links to ChatGPT. Uploading can make data available to OpenAI and to others with access to that conversation or workspace.

Personal ChatGPT content may be used to train models. Only continue in a private destination that excludes training. If using a personal account, turn off “Improve the model for everyone” first and start a new conversation. Keep it off. Never submit feedback about this conversation, share it or use third-party actions. Feedback can make the conversation eligible for training even after opt-out. YuanPick cannot inspect or enforce OpenAI settings, agreements, retention, access or later actions. Cancel if uncertain. See [OpenAI data controls](https://help.openai.com/en/articles/7730893) and [training and feedback](https://help.openai.com/en/articles/5722486).

## Retention and removal

Native access tokens are cached by Chrome. Web access tokens use trusted, in-memory extension session storage and expire or are replaced. The notice version and a disconnect preference may be kept locally. YuanPick encrypts the connection method, account binding and renewal context with AES-GCM. A non-exportable Web Crypto key stays in the extension’s IndexedDB until disconnect or uninstall. This protects the record, but cannot secure a compromised browser profile. Legacy disk tokens are removed on upgrade. No refresh token or client secret is stored. File bytes are processed in browser memory. YuanPick does not save a media library or write downloads to disk. This does not control browser, operating system or recipient storage.

Temporary Picker metadata, job state, warnings which may contain filenames and connection status can survive worker sleep in session memory. Terminal jobs release media lists. Job records age out on later cleanup, normally after an hour for completed tasks, or on session reset. Google session deletion is attempted on completion, cancellation, failure or disconnect. If interrupted, server-side expiry may apply.

Use Disconnect in the popup or settings to cancel work, remove account binding and consent, clear local access and request revocation where possible. A disconnected preference prevents silent reconnection. Remove any remaining grants at [Google Account connections](https://myaccount.google.com/connections). Uninstall to remove extension-owned local settings. Disconnecting cannot recall uploads. In ChatGPT remove unsent attachments, delete relevant conversations and separately remove any saved files in Library or Space. Check workspace retention rules and [OpenAI file retention](https://help.openai.com/en/articles/8983778).

## Limited Use and contact

YuanPick’s use and transfer of information received from Google APIs will adhere to the Google API Services User Data Policy, the Google Photos API User Data and Developer Policy and the Chrome Web Store User Data Policy, including their Limited Use requirements. YuanPick does not authorize use for general model training, advertising, resale, credit decisions or human review outside permitted exceptions. Consent does not waive these restrictions.

Google and OpenAI process data under their respective policies. Read [Google Privacy](https://policies.google.com/privacy), [OpenAI Privacy](https://openai.com/policies/privacy-policy/), [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), [Google Photos policy](https://developers.google.com/photos/support/api-policy) and [Chrome Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

For general questions contact chessyuan via [support](https://github.com/chessyuan/google-photos-for-chatgpt/issues). Do not post files, account details, private URLs, tokens or messages. Use the [security reporting process](https://github.com/chessyuan/google-photos-for-chatgpt/security/policy) for security concerns. Following an external link contacts that site's operator. The public website host may process normal web request information such as IP address and browser headers. The extension does not upload files to that website.
