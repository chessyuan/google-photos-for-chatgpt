import { clearBindingKey, openBinding, sealBinding } from './account-binding'
import {
  AUTH_DISCONNECTED_STORAGE_KEY,
  OAUTH_PLACEHOLDER_PREFIX,
  PICKER_SCOPE,
  WEB_OAUTH_STORAGE_KEY,
} from '../shared/constants'
import { ApiError, UserFacingError } from '../shared/errors'
import { message } from '../shared/i18n'
import type { GoogleAuthState } from '../shared/types'
import {
  clearGooglePhotosReadiness,
  readGooglePhotosReadiness,
} from './google-photos-readiness'

export type GoogleAuthErrorCode =
  | 'required'
  | 'cancelled'
  | 'expired'
  | 'scope'
  | 'unavailable'
  | 'failed'
  | 'unsupported'
  | 'configuration'

export class GoogleAuthError extends UserFacingError {
  readonly code: GoogleAuthErrorCode
  readonly technicalDetail?: string

  constructor(
    code: GoogleAuthErrorCode,
    publicMessage: string,
    technicalDetail?: string,
  ) {
    super(publicMessage)
    this.name = 'GoogleAuthError'
    this.code = code
    this.technicalDetail = technicalDetail
  }
}

export function getManifestClientId(): string {
  const manifest = chrome.runtime.getManifest()
  const oauth2 = manifest.oauth2 as { client_id?: string } | undefined
  return oauth2?.client_id?.trim() ?? ''
}

export function isChromeClientConfigured(): boolean {
  const clientId = getManifestClientId()
  return clientId.endsWith('.apps.googleusercontent.com') &&
    !clientId.startsWith(OAUTH_PLACEHOLDER_PREFIX)
}

export function isOAuthConfigured(): boolean {
  const expected = (globalThis as typeof globalThis & { __YUANPICK_ITEM_ID__?: string }).__YUANPICK_ITEM_ID__
  if (expected && chrome.runtime.id !== expected) return false
  return isChromeClientConfigured() || isGoogleAccountChooserConfigured()
}

function sanitizeTechnicalDetail(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  return detail
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/ya29\.[A-Za-z0-9._~-]+/gi, '[redacted-token]')
    .slice(0, 500)
}

export function classifyIdentityError(
  error: unknown,
  interactive: boolean,
): GoogleAuthErrorCode {
  const detail = sanitizeTechnicalDetail(error)
  if (/api is not supported on microsoft edge|identity\.getauthtoken.*not supported/i.test(detail)) {
    return 'unsupported'
  }
  if (/timed? ?out|network|could not be loaded|failed to fetch|connection failed|temporarily[_ ]unavailable|server[_ ]error/i.test(detail)) {
    return 'unavailable'
  }
  if (/cancel|closed|denied|not granted|user rejected|user did not approve/i.test(detail)) {
    return interactive ? 'cancelled' : 'required'
  }
  if (/invalid[_ ]grant|expired|invalid[_ ](?:token|credentials)|token has been revoked|unauthenticated/i.test(detail)) {
    return 'expired'
  }
  if (/bad client id|invalid[_ ]client|unauthorized_client/i.test(detail)) return 'configuration'
  if (!interactive && /no token|not signed in|interaction|login[_ ]required|consent[_ ]required|account[_ ]selection[_ ]required/i.test(detail)) {
    return 'required'
  }
  return 'failed'
}

function publicMessage(code: GoogleAuthErrorCode): string {
  switch (code) {
    case 'required':
      return message('authorizationRequired')
    case 'cancelled':
      return message('authorizationCancelled')
    case 'expired':
      return message('authorizationExpired')
    case 'scope':
      return message('authorizationScopeMissing')
    case 'failed':
      return message('authorizationFailed')
    case 'unavailable':
      return message('authorizationUnavailable')
    case 'configuration':
      return message('developmentBuildNotConfigured')
    case 'unsupported':
      return message('browserAuthorizationUnsupported')
  }
}

function asGoogleAuthError(
  error: unknown,
  interactive: boolean,
): GoogleAuthError {
  if (error instanceof GoogleAuthError) return error
  const code = classifyIdentityError(error, interactive)
  return new GoogleAuthError(
    code,
    publicMessage(code),
    sanitizeTechnicalDetail(error),
  )
}

export interface GoogleAuthorization {
  token: string
  grantedScopes: string[]
  accountEmail?: string
  accountKey?: string
  hasRenewalHint?: boolean
  accountSuffix?: string
  provider: 'chrome-profile' | 'google-chooser'
}

interface StoredWebAuthorization {
  token: string
  grantedScopes: string[]
  expiresAt: number
  selectedAt: number
  loginHint?: string
  // Optional for credentials saved by older releases.
  nextRenewalAt?: number
  renewalFailure?: RenewalFailure
}

// The original chooser record has no discriminator. Both modes share one
// canonical key so an update cannot select two accounts after a worker restart.
interface ChromeProfileBinding {
  provider: 'chrome-profile'
  accountId: string
}

type SavedConnection = StoredWebAuthorization | ChromeProfileBinding

function isProfileBinding(saved?: SavedConnection): saved is ChromeProfileBinding {
  return !!saved && 'provider' in saved && saved.provider === 'chrome-profile'
}

