export const requiredMessageKeys = [
  "extensionName",
  "extensionDescription",
  "appTitle",
  "appSubtitle",
  "checkingConnection",
  "checkingGooglePhotosAccess",
  "connected",
  "connectedDetail",
  "pickerReadyDetail",
  "connectGooglePhotos",
  "reconnect",
  "chooseAnotherAccount",
  "reconnectChromeAccount",
  "connectedAccount",
  "selectedGoogleAccount",
  "currentChromeAccount",
  "currentChromeAccountUnknown",
  "useChromeAccount",
  "checkAuthReuse",
  "unboundWebReuse",
  "checkingAuthReuse",
  "verifiedChromeReuse",
  "verifiedWebReuse",
  "authReuseFailed",
  "chromeAccountMissing",
  "chromeAccountChanged",
  "useConnectionSettings",
  "disconnect",
  "authorizationRequired",
  "authorizationFailed",
  "authorizationUnavailable",
  "accountChangeInProgress",
  "authorizationExpired",
  "authorizationCancelled",
  "authorizationScopeMissing",
  "diagnosticCode",
  "openingGooglePhotos",
  "ready",
  "error",
  "selectFromGooglePhotos",
  "maximumPhotos",
  "openChatGptFirst",
  "developmentBuildNotConfigured",
  "options",
  "connectionHeading",
  "privacyPolicy",
  "privacyPolicyChinese",
  "privacySummary",
  "developerDocumentation",
  "disconnectComplete",
  "reconnectComplete",
  "connectComplete",
  "googlePhotosServiceUnavailable",
  "googlePhotosPermissionDenied",
  "googlePhotosRequestTimedOut",
  "pickerOpeningFailed",
  "pickerPageRejected",
  "pickerOpeningInterrupted",
  "browserAuthorizationUnsupported",
  "addingPhotos",
  "photosAdded",
  "photosHandedOff",
  "extensionUpdatedReload",
  "videoDownloadPermissionMissing",
  "videoDownloadNetworkFailed",
  "compatibilityWarnings",
  "beforeConnect",
  "noticeTitle",
  "noticeScope",
  "noticeAccount",
  "noticeTransfer",
  "noticeControl",
  "noticeAccept",
  "cancel",
  "noticeDeclined",
  "reviewExpired",
  "reviewPending",
  "reviewTitle",
  "reviewCount",
  "reviewText",
  "reviewRule",
  "reviewCheck",
  "reviewHelp",
  "reviewAction",
  "reviewWarning",
  "privacyHelp",
  "grantLink",
  "filesLink",
  "howTo",
  "accountProtection",
  "limitLabel",
  "notConnected"
] as const

export type MessageKey = (typeof requiredMessageKeys)[number]

