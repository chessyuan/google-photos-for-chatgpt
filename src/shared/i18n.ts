export const requiredMessageKeys = [
  'extensionName',
  'extensionDescription',
  'appTitle',
  'appSubtitle',
  'checkingConnection',
  'checkingGooglePhotosAccess',
  'connected',
  'connectedDetail',
  'pickerReadyDetail',
  'connectGooglePhotos',
  'reconnect',
  'chooseAnotherAccount',
  'reconnectChromeAccount',
  'useChromeAccount',
  'checkAuthReuse',
  'checkingAuthReuse',
  'verifiedChromeReuse',
  'verifiedWebReuse',
  'unboundWebReuse',
  'authReuseFailed',
  'chromeAccountMissing',
  'chromeAccountChanged',
  'useConnectionSettings',
  'connectedAccount',
  'selectedGoogleAccount',
  'currentChromeAccount',
  'currentChromeAccountUnknown',
  'disconnect',
  'authorizationRequired',
  'authorizationFailed',
  'authorizationUnavailable',
  'accountChangeInProgress',
  'authorizationExpired',
  'authorizationCancelled',
  'authorizationScopeMissing',
  'diagnosticCode',
  'openingGooglePhotos',
  'ready',
  'error',
  'selectFromGooglePhotos',
  'maximumPhotos',
  'openChatGptFirst',
  'developmentBuildNotConfigured',
  'developerTests',
  'phaseOne',
  'phaseTwo',
  'options',
  'connectionHeading',
  'privacyPolicy',
  'privacyPolicyChinese',
  'privacySummary',
  'developerDocumentation',
  'disconnectComplete',
  'reconnectComplete',
  'connectComplete',
  'googlePhotosServiceUnavailable',
  'googlePhotosPermissionDenied',
  'googlePhotosRequestTimedOut',
  'pickerOpeningFailed',
  'pickerOpeningInterrupted',
  'pickerPageRejected',
  'browserAuthorizationUnsupported',
  'addingPhotos',
  'photosAdded',
  'photosHandedOff',
  'extensionUpdatedReload',
  'videoDownloadPermissionMissing',
  'videoDownloadNetworkFailed',
  'compatibilityWarnings',
] as const

export type MessageKey = (typeof requiredMessageKeys)[number]