interface RenewalFailure {
  code: GoogleAuthErrorCode
  retryAt: number
  attempts: number
}

let authorizationGeneration = 0
let silentWebAuthorization: Promise<GoogleAuthorization> | undefined
let interactiveAuthorization: Promise<GoogleAuthorization> | undefined
let connectionStorageQueue: Promise<void> = Promise.resolve()
let restrictedLocalStorage: chrome.storage.StorageArea | undefined
const accountHintLookups = new Map<string, Promise<void>>()
const authorizationRenewalLeadMilliseconds = 5 * 60_000
const authorizationRenewalRetryFloorMilliseconds = 30_000
const maximumRenewalBackoff = 30 * 60_000

function withConnectionStorageLock<T>(operation: () => Promise<T>): Promise<T> {
  const result = connectionStorageQueue.then(operation, operation)
  connectionStorageQueue = result.then(() => undefined, () => undefined)
  return result
}

interface RuntimeWebOAuthConfig {
  __GPFC_GOOGLE_WEB_CLIENT_ID__?: string
}

interface ChromeProfileAccount {
  id: string
  email?: string
}

export function getWebOAuthClientId(): string {
  return (
    (globalThis as typeof globalThis & RuntimeWebOAuthConfig)
      .__GPFC_GOOGLE_WEB_CLIENT_ID__?.trim() ?? ''
  )
}

export function isGoogleAccountChooserConfigured(): boolean {
  const clientId = getWebOAuthClientId()
  return (
    clientId.endsWith('.apps.googleusercontent.com') &&
    !clientId.startsWith(OAUTH_PLACEHOLDER_PREFIX)
  )
}

function normalizeTokenResult(
  result: chrome.identity.GetAuthTokenResult | string,
  account?: ChromeProfileAccount,
): GoogleAuthorization {
  const token = typeof result === 'string' ? result : result?.token
  if (!token) {
    throw new GoogleAuthError(
      'required',
      publicMessage('required'),
      'Chrome Identity returned no access token.',
    )
  }
  const grantedScopes =
    typeof result === 'string' ? undefined : result.grantedScopes
  if (grantedScopes && !grantedScopes.includes(PICKER_SCOPE)) {
    throw new GoogleAuthError(
      'scope',
      publicMessage('scope'),
      'Chrome Identity did not grant the required Picker scope.',
    )
  }
  return {
    token,
    // Chrome can omit this field. Only the Picker API can establish access then.
    grantedScopes: grantedScopes ? [...grantedScopes] : [],
    accountEmail: account?.email,
    accountKey: account?.id ? 'chrome:' + account.id : undefined,
    provider: 'chrome-profile',
  }
}

async function getChromeProfileAccount(): Promise<
  ChromeProfileAccount | undefined
> {
  if (typeof chrome.identity.getProfileUserInfo !== 'function') return undefined
  try {
    const profile = await chrome.identity.getProfileUserInfo({
      accountStatus: 'ANY',
    })
    if (!profile.id) return undefined
    return { id: profile.id, email: profile.email || undefined }
  } catch {
    return undefined
  }
}

export async function requireChromeProfile(expectedId?: string): Promise<ChromeProfileAccount> {
  const account = await getChromeProfileAccount()
  if (!account || (expectedId && account.id !== expectedId)) {
    throw new GoogleAuthError('required', message(expectedId ? 'chromeAccountChanged' : 'chromeAccountMissing'))
  }
  return account
}

async function readConnectionCopy(area: chrome.storage.StorageArea): Promise<SavedConnection | undefined> {
  const values = await area.get(WEB_OAUTH_STORAGE_KEY)
  const value: unknown = values[WEB_OAUTH_STORAGE_KEY]
  if (value && area === chrome.storage.local) return await openBinding(value) as SavedConnection
  return value as SavedConnection | undefined
}

async function restrictLocalStorage(): Promise<void> {
  const area = chrome.storage.local
  if (restrictedLocalStorage === area) return
  await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  restrictedLocalStorage = area
}

// The browser manages native grants. Web bearer tokens live exclusively in
// storage.session. Persist an allowlisted account binding for prompt=none,
// never a copy of the authorization object or an email.
function bindingOnly(saved: SavedConnection) {
  if (isProfileBinding(saved)) return { provider: saved.provider, accountId: saved.accountId }
  return {
    loginHint: saved.loginHint, selectedAt: saved.selectedAt,
    grantedScopes: saved.grantedScopes.filter(scope => scope === PICKER_SCOPE || scope === 'openid'),
    expiresAt: 0,
  }
}

async function currentConnection(): Promise<SavedConnection | undefined> {
  const persisted = await readConnectionCopy(chrome.storage.local)
  if (isProfileBinding(persisted)) return persisted
  const memory = await readConnectionCopy(chrome.storage.session)
  if (memory && !isProfileBinding(memory) && (!persisted || memory.selectedAt === persisted.selectedAt)) return memory
  if (persisted) return { ...persisted, token: '', expiresAt: 0 }
  return undefined
}

async function readSavedConnection(): Promise<SavedConnection | undefined> {
  return withConnectionStorageLock(async () => {
    await restrictLocalStorage()
    return currentConnection()
  })
}

async function readStoredWebAuthorization(): Promise<StoredWebAuthorization | undefined> {
  const saved = await readSavedConnection()
  return isProfileBinding(saved) ? undefined : saved
}

