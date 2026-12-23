import { errorMessage } from './shared/errors'
import { localizeDocument, message } from './shared/i18n'
import type {
  GoogleAuthState,
  RuntimeRequest,
  RuntimeResponse,
} from './shared/types'

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error('Options HTML is incomplete: ' + selector)
  return element
}

localizeDocument()

const status = required<HTMLElement>('#status')
const connectionDot = required<HTMLSpanElement>('#connection-dot')
const connectionStatus = required<HTMLElement>('#connection-status')
const connectionDetail = required<HTMLParagraphElement>('#connection-detail')
const connect = required<HTMLButtonElement>('#connect')
const reconnect = required<HTMLButtonElement>('#reconnect')
const useChromeAccount = required<HTMLButtonElement>('#use-chrome-account')
const checkAuthReuse = required<HTMLButtonElement>('#check-auth-reuse')
const disconnect = required<HTMLButtonElement>('#disconnect')
let browserAuthorizationSupported = true
let canSwitchAccount = true

function sendRequest(request: RuntimeRequest): Promise<RuntimeResponse> {
  return chrome.runtime.sendMessage(request) as Promise<RuntimeResponse>
}

function setStatus(
  text: string,
  kind: 'info' | 'success' | 'error' = 'info',
): void {
  status.textContent = text
  status.className = 'status' + (kind === 'info' ? '' : ' ' + kind)
}

function authDetail(state: GoogleAuthState): string {
  const account = state.accountEmail
    ? message(
        state.accountSelection === 'google-chooser'
          ? 'connectedAccount'
          : 'currentChromeAccount',
        state.accountEmail,
      )
    : state.accountSelection === 'google-chooser' && state.authorized
      ? message('selectedGoogleAccount') + (state.accountSuffix ? ' · ••••' + state.accountSuffix : '')
      : state.authorized
        ? message('currentChromeAccountUnknown')
        : ''
  const detail = state.diagnosticCode
    ? state.message + '\n' + message('diagnosticCode', state.diagnosticCode)
    : state.message
  return account ? account + '\n' + detail : detail
}

function renderAuthState(state: GoogleAuthState): void {
  browserAuthorizationSupported = state.reason !== 'unsupported'
  canSwitchAccount = browserAuthorizationSupported || state.canChooseProvider === true
  connectionDot.className = 'connection-dot ' + state.status
  connect.hidden = state.authorized
  checkAuthReuse.hidden = !state.authorized && !state.canChooseProvider
  reconnect.hidden = !state.authorized && !state.hasSavedConnection
  disconnect.hidden = reconnect.hidden && !state.noticeAccepted
  useChromeAccount.hidden = !state.canChooseProvider || (state.accountSelection === 'chrome-profile' && state.authorized)
  reconnect.textContent = message(
    state.canChooseProvider || state.accountSelection === 'google-chooser'
      ? 'chooseAnotherAccount'
      : 'reconnectChromeAccount',
  )
  if (state.connected) {
    connectionStatus.textContent = message('connected')
    connectionDetail.textContent = authDetail(state)
    setStatus(message('ready'), 'success')
  } else if (state.status === 'checking') {
    connectionStatus.textContent = message('checkingConnection')
    connectionDetail.textContent = authDetail(state)
    setStatus(message('checkingGooglePhotosAccess'))
  } else if (state.status === 'error') {
    connectionStatus.textContent = message('error')
    connectionDetail.textContent = authDetail(state)
    setStatus(authDetail(state), 'error')
  } else {
    connectionStatus.textContent = message('notConnected')
    connectionDetail.textContent = state.message
    setStatus('')
  }
  setBusy(false)
}

function setBusy(busy: boolean): void {
  connect.disabled = busy || !browserAuthorizationSupported
  reconnect.disabled = busy || !canSwitchAccount
  useChromeAccount.disabled = busy
  checkAuthReuse.disabled = busy
  disconnect.disabled = busy
}

async function runConnection(force: boolean, provider?: 'chrome-profile'): Promise<void> {
  setBusy(true)
  setStatus(message('checkingConnection'))
  try {
    const response = await sendRequest({ type: 'CONNECT_AUTH', force, provider })
    if (!response.ok || !response.authState) {
      throw new Error(response.ok ? message('authorizationFailed') : response.error)
    }
    renderAuthState(response.authState)
    if (response.authState.connected) {
      setStatus(
        force ? message('reconnectComplete') : message('connectComplete'),
        'success',
      )
    } else {
      setStatus(authDetail(response.authState), 'error')
    }
  } catch (error) {
    const state = await sendRequest({ type: 'GET_AUTH_STATE' }).catch(() => undefined)
    if (state?.ok && state.authState) renderAuthState(state.authState)
    setStatus(errorMessage(error), 'error')
  } finally {
    setBusy(false)
  }
}

checkAuthReuse.addEventListener('click', async () => {
  setBusy(true)
  const version = 'v' + chrome.runtime.getManifest().version + ' · '
  setStatus(message('checkingAuthReuse'))
  try {
    const response = await sendRequest({ type: 'CHECK_AUTH_REUSE' })
    if (!response.ok || !response.verifiedProvider) {
      throw new Error(response.ok ? message('authorizationFailed') : response.error)
    }
    const detail = response.verifiedProvider === 'chrome-profile' ? 'verifiedChromeReuse'
      : response.webAccountUnbound ? 'unboundWebReuse' : 'verifiedWebReuse'
    setStatus(version + message(detail), response.webAccountUnbound ? 'info' : 'success')
  } catch (error) {
    setStatus(version + message('authReuseFailed', errorMessage(error)), 'error')
  } finally {
    setBusy(false)
  }
})

connect.addEventListener('click', () => void runConnection(false))
reconnect.addEventListener('click', () => void runConnection(true))
useChromeAccount.addEventListener('click', () => void runConnection(true, 'chrome-profile'))
disconnect.addEventListener('click', () => {
  void (async () => {
    setBusy(true)
    try {
      const response = await sendRequest({ type: 'DISCONNECT_AUTH' })
      if (!response.ok || !response.authState) {
        throw new Error(response.ok ? message('authorizationFailed') : response.error)
      }
      renderAuthState(response.authState)
      setStatus(message('disconnectComplete'), 'success')
    } catch (error) {
      setStatus(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  })()
})

void (async () => {
  setBusy(true)
  try {
    let response = await sendRequest({ type: 'GET_AUTH_STATE' })
    if (!response.ok || !response.authState) {
      throw new Error(response.ok ? message('authorizationFailed') : response.error)
    }
    renderAuthState(response.authState)
    if (response.authState.status === 'checking') {
      setBusy(true)
      await sendRequest({ type: 'WARM_PICKER' })
      response = await sendRequest({ type: 'GET_AUTH_STATE' })
      if (!response.ok || !response.authState) {
        throw new Error(
          response.ok ? message('authorizationFailed') : response.error,
        )
      }
      renderAuthState(response.authState)
    }
  } catch (error) {
    setStatus(errorMessage(error), 'error')
  } finally {
    setBusy(false)
  }
})()