const englishFallbacks: Record<MessageKey, string> = {
  extensionName: 'Google Photos for ChatGPT',
  extensionDescription:
    'Select photos with the official Google Photos Picker and attach them to ChatGPT.',
  appTitle: 'Google Photos',
  appSubtitle: 'for ChatGPT',
  checkingConnection: 'Checking Google Photos connection…',
  checkingGooglePhotosAccess:
    'Google account authorized. Verifying Google Photos Picker access…',
  connected: 'Connected',
  connectedDetail: 'Google account authorized',
  pickerReadyDetail: 'Google Photos Picker verified and ready',
  connectGooglePhotos: 'Connect Google Photos',
  reconnect: 'Reconnect',
  chooseAnotherAccount: 'Choose another Google account',
  reconnectChromeAccount: 'Reconnect current Chrome account',
  useChromeAccount: 'Use current Chrome account (automatic renewal)',
  checkAuthReuse: 'Check authorization reuse',
  checkingAuthReuse: 'Checking silent access with Google Photos…',
  verifiedChromeReuse: 'Chrome account · Google Photos created, reread and deleted a test session without a sign-in request.',
  verifiedWebReuse: 'Selected Google account · Google Photos created, reread and deleted a test session without a sign-in request.',
  unboundWebReuse: 'Selected Google account · The current token worked. The account identifier for renewal after expiry is still unconfirmed.',
  authReuseFailed: 'Silent authorization check failed. $1',
  chromeAccountMissing: 'Sign in to Chrome to use its account, or choose a Google account in Connection and privacy.',
  chromeAccountChanged: 'The connected Chrome account has changed or signed out. Sign back into that profile or choose an account in Connection and privacy.',
  useConnectionSettings: 'Open Connection and privacy to change how the extension connects.',
  connectedAccount: 'Account: $1',
  selectedGoogleAccount:
    'Using the account selected in the official Google sign-in window.',
  currentChromeAccount: 'Using Chrome profile account: $1',
  currentChromeAccountUnknown:
    'Using the current Chrome profile Google account.',
  disconnect: 'Disconnect Google Photos',
  authorizationRequired: 'Connect your Google account to use Google Photos.',
  authorizationFailed:
    'Google Photos authorization failed. Please try connecting again.',
  authorizationUnavailable: 'Google sign-in is temporarily unavailable. Check your connection and try again.',
  accountChangeInProgress: 'The Google account connection is changing. Try again when it finishes.',
  authorizationExpired:
    'Google Photos authorization expired. Please reconnect your Google account.',
  authorizationCancelled: 'Google Photos connection was cancelled.',
  authorizationScopeMissing:
    'Google Photos permission was not granted. Reconnect and allow the requested Google Photos access.',
  diagnosticCode: 'Diagnostic code: $1',
  openingGooglePhotos: 'Opening Google Photos…',
  ready: 'Ready',
  error: 'Error',
  selectFromGooglePhotos: 'Select from Google Photos',
  maximumPhotos: 'Maximum media items',
  openChatGptFirst: 'Open ChatGPT in the active tab first.',
  developmentBuildNotConfigured:
    'This development build is not configured for Google Photos. See the developer documentation.',
  developerTests: 'Developer tests',
  phaseOne: 'Open Phase 1 test page',
  phaseTwo: 'Run Phase 2 ChatGPT test',
  options: 'Connection and privacy',
  connectionHeading: 'Google Photos connection',
  privacyPolicy: 'Privacy Policy',
  privacyPolicyChinese: '隐私政策（简体中文）',
  privacySummary:
    'Authorization is handled by Chrome and Google Identity. Selected photos are processed in browser memory. The extension has no custom backend, analytics, or telemetry.',
  developerDocumentation: 'Developer documentation',
  disconnectComplete: 'Google Photos is disconnected.',
  reconnectComplete: 'Google Photos was reconnected.',
  connectComplete: 'Google Photos is connected.',
  googlePhotosServiceUnavailable:
    'Google Photos is temporarily unavailable. Please try again.',
  googlePhotosPermissionDenied:
    'Google Photos Picker access was rejected (403). Reconnect; if it persists, the extension OAuth/API configuration must be fixed by the maintainer.',
  googlePhotosRequestTimedOut:
    'Google Photos did not respond in time. Check your connection and try again.',
  pickerOpeningFailed:
    'Google Photos could not be opened. Please try again.',
  pickerPageRejected:
    'Google Photos also rejected a fresh link. In this Chrome profile, open Google Photos with the account connected to the extension, then click the photo icon in this chat again.',
  pickerOpeningInterrupted:
    'The previous Picker start was interrupted. Click Google Photos to try again.',
  browserAuthorizationUnsupported:
    'This browser does not support Chrome Google authorization for extensions. Use Google Chrome, or wait for an Edge-compatible OAuth build.',
  addingPhotos: 'Adding images or videos…',
  photosAdded: '$1 media file(s) added to ChatGPT.',
  photosHandedOff: '$1 media file(s) handed to ChatGPT. Check the attachment area.',
  extensionUpdatedReload: 'The extension was updated. Save any unsent draft, then refresh this ChatGPT page and try again.',
  videoDownloadPermissionMissing: 'Video download permission is not active. Reload the extension and accept its video host permission if Chrome asks. (VIDEO_PERMISSION_MISSING)',
  videoDownloadNetworkFailed: 'Google video download failed. Check that your network can reach googlevideo.com and try again. (VIDEO_NETWORK_ERROR)',
  compatibilityWarnings: '$1 compatibility warning(s) are available in the extension popup.',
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