async function storeConnection(stored: SavedConnection): Promise<void> {
  await restrictLocalStorage()
  if (isProfileBinding(stored)) {
    await chrome.storage.local.set({ [WEB_OAUTH_STORAGE_KEY]: await sealBinding(bindingOnly(stored)) })
    await chrome.storage.session.remove(WEB_OAUTH_STORAGE_KEY)
    return
  }
  // A quota failure must never spill a bearer token to disk.
  const previous = await readConnectionCopy(chrome.storage.session)
  await chrome.storage.session.set({ [WEB_OAUTH_STORAGE_KEY]: stored })
  try {
    await chrome.storage.local.set({ [WEB_OAUTH_STORAGE_KEY]: await sealBinding(bindingOnly(stored)) })
  } catch (error) {
    if (previous) await chrome.storage.session.set({ [WEB_OAUTH_STORAGE_KEY]: previous })
    else await chrome.storage.session.remove(WEB_OAUTH_STORAGE_KEY)
    throw error
  }
}

// A late account lookup, network error or 401 belongs to the credential
// that started it. Never overwrite a newer credential or recreate a login.
async function updateCurrentWebAuthorization(
  expected: StoredWebAuthorization,
  generation: number,
  changes: Partial<StoredWebAuthorization>,
): Promise<boolean> {
  return withConnectionStorageLock(async () => {
    if (generation !== authorizationGeneration) return false
    const current = await currentConnection()
    if (!current || isProfileBinding(current) || current.token !== expected.token || current.selectedAt !== expected.selectedAt ||
      current.expiresAt !== expected.expiresAt || generation !== authorizationGeneration) return false
    await storeConnection({ ...current, ...changes })
    return generation === authorizationGeneration
  })
}

async function writeConnection(
  stored: SavedConnection,
  generation = authorizationGeneration,
  connect = false,
): Promise<void> {
  await withConnectionStorageLock(async () => {
    checkGeneration(generation)
    await storeConnection(stored)
    checkGeneration(generation)
    if (connect) await setExplicitDisconnect(false)
  })
}

async function clearSavedConnection(token?: string): Promise<void> {
  await withConnectionStorageLock(async () => {
    if (token) {
      const current = await currentConnection()
      if (isProfileBinding(current) || current?.token !== token) return
    }
    await chrome.storage.session.remove(WEB_OAUTH_STORAGE_KEY)
    await chrome.storage.local.remove(WEB_OAUTH_STORAGE_KEY)
    await clearBindingKey()
  })
}

async function getStoredWebAuthorization(stored: StoredWebAuthorization | undefined, userAction: boolean): Promise<GoogleAuthorization> {
  if (!stored || interactiveAuthorization) {
    throw new GoogleAuthError('required', publicMessage('required'))
  }
  if (stored.token && stored.expiresAt > Date.now() + 30_000) {
    const authorization = normalizeWebAuthorization(stored)
    if (!stored.loginHint) void recoverAccountHint(stored)
    return authorization
  }
  if (!stored.loginHint) {
    throw new GoogleAuthError('expired', publicMessage('expired'))
  }
  const failure = stored.renewalFailure
  if (failure && failure.retryAt > Date.now() && !(userAction && failure.code === 'unavailable')) {
    throw new GoogleAuthError(failure.code, publicMessage(failure.code))
  }
  return renewWebAuthorization(stored)
}

async function recordRenewalFailure(stored: StoredWebAuthorization, generation: number, code: GoogleAuthErrorCode): Promise<void> {
  const now = Date.now()
  const attempts = Math.min((stored.renewalFailure?.attempts ?? 0) + 1, 6)
  const delay = Math.min(60_000 * 2 ** (attempts - 1), maximumRenewalBackoff)
  const retryAt = code === 'unavailable' ? now + delay : Math.max(now + 60_000, stored.expiresAt + 1000)
  await updateCurrentWebAuthorization(stored, generation, { renewalFailure: { code, attempts, retryAt } })
}

function recoverAccountHint(stored: StoredWebAuthorization): Promise<void> {
  if (stored.renewalFailure && stored.renewalFailure.retryAt > Date.now()) return Promise.resolve()
  const existing = accountHintLookups.get(stored.token)
  if (existing) return existing
  const generation = authorizationGeneration
  const lookup = readTokenAccountHint(stored.token, stored.grantedScopes).then(
    async (loginHint) => {
      if (loginHint) await updateCurrentWebAuthorization(stored, generation, { loginHint, renewalFailure: undefined })
      else await recordRenewalFailure(stored, generation, 'expired')
    },
    (error: unknown) => recordRenewalFailure(stored, generation, asGoogleAuthError(error, false).code),
  ).catch(() => undefined).finally(() => { accountHintLookups.delete(stored.token) })
  accountHintLookups.set(stored.token, lookup)
  return lookup
}

function renewWebAuthorization(stored: StoredWebAuthorization): Promise<GoogleAuthorization> {
  if (silentWebAuthorization) return silentWebAuthorization
  const generation = authorizationGeneration
  const renewal = authorizeWithGoogleAccountChooser('silent', stored).catch(async (error: unknown) => {
    const authError = asGoogleAuthError(error, false)
    await recordRenewalFailure(stored, generation, authError.code)
    throw authError
  }).finally(() => {
    if (silentWebAuthorization === renewal) silentWebAuthorization = undefined
  })
  silentWebAuthorization = renewal
  return renewal
}