const englishFallbacks: Record<MessageKey, string> = {
  "extensionName": "YuanPick",
  "extensionDescription": "Pick photos and videos from Google Photos, then review and attach them to a ChatGPT draft without saving local copies.",
  "appTitle": "YuanPick",
  "appSubtitle": "Photo & video attachments",
  "checkingConnection": "Checking Google Photos connection…",
  "checkingGooglePhotosAccess": "Google account authorized. Verifying Google Photos Picker access…",
  "connected": "Connected",
  "connectedDetail": "Google account authorized",
  "pickerReadyDetail": "Google Photos Picker verified and ready",
  "connectGooglePhotos": "Connect Google Photos",
  "reconnect": "Reconnect",
  "chooseAnotherAccount": "Choose another Google account",
  "reconnectChromeAccount": "Reconnect current Chrome account",
  "connectedAccount": "Account: $1",
  "selectedGoogleAccount": "Using the account selected in the official Google sign-in window.",
  "currentChromeAccount": "Using Chrome profile account: $1",
  "currentChromeAccountUnknown": "Using the current Chrome profile Google account.",
  "useChromeAccount": "Use current Chrome account (automatic renewal)",
  "checkAuthReuse": "Check authorization reuse",
  "unboundWebReuse": "Selected Google account · The current token worked. The account identifier for renewal after expiry is still unconfirmed.",
  "checkingAuthReuse": "Checking silent access with Google Photos…",
  "verifiedChromeReuse": "Chrome account · Google Photos created, reread and deleted a test session without a sign-in request.",
  "verifiedWebReuse": "Selected Google account · Google Photos created, reread and deleted a test session without a sign-in request.",
  "authReuseFailed": "Silent authorization check failed. $1",
  "chromeAccountMissing": "Sign in to Chrome to use its account, or choose a Google account in Connection and privacy.",
  "chromeAccountChanged": "The connected Chrome account has changed or signed out. Sign back into that profile or choose an account in Connection and privacy.",
  "useConnectionSettings": "Open Connection and privacy to change how the extension connects.",
  "disconnect": "Disconnect Google Photos",
  "authorizationRequired": "Connect your Google account to use Google Photos.",
  "authorizationFailed": "Google Photos authorization failed. Please try connecting again.",
  "authorizationUnavailable": "Google sign-in is temporarily unavailable. Check your connection and try again.",
  "accountChangeInProgress": "The Google account connection is changing. Try again when it finishes.",
  "authorizationExpired": "Google Photos authorization expired. Please reconnect your Google account.",
  "authorizationCancelled": "Google Photos connection was cancelled.",
  "authorizationScopeMissing": "Google Photos permission was not granted. Reconnect and allow the requested Google Photos access.",
  "diagnosticCode": "Diagnostic code: $1",
  "openingGooglePhotos": "Opening Google Photos…",
  "ready": "Ready",
  "error": "Error",
  "selectFromGooglePhotos": "Select from Google Photos",
  "maximumPhotos": "Maximum media items",
  "openChatGptFirst": "Open ChatGPT in the active tab first.",
  "developmentBuildNotConfigured": "Google connection is unavailable in this unconfigured build.",
  "options": "Connection and privacy",
  "connectionHeading": "Google Photos connection",
  "privacyPolicy": "Privacy Policy",
  "privacyPolicyChinese": "Privacy Policy (Simplified Chinese)",
  "privacySummary": "Each batch requires confirmation before ChatGPT receives it. Uploads may start before you send a message.",
  "developerDocumentation": "Developer documentation",
  "disconnectComplete": "Disconnected on this device. Review access in your Google Account.",
  "reconnectComplete": "Google Photos was reconnected.",
  "connectComplete": "Google Photos is connected.",
  "googlePhotosServiceUnavailable": "Google Photos is temporarily unavailable. Please try again.",
  "googlePhotosPermissionDenied": "Google Photos Picker access was rejected (403). Reconnect; if it persists, the extension OAuth/API configuration must be fixed by the maintainer.",
  "googlePhotosRequestTimedOut": "Google Photos did not respond in time. Check your connection and try again.",
  "pickerOpeningFailed": "Google Photos could not be opened. Please try again.",
  "pickerPageRejected": "Google Photos also rejected a fresh link. In this Chrome profile, open Google Photos with the account connected to the extension, then click the photo icon in this chat again.",
  "pickerOpeningInterrupted": "The previous Picker start was interrupted. Click Google Photos to try again.",
  "browserAuthorizationUnsupported": "This browser does not support Chrome Google authorization for extensions. Use Google Chrome, or wait for an Edge-compatible OAuth build.",
  "addingPhotos": "Adding images or videos…",
  "photosAdded": "$1 media file(s) added to ChatGPT.",
  "photosHandedOff": "$1 media file(s) handed to ChatGPT. Check the attachment area.",
  "extensionUpdatedReload": "The extension was updated. Save any unsent draft, then refresh this ChatGPT page and try again.",
  "videoDownloadPermissionMissing": "Video download permission is not active. Reload the extension and accept its video host permission if Chrome asks. (VIDEO_PERMISSION_MISSING)",
  "videoDownloadNetworkFailed": "Google video download failed. Check that your network can reach googlevideo.com and try again. (VIDEO_NETWORK_ERROR)",
  "compatibilityWarnings": "$1 compatibility warning(s) are available in the extension popup.",
  "beforeConnect": "Review how sharing works before connecting your Google account.",
  "noticeTitle": "Before you connect",
  "noticeScope": "Google Photos Picker lets YuanPick read only photos and videos you choose, including names and metadata. The developer cannot browse your library.",
  "noticeAccount": "To reconnect the same account, YuanPick checks your Google account ID (OpenID for web sign-in) and can show your Chrome profile email. It saves the ID and your choice on this device.",
  "noticeTransfer": "Files are handled in browser memory. After you approve each selection, ChatGPT receives the files and may upload them before you send a message. OpenAI may use personal chats for training.",
  "noticeControl": "No developer collection server. Google and OpenAI process data under their own privacy policies. Disconnect anytime in YuanPick.",
  "noticeAccept": "Agree and continue",
  "cancel": "Cancel",
  "noticeDeclined": "Cancelled. No new access was requested.",
  "reviewExpired": "This request is no longer active. Return to the original tab and try again.",
  "reviewPending": "Review the request in the YuanPick window.",
  "reviewTitle": "Attach to ChatGPT?",
  "reviewCount": "Selected files · $1",
  "reviewText": "ChatGPT may upload files and embedded metadata immediately, even if you never send the message. YuanPick cannot verify your settings or recall files.",
  "reviewRule": "Use a private conversation in a workspace that excludes training, or a new chat after turning off “Improve the model for everyone”. Keep training off. Do not send feedback, use third-party actions or share this conversation.",
  "reviewCheck": "I verified this destination excludes model training and will keep these files out of training and feedback.",
  "reviewHelp": "Check data controls",
  "reviewAction": "Attach files",
  "reviewWarning": "Unsure? Cancel to keep these files out of ChatGPT.",
  "privacyHelp": "Disconnecting clears local access. To remove a grant or files already shared, use the controls below.",
  "grantLink": "Manage Google access",
  "filesLink": "Manage ChatGPT files",
  "howTo": "Open a private chat, select the YuanPick icon above the message box, then choose files in Google Photos.",
  "accountProtection": "Sharing controls",
  "limitLabel": "Up to 20 MiB per image, 100 MiB per video and 200 MiB per batch. ChatGPT may apply other limits or decline videos.",
  "notConnected": "Not connected"
}