function nextMaintenanceTime(stored: StoredWebAuthorization): number | undefined {
  const failure = stored.renewalFailure
  if (failure) {
    if (!stored.loginHint && failure.retryAt >= stored.expiresAt - 30_000) return undefined
    if (failure.code !== 'unavailable' && stored.expiresAt <= Date.now()) return undefined
    return failure.retryAt
  }
  if (!stored.loginHint) return undefined
  return stored.nextRenewalAt ?? stored.expiresAt - authorizationRenewalLeadMilliseconds
}

export async function prepareGoogleAuthorization(): Promise<number | undefined> {
  const generation = authorizationGeneration
  if (!isOAuthConfigured() || !isGoogleAccountChooserConfigured() || interactiveAuthorization || await explicitDisconnectRequested()) return undefined
  let stored = await readStoredWebAuthorization()
  if (!stored || generation !== authorizationGeneration) return undefined
  if (stored.token && stored.expiresAt > Date.now() + 30_000 && !stored.loginHint) {
    await recoverAccountHint(stored)
    stored = await readStoredWebAuthorization()
    if (!stored || await explicitDisconnectRequested() || generation !== authorizationGeneration) return undefined
  }
  const due = nextMaintenanceTime(stored)
  if (due === undefined || due > Date.now()) return due
  if (!stored.loginHint) return undefined
  try {
    await renewWebAuthorization(stored)
  } catch {
    // Keep the still-valid token. The recorded failure determines the next alarm.
  }
  const current = await readStoredWebAuthorization()
  if (!current || await explicitDisconnectRequested() || generation !== authorizationGeneration) return undefined
  const next = nextMaintenanceTime(current)
  // A failed storage write can leave an already-due record in place.
  return next === undefined ? undefined : Math.max(next, Date.now() + authorizationRenewalRetryFloorMilliseconds)
}

function normalizeWebAuthorization(
  stored: StoredWebAuthorization,
): GoogleAuthorization {
  if (!stored.grantedScopes.includes(PICKER_SCOPE)) {
    throw new GoogleAuthError(
      'scope',
      publicMessage('scope'),
      'Google OAuth did not grant the required Picker scope.',
    )
  }
  if (!stored.token || stored.expiresAt <= Date.now() + 30_000) {
    throw new GoogleAuthError(
      'expired',
      publicMessage('expired'),
      'The account-chooser access token is missing or expired.',
    )
  }
  return {
    token: stored.token,
    grantedScopes: [...stored.grantedScopes],
    accountKey: 'chooser:' + stored.selectedAt,
    hasRenewalHint: Boolean(stored.loginHint),
    accountSuffix: stored.loginHint?.slice(-4),
    provider: 'google-chooser',
  }
}

function oauthResponseParameters(url: URL): URLSearchParams {
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''))
  if (url.search || ['state', 'access_token', 'scope', 'expires_in', 'error'].some(key => fragment.getAll(key).length > 1)) {
    throw new GoogleAuthError('failed', publicMessage('failed'))
  }
  return fragment
}

async function readTokenAccountHint(token: string, scopes: string[]): Promise<string | undefined> {
  const hasOpenId = scopes.includes('openid')
  let identity: { sub?: string; user_id?: string; aud?: string; audience?: string }
  try {
    // UserInfo is CORS-enabled and receives only the token issued by Google's
    // checked OAuth redirect. Pre-existing Photos-only grants use their original check.
    const endpoint = hasOpenId ? 'https://openidconnect.googleapis.com/v1/userinfo' : 'https://oauth2.googleapis.com/tokeninfo'
    const info = await fetch(endpoint, {
      headers: hasOpenId ? { Authorization: 'Bearer ' + token } : undefined,
      method: hasOpenId ? 'GET' : 'POST',
      body: hasOpenId ? undefined : new URLSearchParams({ access_token: token }),
      signal: AbortSignal.timeout(3000), cache: 'no-store', credentials: 'omit', redirect: 'error',
    })
    if (info.status === 408 || info.status === 429 || info.status >= 500) {
      throw new GoogleAuthError('unavailable', publicMessage('unavailable'))
    }
    if (!info.ok) return undefined
    identity = await info.json()
  } catch {
    throw new GoogleAuthError('unavailable', publicMessage('unavailable'))
  }
  if (!hasOpenId && (identity?.aud ?? identity?.audience) !== getWebOAuthClientId()) return undefined
  const subject = hasOpenId ? identity?.sub : identity?.sub ?? identity?.user_id
  return typeof subject === 'string' && subject.length > 0 && subject.length <= 255 ? subject : undefined
}

async function authorizeWithGoogleAccountChooser(
  mode: 'connect' | 'switch' | 'silent',
  previous?: StoredWebAuthorization,
  expectedSubject = previous?.loginHint,
): Promise<GoogleAuthorization> {
  const interactive = mode !== 'silent'
  const clientId = getWebOAuthClientId()
  if (!isGoogleAccountChooserConfigured()) {
    throw new GoogleAuthError(
      'configuration',
      publicMessage('configuration'),
      'A Web application OAuth Client ID is required for account selection.',
    )
  }

  const redirectUri = chrome.identity.getRedirectURL()
  const generation = authorizationGeneration
  const state = crypto.randomUUID()
  const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authorizationUrl.searchParams.set('client_id', clientId)
  authorizationUrl.searchParams.set('redirect_uri', redirectUri)
  authorizationUrl.searchParams.set('response_type', 'token')
  // Preserve the scope set of already bound connections during silent renewals.
  const webScope = previous?.loginHint && !previous.grantedScopes.includes('openid')
    ? PICKER_SCOPE : PICKER_SCOPE + ' openid'
  authorizationUrl.searchParams.set('scope', webScope)
  if (!interactive) authorizationUrl.searchParams.set('prompt', 'none')
  else if (mode === 'switch') authorizationUrl.searchParams.set('prompt', 'select_account')
  if (expectedSubject) {
    authorizationUrl.searchParams.set('login_hint', expectedSubject)
  }
  authorizationUrl.searchParams.set('include_granted_scopes', 'false')
  authorizationUrl.searchParams.set('state', state)

  let redirectedTo: string | undefined
  try {
    redirectedTo = await chrome.identity.launchWebAuthFlow({
      url: authorizationUrl.toString(),
      interactive,
      ...(!interactive ? {
        abortOnLoadForNonInteractive: false,
        timeoutMsForNonInteractive: 5000,
      } : {}),
    })
  } catch (error) {
    throw asGoogleAuthError(error, interactive)
  }
  if (!redirectedTo) {
    const code = interactive ? 'cancelled' : 'required'
    throw new GoogleAuthError(code, publicMessage(code))
  }

  const resultUrl = new URL(redirectedTo)
  const redirectUrl = new URL(redirectUri)
  if (resultUrl.username || resultUrl.password || resultUrl.origin !== redirectUrl.origin || resultUrl.pathname !== redirectUrl.pathname) {
    throw new GoogleAuthError(
      'failed',
      publicMessage('failed'),
      'Google OAuth returned to an unexpected origin.',
    )
  }
  const response = oauthResponseParameters(resultUrl)
  if (response.get('state') !== state) {
    throw new GoogleAuthError(
      'failed',
      publicMessage('failed'),
      'Google OAuth state verification failed.',
    )
  }
  const oauthError = response.get('error')
  if (oauthError) {
    const code = classifyIdentityError(oauthError, interactive)
    throw new GoogleAuthError(
      code,
      publicMessage(code),
      'Google OAuth error: ' + oauthError,
    )
  }

  const token = response.get('access_token') ?? ''
  const grantedScopes = (response.get('scope') ?? '')
    .split(/\s+/)
    .filter(Boolean)
  const expiresIn = Number(response.get('expires_in'))
  if (!token || !Number.isSafeInteger(expiresIn) || expiresIn <= 0 || expiresIn > 86400) {
    throw new GoogleAuthError(
      'failed',
      publicMessage('failed'),
      'Google OAuth returned an incomplete access token response.',
    )
  }

  const expiresAt = Date.now() + expiresIn * 1000
  const loginHint = expectedSubject ? await readTokenAccountHint(token, grantedScopes) : undefined
  if ((!interactive || expectedSubject) && (!loginHint || loginHint !== expectedSubject)) {
    throw new GoogleAuthError('expired', publicMessage('expired'))
  }
  const stored: StoredWebAuthorization = {
    token,
    grantedScopes,
    expiresAt,
    selectedAt: previous?.selectedAt ?? Date.now(),
    loginHint,
  }
  if (!interactive && expiresAt - authorizationRenewalLeadMilliseconds <= Date.now() + authorizationRenewalRetryFloorMilliseconds) {
    // A short-lived replacement should not trigger an immediate renewal loop.
    stored.nextRenewalAt = expiresAt + 1000
  }
  const authorization = normalizeWebAuthorization(stored)
  if (generation !== authorizationGeneration ||
    (!interactive && await explicitDisconnectRequested())) {
    throw new GoogleAuthError('required', publicMessage('required'))
  }
  if (!interactive && previous) {
    const updated = await updateCurrentWebAuthorization(previous, generation, {
      ...stored, renewalFailure: undefined, nextRenewalAt: stored.nextRenewalAt,
    })
    if (!updated) throw new GoogleAuthError('required', publicMessage('required'))
  } else {
    await writeConnection(stored, generation, interactive)
  }
  if (!loginHint) void recoverAccountHint(stored)
  return authorization
}

async function explicitDisconnectRequested(): Promise<boolean> {
  const stored = await chrome.storage.local.get(AUTH_DISCONNECTED_STORAGE_KEY)
  return stored[AUTH_DISCONNECTED_STORAGE_KEY] === true
}