function fallbackWithSubstitutions(
  fallback: string,
  substitutions?: string | string[],
): string {
  const values = Array.isArray(substitutions)
    ? substitutions
    : substitutions === undefined
      ? []
      : [substitutions]
  return fallback.replace(/\$(\d+)/g, (match, index: string) => {
    return values[Number(index) - 1] ?? match
  })
}

export function message(
  key: MessageKey,
  substitutions?: string | string[],
): string {
  try {
    const translated = chrome.i18n.getMessage(key, substitutions)
    if (translated) return translated
  } catch {
    // Unit tests and non-extension previews use the English fallback.
  }
  return fallbackWithSubstitutions(englishFallbacks[key], substitutions)
}

export function localizeDocument(root: ParentNode = document): void {
  try {
    const language = chrome.i18n.getUILanguage()
    document.documentElement.lang = language.startsWith('zh') ? 'zh-CN' : 'en'
  } catch {
    document.documentElement.lang = 'en'
  }
  if (document.documentElement.lang === 'zh-CN') {
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href="privacy/index.html"]')) link.hash = 'zh'
  }
  document.title = message('extensionName')

  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = element.dataset.i18n as MessageKey | undefined
    if (key) element.textContent = message(key)
  }
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-aria-label]')) {
    const key = element.dataset.i18nAriaLabel as MessageKey | undefined
    if (key) element.setAttribute('aria-label', message(key))
  }
}