async function setExplicitDisconnect(disconnected: boolean): Promise<void> {
  if (disconnected) {
    await chrome.storage.local.set({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
  } else {
    await chrome.storage.local.remove(AUTH_DISCONNECTED_STORAGE_KEY)
  }
}

async function requestGoogleAuthorization(
  interactive: boolean,
  userAction = false,
): Promise<GoogleAuthorization> {
  const generation = authorizationGeneration
  if (!isOAuthConfigured()) {
    throw new GoogleAuthError(
      'configuration',
      publicMessage('configuration'),
    )
  }
  try {
    if (!interactive && (interactiveAuthorization || await explicitDisconnectRequested())) {
      throw new GoogleAuthError('required', publicMessage('required'))
    }
    const chooserConfigured = isGoogleAccountChooserConfigured()
    const saved = await readSavedConnection()
    checkGeneration(generation)
    if (chooserConfigured && isProfileBinding(saved) && interactive &&
      (await getChromeProfileAccount())?.id !== saved.accountId) {
      checkGeneration(generation)
      return await authorizeWithGoogleAccountChooser('connect', undefined, saved.accountId)
    }
    if (chooserConfigured && !isProfileBinding(saved)) {
      if (isChromeClientConfigured() && (interactive || (userAction && (!saved || saved.loginHint)))) {
        const account = await getChromeProfileAccount()
        checkGeneration(generation)
        if (account && (!saved || saved.loginHint === account.id)) {
          try {
            return await bindChromeProfile(account.id, generation, interactive)
          } catch (error) {
            checkGeneration(generation)
            // Keep a working web grant if native consent would be needed.
            // A browser without a usable native client can still use web OAuth.
            if ((interactive || !saved) && !nativeClientUnavailable(error)) throw error
          }
        }
      }
      return interactive
        ? await authorizeWithGoogleAccountChooser('connect', saved?.loginHint ? saved : undefined)
        : await getStoredWebAuthorization(saved, userAction)
    }
    let authorization: GoogleAuthorization
    try {
      authorization = await authorizeChromeProfile(interactive, generation, isProfileBinding(saved) ? saved.accountId : undefined)
    } catch (error) {
      if (!chooserConfigured || !nativeClientUnavailable(error)) throw error
      if (!interactive) throw new GoogleAuthError('required', publicMessage('required'))
      checkGeneration(generation)
      return await authorizeWithGoogleAccountChooser('connect', undefined, isProfileBinding(saved) ? saved.accountId : undefined)
    }
    if (interactive) await withConnectionStorageLock(async () => {
      checkGeneration(generation)
      await setExplicitDisconnect(false)
    })
    return authorization
  } catch (error) {
    throw asGoogleAuthError(error, interactive)
  }
}

function checkGeneration(generation: number): void {
  if (generation !== authorizationGeneration) throw new GoogleAuthError('required', publicMessage('required'))
}

async function authorizeChromeProfile(interactive: boolean, generation: number, accountId?: string): Promise<GoogleAuthorization> {
  try {
    if (typeof chrome.identity.getAuthToken !== 'function') throw new GoogleAuthError('unsupported', publicMessage('unsupported'))
    const account = accountId === undefined ? await getChromeProfileAccount() : await requireChromeProfile(accountId)
    checkGeneration(generation)
    const details: chrome.identity.TokenDetails = {
      interactive,
      enableGranularPermissions: true,
      scopes: [PICKER_SCOPE],
    }
    if (account?.id) details.account = { id: account.id }
    const result = await chrome.identity.getAuthToken(details)
    if (generation !== authorizationGeneration && await explicitDisconnectRequested()) {
      const token = typeof result === 'string' ? result : result.token
      if (token) await chrome.identity.removeCachedAuthToken({ token })
    }
    if (accountId !== undefined) await requireChromeProfile(accountId)
    checkGeneration(generation)
    return normalizeTokenResult(result, account)
  } catch (error) {
    throw asGoogleAuthError(error, interactive)
  }
}

function nativeClientUnavailable(error: unknown): boolean {
  return error instanceof GoogleAuthError && (error.code === 'unsupported' || error.code === 'configuration')
}

async function bindChromeProfile(id: string, generation: number, interactive: boolean): Promise<GoogleAuthorization> {
  const authorization = await authorizeChromeProfile(interactive, generation, id)
  await writeConnection({ provider: 'chrome-profile', accountId: id }, generation, true)
  return authorization
}

function startInteractive(operation: (generation: number) => Promise<GoogleAuthorization>): Promise<GoogleAuthorization> {
  const generation = ++authorizationGeneration
  silentWebAuthorization = undefined
  const pending = operation(generation).finally(() => {
    if (interactiveAuthorization === pending) interactiveAuthorization = undefined
  })
  interactiveAuthorization = pending
  return pending
}

export function getGoogleAuthorization(interactive: boolean): Promise<GoogleAuthorization> {
  if (!interactive) return requestGoogleAuthorization(false)
  return interactiveAuthorization ?? startInteractive(() => requestGoogleAuthorization(true))
}

function needsUserAuthorization(error: unknown): boolean {
  return error instanceof GoogleAuthError &&
    (error.code === 'required' || error.code === 'expired' || error.code === 'scope')
}

export async function getAccessToken(interactive: boolean): Promise<string> {
  return (await getGoogleAuthorization(interactive)).token
}

// Settings can exercise the expiry path now. Evicting one Chrome cache entry
// leaves the Google grant intact. A failed web renewal preserves the old token.
export async function checkSilentRenewal(first: GoogleAuthorization): Promise<GoogleAuthorization> {
  const generation = authorizationGeneration
  if (interactiveAuthorization || await explicitDisconnectRequested()) throw new GoogleAuthError('required', publicMessage('required'))
  if (first.provider === 'chrome-profile') {
    checkGeneration(generation)
    await chrome.identity.removeCachedAuthToken({ token: first.token })
    checkGeneration(generation)
    return getGoogleAuthorization(false)
  }
  let saved = await readStoredWebAuthorization()
  if (saved && !saved.loginHint) {
    await recoverAccountHint(saved)
    saved = await readStoredWebAuthorization()
  }
  checkGeneration(generation)
  if (!saved || first.accountKey !== 'chooser:' + saved.selectedAt) {
    throw new GoogleAuthError('required', message('accountChangeInProgress'))
  }
  return saved.loginHint ? renewWebAuthorization(saved) : normalizeWebAuthorization(saved)
}

// One click can encounter a revoked grant either in local identity or at the
// first Picker API request. Give both stages one shared interactive attempt.
export async function authorizePickerClick() {
  const generation = authorizationGeneration
  let prompted = false
  const recover = async (error: unknown): Promise<GoogleAuthorization> => {
    const refusedToken = error instanceof ApiError &&
      (error.status === 401 || (error.status === 403 && error.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'))
    if (prompted || !(refusedToken || needsUserAuthorization(error))) throw error
    prompted = true
    if (interactiveAuthorization) return interactiveAuthorization
    checkGeneration(generation)
    if (refusedToken && error.status === 403) await invalidateRejectedToken(authorization.token, generation)
    checkGeneration(generation)
    return getGoogleAuthorization(true)
  }
  let authorization: GoogleAuthorization
  if (interactiveAuthorization) {
    prompted = true
    authorization = await interactiveAuthorization
    return { authorization, recover }
  }
  try {
    authorization = await requestGoogleAuthorization(false, true)
  } catch (error) {
    authorization = await recover(asGoogleAuthError(error, false))
  }
  return { authorization, recover }
}

export async function getAuthorizationForUserAction(): Promise<GoogleAuthorization> {
  return (await authorizePickerClick()).authorization
}

export async function getAccessTokenForUserAction(): Promise<string> {
  return (await getAuthorizationForUserAction()).token
}

export async function clearAccessToken(token: string): Promise<void> {
  if (isGoogleAccountChooserConfigured() && !isProfileBinding(await readSavedConnection())) {
    await clearSavedConnection(token)
    return
  }
  await chrome.identity.removeCachedAuthToken({ token })
}

async function invalidateRejectedToken(staleToken: string, generation: number): Promise<void> {
  checkGeneration(generation)
  const chooserConfigured = isGoogleAccountChooserConfigured()
  const stored = chooserConfigured ? await readSavedConnection() : undefined
  checkGeneration(generation)
  if (chooserConfigured && !isProfileBinding(stored)) {
    if (stored?.token === staleToken) {
      await updateCurrentWebAuthorization(stored, generation, { token: '', expiresAt: 0, nextRenewalAt: undefined })
    }
  } else {
    await chrome.identity.removeCachedAuthToken({ token: staleToken })
  }
}

async function refreshAccessToken(staleToken: string, interactive: boolean, generation: number): Promise<string> {
  await invalidateRejectedToken(staleToken, generation)
  checkGeneration(generation)
  return interactive ? getAccessTokenForUserAction() : getAccessToken(false)
}

export async function connectGooglePhotos(force = false, provider?: 'chrome-profile'): Promise<void> {
  if (!force) {
    await getAuthorizationForUserAction()
    return
  }
  await startInteractive(async (generation) => {
    if (provider === 'chrome-profile') {
      if (!isChromeClientConfigured()) throw new GoogleAuthError('configuration', publicMessage('configuration'))
      const { id } = await requireChromeProfile()
      try {
        return await bindChromeProfile(id, generation, false)
      } catch (error) {
        if (!needsUserAuthorization(error)) throw error
        checkGeneration(generation)
        return bindChromeProfile(id, generation, true)
      }
    }
    if (isGoogleAccountChooserConfigured()) return authorizeWithGoogleAccountChooser('switch')
    await chrome.identity.clearAllCachedAuthTokens()
    checkGeneration(generation)
    return requestGoogleAuthorization(true)
  })
  await clearGooglePhotosReadiness()
}

export async function disconnectGooglePhotos(): Promise<void> {
  authorizationGeneration += 1
  interactiveAuthorization = undefined
  silentWebAuthorization = undefined
  await setExplicitDisconnect(true)
  // A damaged or unavailable key must not prevent local disconnection.
  const connection = await readSavedConnection().catch(() => undefined)
  let revokeToken: string | undefined
  if (isProfileBinding(connection) && isChromeClientConfigured()) {
    // Only the previously bound Chrome account. Never prompt to revoke.
    try {
      await requireChromeProfile(connection.accountId)
      const grant = await chrome.identity.getAuthToken({ interactive: false, account: { id: connection.accountId }, scopes: [PICKER_SCOPE] })
      revokeToken = typeof grant === 'string' ? grant : grant?.token
    } catch { /* The user can still remove access in their Google Account. */ }
  } else if (!isProfileBinding(connection)) revokeToken = connection?.token
  await clearSavedConnection()
  if (revokeToken) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: revokeToken }), credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(3000),
      })
    } catch {
      // Local disconnect must still succeed if Google's revoke endpoint is offline.
    }
  }
  if (isChromeClientConfigured() && typeof chrome.identity.clearAllCachedAuthTokens === 'function') {
    // Also clear an inactive Chrome grant after switching back to the chooser.
    // Browsers with only web authorization may not implement this operation.
    try {
      await chrome.identity.clearAllCachedAuthTokens()
    } catch (error) {
      if (classifyIdentityError(error, false) !== 'unsupported') throw error
    }
  }
  await clearGooglePhotosReadiness()
  await setExplicitDisconnect(true)
}

export async function clearAllAccessTokens(): Promise<void> {
  await disconnectGooglePhotos()
}

export async function getGoogleAuthState(): Promise<GoogleAuthState> {
  const chooserConfigured = isGoogleAccountChooserConfigured()
  const defaultSelection = chooserConfigured ? 'google-chooser' : 'chrome-profile'
  const canChooseProvider = chooserConfigured && isChromeClientConfigured()
  if (!isOAuthConfigured()) {
    return {
      status: 'error',
      connected: false,
      authorized: false,
      reason: 'failed',
      message: publicMessage('configuration'),
      accountSelection: defaultSelection, canChooseProvider,
    }
  }
  try {
    const authorization = await getGoogleAuthorization(false)
    const account = {
      accountEmail: authorization.accountEmail,
      accountSuffix: authorization.accountSuffix,
      accountKey: authorization.accountKey,
      canChooseProvider,
      accountSelection: authorization.provider,
    }
    const readiness = await readGooglePhotosReadiness()
    const readinessExpiresAt = readiness?.validUntil
      ? Date.parse(readiness.validUntil)
      : Number.NaN
    if (
      readiness?.status === 'ready' &&
      Number.isFinite(readinessExpiresAt) &&
      readinessExpiresAt > Date.now()
    ) {
      return {
        status: 'connected',
        connected: true,
        authorized: true,
        message: readiness.message || message('pickerReadyDetail'),
        ...account,
      }
    }
    if (readiness?.status === 'error') {
      return {
        status: 'error',
        connected: false,
        authorized: true,
        reason: 'api',
        message: readiness.message,
        diagnosticCode: readiness.diagnosticCode,
        ...account,
      }
    }
    return {
      status: 'checking',
      connected: false,
      authorized: true,
      message: message('checkingGooglePhotosAccess'),
      ...account,
    }
  } catch (error) {
    const authError = asGoogleAuthError(error, false)
    const saved = !await explicitDisconnectRequested()
      ? await readSavedConnection().catch(() => undefined)
      : undefined
    const reason: NonNullable<GoogleAuthState['reason']> =
      authError.code === 'unsupported'
        ? 'unsupported'
        : authError.code === 'scope'
          ? 'scope'
          : authError.code === 'expired'
            ? 'expired'
            : authError.code === 'failed' || authError.code === 'unavailable'
              ? 'failed'
              : 'required'
    return {
      status:
        authError.code === 'failed' || authError.code === 'unavailable' ||
        authError.code === 'unsupported' ||
        authError.code === 'scope'
          ? 'error'
          : 'disconnected',
      connected: false,
      authorized: false,
      hasSavedConnection: Boolean(saved),
      reason,
      message: authError.message,
      accountSelection: isProfileBinding(saved) ? 'chrome-profile' : defaultSelection,
      canChooseProvider,
    }
  }
}

function googleRequest(input: string, init: RequestInit, headers: Headers) {
  const url = new URL(input)
  const media = url.origin === 'https://lh3.googleusercontent.com'
  if ((!media && url.origin !== 'https://photospicker.googleapis.com') || url.username || url.password) {
    throw new UserFacingError('Untrusted Google media or API address.')
  }
  // Fetch strips Authorization on a cross-origin CDN redirect. The extension
  // CSP restricts the redirect destinations. Picker JSON must never redirect.
  return fetch(input, { ...init, headers, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: media ? 'follow' : 'error' })
}

export async function authorizedFetch(
  input: string,
  init: RequestInit = {},
  interactive = false,
): Promise<Response> {
  let token = interactive ? await getAccessTokenForUserAction() : await getAccessToken(false)
  const generation = authorizationGeneration

  const run = () => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', 'Bearer ' + token)
    return googleRequest(input, init, headers)
  }

  let response = await run()
  if (response.status !== 401) return response

  token = await refreshAccessToken(token, interactive, generation)
  response = await run()
  return response
}

export type AuthorizedFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>

export async function createAuthorizedFetchSession(
  initialToken?: string,
): Promise<AuthorizedFetch> {
  let token = initialToken ?? (await getAccessToken(false))
  const generation = authorizationGeneration
  let refresh: Promise<string> | undefined

  const refreshToken = async (staleToken: string): Promise<string> => {
    if (token !== staleToken) return token
    if (!refresh) {
      refresh = refreshAccessToken(staleToken, false, generation).finally(() => {
        refresh = undefined
      })
    }
    token = await refresh
    return token
  }

  return async (input: string, init: RequestInit = {}) => {
    const run = (accessToken: string) => {
      const headers = new Headers(init.headers)
      headers.set('Authorization', 'Bearer ' + accessToken)
      return googleRequest(input, init, headers)
    }

    const requestToken = token
    let response = await run(requestToken)
    if (response.status !== 401) return response
    const replacement = await refreshToken(requestToken)
    response = await run(replacement)
    if (response.status === 401) await invalidateRejectedToken(replacement, generation)
    return response
  }
}
