import { webcrypto } from 'node:crypto'
import 'fake-indexeddb/auto'
import { openBinding, sealBinding } from './account-binding'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  authorizedFetch,
  authorizePickerClick,
  checkSilentRenewal,
  connectGooglePhotos,
  createAuthorizedFetchSession,
  disconnectGooglePhotos,
  getAccessTokenForUserAction,
  getGoogleAuthorization,
  getGoogleAuthState,
  GoogleAuthError,
  prepareGoogleAuthorization,
} from './google-auth'
import { ApiError } from '../shared/errors'
import {
  AUTH_DISCONNECTED_STORAGE_KEY,
  GOOGLE_PHOTOS_READINESS_STORAGE_KEY,
  PICKER_SCOPE,
  WEB_OAUTH_STORAGE_KEY,
} from '../shared/constants'

const clientId =
  '43154637059-a8t1kbv88cv9kj51edigsluh0gkbvn2m.apps.googleusercontent.com'
const authorization = (token: string) => ({
  token,
  grantedScopes: [PICKER_SCOPE],
})

describe('Google authorization state', () => {
  let localStorage: Record<string, unknown>
  let sessionStorage: Record<string, unknown>
  let getAuthToken: ReturnType<typeof vi.fn>
  let removeCachedAuthToken: ReturnType<typeof vi.fn>
  let clearAllCachedAuthTokens: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto)
    localStorage = {}
    sessionStorage = {}
    getAuthToken = vi.fn()
    removeCachedAuthToken = vi.fn().mockResolvedValue(undefined)
    clearAllCachedAuthTokens = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request in unit test')))
    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ oauth2: { client_id: clientId } }),
      },
      i18n: {
        getMessage: () => '',
      },
      identity: {
        getAuthToken,
        removeCachedAuthToken,
        clearAllCachedAuthTokens,
      },
      storage: {
        local: {
          setAccessLevel: vi.fn().mockResolvedValue(undefined),
          get: vi.fn(async (key: string) => ({ [key]: localStorage[key] })),
          set: vi.fn(async (value: Record<string, unknown>) => {
            Object.assign(localStorage, value)
          }),
          remove: vi.fn(async (key: string) => {
            delete localStorage[key]
          }),
        },
        session: {
          get: vi.fn(async (key: string) => ({ [key]: sessionStorage[key] })),
          set: vi.fn(async (value: Record<string, unknown>) => {
            Object.assign(sessionStorage, value)
          }),
          remove: vi.fn(async (key: string) => {
            delete sessionStorage[key]
          }),
        },
      },
    })
  })

  afterEach(() => {
    expect(JSON.stringify(localStorage)).not.toMatch(/"token":|access_token|refresh_token|accountId|loginHint/)

    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('reports connected only after the Picker API was verified', async () => {
    getAuthToken.mockResolvedValue(authorization('cached-token'))
    sessionStorage[GOOGLE_PHOTOS_READINESS_STORAGE_KEY] = {
      status: 'ready',
      checkedAt: 1,
      message: 'Picker verified',
      validUntil: '2999-01-01T00:00:00.000Z',
    }

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'connected',
      connected: true,
    })
    expect(getAuthToken).toHaveBeenCalledWith({
      interactive: false,
      enableGranularPermissions: true,
      scopes: [PICKER_SCOPE],
    })
  })

  it('binds Chrome Identity authorization to the visible Chrome profile account', async () => {
    chrome.identity.getProfileUserInfo = vi.fn().mockResolvedValue({
      id: 'gaia-primary',
      email: 'photos@example.com',
    })
    getAuthToken.mockResolvedValue(authorization('profile-token'))

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      authorized: true,
      accountEmail: 'photos@example.com',
      accountKey: 'chrome:gaia-primary',
      accountSelection: 'chrome-profile',
    })
    expect(getAuthToken).toHaveBeenCalledWith({
      interactive: false,
      enableGranularPermissions: true,
      scopes: [PICKER_SCOPE],
      account: { id: 'gaia-primary' },
    })
  })

  it('never sends a bearer credential to an arbitrary media or redirect origin', async () => {
    getAuthToken.mockResolvedValue(authorization('native-token'))
    for (const url of ['http://lh3.googleusercontent.com/x', 'https://lh3.googleusercontent.com.example.test/', 'https://example.test/', 'https://cdn.googlevideo.com/']) {
      await expect(authorizedFetch(url)).rejects.toThrow('Untrusted')
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['wrong', 'duplicate', 'query'])('rejects a %s OAuth state and never stores the response', async attack => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    chrome.identity.launchWebAuthFlow = vi.fn(async ({ url }) => {
      const state = new URL(url).searchParams.get('state')!
      const params = new URLSearchParams({ state: attack === 'wrong' ? 'wrong' : state, access_token: 'fixture', scope: PICKER_SCOPE, expires_in: '3600' })
      if (attack === 'duplicate') params.append('state', state)
      return chrome.identity.getRedirectURL() + (attack === 'query' ? '?' : '#') + params
    })
    await expect(connectGooglePhotos(true)).rejects.toMatchObject({ code: 'failed' })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fails closed on session quota errors without persisting the access token', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    chrome.storage.session.set = vi.fn().mockRejectedValue(new Error('quota'))
    await expect(connectGooglePhotos(true)).rejects.toThrow()
    expect(chrome.storage.local.set).not.toHaveBeenCalled()
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
  })

  it('uses the official Google account chooser when a Web OAuth client is configured', async () => {
    const webClientId =
      '43154637059-accountchooser.apps.googleusercontent.com'
    vi.stubGlobal('__GPFC_GOOGLE_WEB_CLIENT_ID__', webClientId)
    chrome.identity.getRedirectURL = vi
      .fn()
      .mockReturnValue('https://igacbcmbkglkglkindhcpmagafnboolj.chromiumapp.org/')
    chrome.identity.launchWebAuthFlow = vi.fn(
      async ({ url }: chrome.identity.WebAuthFlowDetails) => {
        const authorizationUrl = new URL(url)
        expect(authorizationUrl.searchParams.get('client_id')).toBe(webClientId)
        expect(authorizationUrl.searchParams.get('prompt')).toBe(
          'select_account',
        )
        expect(authorizationUrl.searchParams.get('scope')?.split(' ')).toEqual([PICKER_SCOPE, 'openid'])
        const state = authorizationUrl.searchParams.get('state')
        return (
          'https://igacbcmbkglkglkindhcpmagafnboolj.chromiumapp.org/#' +
          new URLSearchParams({
            access_token: 'chooser-token',
            expires_in: '3600',
            scope: PICKER_SCOPE,
            state: state ?? '',
          })
        )
      },
    )

    await connectGooglePhotos(true)

    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
    expect(getAuthToken).not.toHaveBeenCalled()
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({
      token: 'chooser-token',
      grantedScopes: [PICKER_SCOPE],
    })
    await expect(getGoogleAuthState()).resolves.toMatchObject({
      authorized: true,
      accountSelection: 'google-chooser',
    })
  })

  it('reports chooser mode as disconnected when no session token exists', async () => {
    vi.stubGlobal(
      '__GPFC_GOOGLE_WEB_CLIENT_ID__',
      '43154637059-accountchooser.apps.googleusercontent.com',
    )

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'disconnected',
      connected: false,
      authorized: false,
      reason: 'required',
      accountSelection: 'google-chooser',
    })
    expect(getAuthToken).not.toHaveBeenCalled()
  })

  function chooserLogin(overrides: Record<string, unknown> = {}) {
    vi.stubGlobal('__GPFC_GOOGLE_WEB_CLIENT_ID__', 'test-chooser.apps.googleusercontent.com')
    chrome.identity.getRedirectURL = vi.fn().mockReturnValue('https://test.chromiumapp.org/')
    chrome.identity.launchWebAuthFlow = vi.fn(async ({ url }: chrome.identity.WebAuthFlowDetails) => {
      const state = new URL(url).searchParams.get('state') ?? ''
      return 'https://test.chromiumapp.org/#' + new URLSearchParams({
        access_token: 'renewed-token', expires_in: '3600', scope: PICKER_SCOPE, state,
      })
    })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      aud: 'test-chooser.apps.googleusercontent.com', sub: 'account-original',
    })))
    const stored = {
      token: 'saved-token', grantedScopes: [PICKER_SCOPE],
      expiresAt: Date.now() + 3600_000, selectedAt: 12345,
      loginHint: 'account-original', ...overrides,
    }
    sessionStorage[WEB_OAUTH_STORAGE_KEY] = stored
    return stored
  }

  it('reuses authorization for an ordinary Connect and reserves account selection for an explicit switch', async () => {
    chooserLogin()
    await connectGooglePhotos()
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    await connectGooglePhotos(true)
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledOnce()
  })

  it('shares a single visible sign-in between simultaneous user actions', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    const actions = await Promise.allSettled([
      getAccessTokenForUserAction(), getAccessTokenForUserAction(), connectGooglePhotos(),
    ])
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledOnce()
    expect(actions.every((result) => result.status === 'fulfilled')).toBe(true)
  })

  function signedInProfile(id = 'primary-account') {
    chrome.identity.getProfileUserInfo = vi.fn().mockResolvedValue({ id, email: 'primary@example.test' })
    getAuthToken.mockResolvedValue(authorization('native-token'))
  }

  it('repairs a legacy web connection without forcing account selection and remembers the Google subject', async () => {
    const previous = chooserLogin({ expiresAt: 0, loginHint: undefined })
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    launch.mockImplementation(async ({ url }) => {
      const params = new URL(url).searchParams
      return chrome.identity.getRedirectURL() + '#' + new URLSearchParams({
        access_token: 'replacement-token', expires_in: '3600', state: params.get('state')!, scope: params.get('scope')!,
      })
    })
    const info = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://openidconnect.googleapis.com/v1/userinfo')
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer replacement-token')
      return Response.json({ sub: 'selected-secondary' })
    })
    vi.stubGlobal('fetch', info)
    await getAccessTokenForUserAction()
    await vi.waitFor(() => expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({ loginHint: 'selected-secondary' }))
    const first = new URL(launch.mock.calls[0]![0].url).searchParams
    expect(launch.mock.calls[0]![0].interactive).toBe(true)
    expect(first.has('prompt')).toBe(false)
    expect(first.get('scope')?.split(' ')).toEqual([PICKER_SCOPE, 'openid'])
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).not.toMatchObject({ selectedAt: previous.selectedAt })
    Object.assign(sessionStorage[WEB_OAUTH_STORAGE_KEY]!, { expiresAt: 0 })
    sessionStorage = {}
    vi.resetModules()
    await (await import('./google-auth')).getAccessTokenForUserAction()
    const renewed = new URL(launch.mock.calls[1]![0].url).searchParams
    expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([true, false])
    expect(renewed.get('prompt')).toBe('none')
    expect(renewed.get('login_hint')).toBe('selected-secondary')
    expect(info).toHaveBeenCalledTimes(2)
  })

  it('uses a native token when Chrome omits optional scope metadata, with Picker enforcing actual access', async () => {
    signedInProfile()
    getAuthToken.mockResolvedValue({ token: 'native-token' })
    await expect(getAccessTokenForUserAction()).resolves.toBe('native-token')
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false])
    getAuthToken.mockResolvedValue({ token: 'native-token', grantedScopes: [] })
    await expect(getGoogleAuthorization(false)).rejects.toMatchObject({ code: 'scope' })
  })

  it('keeps interactive recovery available after silently restoring a native grant with no saved provider', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    signedInProfile()
    const click = await authorizePickerClick()
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false])
    await expect(click.recover(new ApiError(401, 'rejected'))).resolves.toMatchObject({ provider: 'chrome-profile' })
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false, true])
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('does not turn an offline native grant check into a sign-in window', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    signedInProfile()
    getAuthToken.mockRejectedValue(new Error('Network connection failed'))
    await expect(getAccessTokenForUserAction()).rejects.toMatchObject({ code: 'unavailable' })
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false])
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('tests native renewal by evicting a single cached token and reacquiring silently', async () => {
    signedInProfile()
    const first = await getGoogleAuthorization(false)
    getAuthToken.mockResolvedValueOnce(authorization('fresh-native'))
    await expect(checkSilentRenewal(first)).resolves.toMatchObject({ token: 'fresh-native' })
    expect(removeCachedAuthToken).toHaveBeenCalledExactlyOnceWith({ token: first.token })
    expect(clearAllCachedAuthTokens).not.toHaveBeenCalled()
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false, false])
  })

  it('checks web renewal before expiry without sacrificing a working token if Google needs consent', async () => {
    const saved = chooserLogin()
    const first = await getGoogleAuthorization(false)
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    launch.mockRejectedValueOnce(new Error('interaction_required'))
    await expect(checkSilentRenewal(first)).rejects.toMatchObject({ code: 'required' })
    expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([false])
    expect(new URL(launch.mock.calls[0]![0].url).searchParams.get('prompt')).toBe('none')
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: saved.token })
  })

  it('uses the signed-in Chrome account on the first ordinary click and remembers it across worker restarts', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    signedInProfile()
    getAuthToken.mockRejectedValueOnce(new Error('OAuth2 not granted or revoked.'))
    await expect(getGoogleAuthState()).resolves.toMatchObject({ authorized: false })
    expect(getAuthToken).not.toHaveBeenCalled()
    await expect(getAccessTokenForUserAction()).resolves.toBe('native-token')
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false, true])
    expect(await openBinding(localStorage[WEB_OAUTH_STORAGE_KEY])).toEqual({ provider: 'chrome-profile', accountId: 'primary-account' })
    sessionStorage = {}
    vi.resetModules()
    await expect((await import('./google-auth')).getAccessTokenForUserAction()).resolves.toBe('native-token')
    expect(getAuthToken.mock.lastCall?.[0].interactive).toBe(false)
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('silently promotes a verified matching web account and leaves a different chosen account alone', async () => {
    const original = chooserLogin()
    signedInProfile('different')
    await expect(getAccessTokenForUserAction()).resolves.toBe(original.token)
    expect(getAuthToken).not.toHaveBeenCalled()
    signedInProfile('account-original')
    getAuthToken.mockRejectedValueOnce(new Error('OAuth2 not granted or revoked.'))
    await expect(getAccessTokenForUserAction()).resolves.toBe(original.token)
    await expect(getAccessTokenForUserAction()).resolves.toBe('native-token')
    expect(getAuthToken.mock.calls.every(([details]) => !details.interactive)).toBe(true)
    expect(await openBinding(localStorage[WEB_OAUTH_STORAGE_KEY])).toEqual({ provider: 'chrome-profile', accountId: 'account-original' })
  })

  it('keeps the chosen Chrome account across cold starts and renews on demand without web login', async () => {
    chooserLogin()
    signedInProfile()
    getAuthToken.mockRejectedValueOnce(new Error('OAuth2 not granted or revoked.'))
    await connectGooglePhotos(true, 'chrome-profile')
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false, true])
    expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/native-token|saved-token|primary@example/)
    vi.useFakeTimers({ toFake: ['Date'] }) // Keep the IndexedDB task queue live.
    for (let day = 1; day <= 14; day++) {
      vi.setSystemTime(Date.now() + 86400_000)
      sessionStorage = {}
      vi.resetModules()
      const worker = await import('./google-auth')
      await expect(worker.prepareGoogleAuthorization()).resolves.toBeUndefined()
      await expect(worker.getAccessTokenForUserAction()).resolves.toBe('native-token')
    }
    expect(getAuthToken.mock.calls.every(([details]) => details.account?.id === 'primary-account')).toBe(true)
    expect(getAuthToken.mock.calls.filter(([details]) => details.interactive)).toHaveLength(1)
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    await expect(getGoogleAuthState()).resolves.toMatchObject({ accountSelection: 'chrome-profile', authorized: true })
  })

  it('keeps the current login if switching providers is cancelled, in either direction', async () => {
    const original = chooserLogin()
    signedInProfile()
    getAuthToken.mockRejectedValueOnce(new Error('no token')).mockRejectedValueOnce(new Error('user cancelled'))
    await expect(connectGooglePhotos(true, 'chrome-profile')).rejects.toMatchObject({ code: 'cancelled' })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual(original)
    await connectGooglePhotos(true, 'chrome-profile')
    vi.mocked(chrome.identity.launchWebAuthFlow).mockRejectedValueOnce(new Error('user cancelled'))
    await expect(connectGooglePhotos(true)).rejects.toMatchObject({ code: 'cancelled' })
    await expect(getAccessTokenForUserAction()).resolves.toBe('native-token')
    await connectGooglePhotos(true)
    await expect(getGoogleAuthState()).resolves.toMatchObject({ accountSelection: 'google-chooser' })
  })

  it('stays silent on a profile change and opens the official chooser on the same deliberate click', async () => {
    chooserLogin()
    signedInProfile()
    await connectGooglePhotos(true, 'chrome-profile')
    getAuthToken.mockClear()
    for (const id of ['different-account', '']) {
      chrome.identity.getProfileUserInfo = vi.fn().mockResolvedValue({ id, email: '' })
      await expect(getGoogleAuthState()).resolves.toMatchObject({ authorized: false, hasSavedConnection: true })
      vi.mocked(chrome.identity.launchWebAuthFlow).mockRejectedValueOnce(new Error('user cancelled'))
      await expect(getAccessTokenForUserAction()).rejects.toMatchObject({ code: 'cancelled' })
      expect(await openBinding(localStorage[WEB_OAUTH_STORAGE_KEY])).toEqual({ provider: 'chrome-profile', accountId: 'primary-account' })
    }
    expect(getAuthToken).not.toHaveBeenCalled()
    expect(vi.mocked(chrome.identity.launchWebAuthFlow).mock.calls.map(([flow]) => flow.interactive)).toEqual([true, true])
    await disconnectGooglePhotos()
    expect(clearAllCachedAuthTokens).toHaveBeenCalledOnce()
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
    await expect(getGoogleAuthState()).resolves.toMatchObject({ authorized: false })
    expect(getAuthToken).not.toHaveBeenCalled()
  })

  it('opens Google on a click if a previously bound native client becomes unavailable', async () => {
    chooserLogin()
    signedInProfile('account-original')
    await connectGooglePhotos(true, 'chrome-profile')
    getAuthToken.mockRejectedValue(new Error('OAuth2 request failed: bad client id'))
    await expect(getGoogleAuthState()).resolves.toMatchObject({ authorized: false })
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    await expect(getAccessTokenForUserAction()).resolves.toBe('renewed-token')
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledOnce()
    const params = new URL(vi.mocked(chrome.identity.launchWebAuthFlow).mock.calls[0]![0].url).searchParams
    expect(params.get('login_hint')).toBe('account-original')
    expect(params.has('prompt')).toBe(false)
  })

  it('preserves the previous binding when Google signs a different user into the fallback', async () => {
    chooserLogin()
    signedInProfile('original-profile')
    await connectGooglePhotos(true, 'chrome-profile')
    signedInProfile('changed-profile')
    await expect(getAccessTokenForUserAction()).rejects.toMatchObject({ code: 'expired' })
    expect(await openBinding(localStorage[WEB_OAUTH_STORAGE_KEY])).toEqual({ provider: 'chrome-profile', accountId: 'original-profile' })
  })

  it('treats an empty native token as a request for consent on the current click', async () => {
    signedInProfile()
    getAuthToken.mockResolvedValueOnce({})
    await expect(getAccessTokenForUserAction()).resolves.toBe('native-token')
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([false, true])
  })

  it('grants one interactive repair for a 401 after a cached login and none for quota or generic 403', async () => {
    chooserLogin()
    const click = await authorizePickerClick()
    for (const status of [403, 429, 503]) {
      const error = new ApiError(status, 'API restriction')
      await expect(click.recover(error)).rejects.toBe(error)
    }
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    await expect(click.recover(new ApiError(401, 'revoked'))).resolves.toMatchObject({ token: 'renewed-token' })
    await expect(click.recover(new ApiError(401, 'still rejected'))).rejects.toThrow('still rejected')
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledOnce()
  })

  it('does not prompt twice if the first step of the click already opened Google', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    const click = await authorizePickerClick()
    await expect(click.recover(new ApiError(401, 'rejected'))).rejects.toThrow('rejected')
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledOnce()
  })

  it('uses the verified account hint on ordinary web reauthentication and rejects a different account', async () => {
    const original = chooserLogin({ expiresAt: 0 })
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    launch.mockImplementationOnce(async ({ url }) => 'https://test.chromiumapp.org/#' + new URLSearchParams({
      error: 'interaction_required', state: new URL(url).searchParams.get('state')!,
    }))
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ aud: 'test-chooser.apps.googleusercontent.com', sub: 'wrong-account' })))
    await expect(getAccessTokenForUserAction()).rejects.toMatchObject({ code: 'expired' })
    const params = new URL(launch.mock.calls[1]![0].url).searchParams
    expect(params.get('login_hint')).toBe(original.loginHint)
    expect(params.has('prompt')).toBe(false)
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({ loginHint: original.loginHint, token: original.token })
  })

  it('refreshes a native 401 once through Chrome and never retries an old session under a new account', async () => {
    chooserLogin()
    signedInProfile()
    await connectGooglePhotos(true, 'chrome-profile')
    const session = await createAuthorizedFetchSession()
    const network = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', network)
    getAuthToken.mockResolvedValueOnce(authorization('replacement'))
    await expect(session('https://photospicker.googleapis.com/v1/sessions')).resolves.toMatchObject({ status: 200 })
    expect(removeCachedAuthToken).toHaveBeenCalledWith({ token: 'native-token' })
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    expect(getAuthToken.mock.calls.every(([details]) => !details.interactive)).toBe(true)
    let finish!: (response: Response) => void
    network.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve }))
    const late = session('https://photospicker.googleapis.com/v1/sessions')
    await connectGooglePhotos(true)
    finish(new Response(null, { status: 401 }))
    await expect(late).rejects.toMatchObject({ code: 'required' })
    expect(removeCachedAuthToken).toHaveBeenCalledOnce()
  })

  it('cannot restore the profile binding after disconnect during a pending Chrome grant', async () => {
    chooserLogin()
    signedInProfile()
    let finish!: () => void
    let signalStarted!: () => void
    const started = new Promise<void>((resolve) => { signalStarted = resolve })
    getAuthToken.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve(authorization('late-native-token'))
      signalStarted()
    }))
    const binding = connectGooglePhotos(true, 'chrome-profile')
    await started
    await disconnectGooglePhotos()
    finish()
    await expect(binding).rejects.toMatchObject({ code: 'required' })
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    expect(removeCachedAuthToken).toHaveBeenCalledWith({ token: 'late-native-token' })
  })

  it('keeps the durable profile choice usable when the session-storage cache is full', async () => {
    const original = chooserLogin()
    sessionStorage[WEB_OAUTH_STORAGE_KEY] = original
    signedInProfile()
    chrome.storage.session.set = vi.fn().mockRejectedValue(new Error('session storage quota exceeded'))
    await connectGooglePhotos(true, 'chrome-profile')
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ provider: 'chrome-profile' })
  })

  it('keeps the chosen profile pinned if a later build has only the Chrome client', async () => {
    chooserLogin()
    signedInProfile()
    await connectGooglePhotos(true, 'chrome-profile')
    vi.stubGlobal('__GPFC_GOOGLE_WEB_CLIENT_ID__', '')
    signedInProfile('different-profile')
    await expect(getAccessTokenForUserAction()).rejects.toThrow(/Chrome/)
    await disconnectGooglePhotos()
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
  })

  it.each(['page timeout', 'Google unavailable', 'verification offline'])(
    'handles %s during silent renewal without opening a login window',
    async (failure) => {
      chooserLogin({ expiresAt: 0 })
      const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
      if (failure === 'page timeout') launch.mockRejectedValue(new Error('The page load timed out.'))
      if (failure === 'Google unavailable') launch.mockImplementation(async ({ url }) =>
        'https://test.chromiumapp.org/#' + new URLSearchParams({
          error: 'temporarily_unavailable', state: new URL(url).searchParams.get('state')!,
        }),
      )
      if (failure === 'verification offline') vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
      await expect(getAccessTokenForUserAction()).rejects.toMatchObject({ code: 'unavailable' })
      expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([false])
      expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({ loginHint: 'account-original' })
    },
  )

  it('backs off after a network failure across worker restarts and recovers before expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }) // Keep the IndexedDB task queue live.
    const now = Date.now()
    const expiresAt = now + 4 * 60_000
    chooserLogin({ expiresAt })
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    launch.mockRejectedValueOnce(new Error('The page could not be loaded.'))
    const next = await prepareGoogleAuthorization()
    expect(next).toBeGreaterThan(now)
    expect(next).toBeLessThan(expiresAt)
    vi.resetModules()
    const restarted = await import('./google-auth')
    await expect(restarted.prepareGoogleAuthorization()).resolves.toBe(next)
    await expect(restarted.getAccessTokenForUserAction()).resolves.toBe('saved-token')
    expect(launch).toHaveBeenCalledOnce()
    vi.setSystemTime(next!)
    await expect(restarted.prepareGoogleAuthorization()).resolves.toBeGreaterThan(expiresAt)
    expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([false, false])
  })

  it('reschedules after waking offline past expiry and suppresses repeated passive requests', async () => {
    chooserLogin({ expiresAt: Date.now() - 3600_000 })
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    launch.mockRejectedValueOnce(new Error('The page could not be loaded.'))
    const next = await prepareGoogleAuthorization()
    expect(next).toBeGreaterThan(Date.now())
    await expect(getGoogleAuthorization(false)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'error', authorized: false, hasSavedConnection: true,
    })
    expect(launch).toHaveBeenCalledOnce()
    // The next deliberate click can retry immediately after connectivity returns.
    await expect(getAccessTokenForUserAction()).resolves.toBe('renewed-token')
    expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([false, false])
  })

  it('stops background renewals when Google requests sign-in and prompts on a deliberate click', async () => {
    chooserLogin({ expiresAt: 0 })
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    launch.mockImplementationOnce(async ({ url }) => 'https://test.chromiumapp.org/#' + new URLSearchParams({
      error: 'login_required', state: new URL(url).searchParams.get('state')!,
    }))
    await expect(prepareGoogleAuthorization()).resolves.toBeUndefined()
    await expect(prepareGoogleAuthorization()).resolves.toBeUndefined()
    await getGoogleAuthState()
    expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([false])
    await expect(getAccessTokenForUserAction()).resolves.toBe('renewed-token')
    expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([false, true])
  })

  it('restores the chooser binding after clearing memory, renewing instead of persisting a token', async () => {
    chooserLogin()
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({
      token: 'saved-token', accountKey: 'chooser:12345',
    })
    expect(chrome.storage.local.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' })
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    localStorage[WEB_OAUTH_STORAGE_KEY] = await sealBinding({ loginHint: 'account-original', selectedAt: 12345, grantedScopes: [PICKER_SCOPE], expiresAt: 0 })
    sessionStorage = {}
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: 'renewed-token', accountKey: 'chooser:12345' })
    expect(localStorage[WEB_OAUTH_STORAGE_KEY]).not.toHaveProperty('token')
  })

  it('migrates a valid legacy session token without asking for another login', async () => {
    const stored = chooserLogin()
    delete localStorage[WEB_OAUTH_STORAGE_KEY]
    sessionStorage[WEB_OAUTH_STORAGE_KEY] = stored
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: 'saved-token' })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual(stored)
    expect(localStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('learns the account binding for a valid legacy token without opening login UI', async () => {
    const stored = chooserLogin({ loginHint: undefined })
    delete localStorage[WEB_OAUTH_STORAGE_KEY]
    sessionStorage[WEB_OAUTH_STORAGE_KEY] = stored
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: 'saved-token' })
    await vi.waitFor(() => expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({
      token: 'saved-token', loginHint: 'account-original', selectedAt: 12345,
    }))
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('renews an expired login once for concurrent requests and preserves the account key', async () => {
    chooserLogin({ expiresAt: 0 })
    const results = await Promise.all([
      getGoogleAuthorization(false), getGoogleAuthorization(false), getGoogleAuthorization(false),
    ])
    expect(results.map((result) => result.token)).toEqual(['renewed-token', 'renewed-token', 'renewed-token'])
    expect(results.every((result) => result.accountKey === 'chooser:12345')).toBe(true)
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
    const details = vi.mocked(chrome.identity.launchWebAuthFlow).mock.calls[0]![0]
    expect(details).toMatchObject({ interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 5000 })
    const url = new URL(details.url)
    expect(url.searchParams.get('prompt')).toBe('none')
    expect(url.searchParams.get('login_hint')).toBe('account-original')
    expect(url.searchParams.get('scope')).toBe(PICKER_SCOPE)
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({ token: 'renewed-token', selectedAt: 12345 })
  })

  it('renews the same account silently before the access token expires', async () => {
    chooserLogin({ expiresAt: Date.now() + 2 * 60_000 })
    const [next, other] = await Promise.all([
      prepareGoogleAuthorization(), prepareGoogleAuthorization(),
    ])
    expect(next).toBeGreaterThan(Date.now() + 50 * 60_000)
    expect(other).toBeGreaterThan(Date.now() + 50 * 60_000)
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
    expect(vi.mocked(chrome.identity.launchWebAuthFlow).mock.calls[0]![0].interactive).toBe(false)
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({
      token: 'renewed-token', loginHint: 'account-original', selectedAt: 12345,
    })
  })

  it('keeps a working token when early silent renewal is unavailable', async () => {
    const expiresAt = Date.now() + 2 * 60_000
    const original = chooserLogin({ token: 'failure-token', expiresAt })
    vi.mocked(chrome.identity.launchWebAuthFlow).mockRejectedValue(new Error('interaction required'))
    const next = await prepareGoogleAuthorization()
    expect(next).toBeGreaterThan(expiresAt)
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual({
      ...original, renewalFailure: { code: 'required', attempts: 1, retryAt: next },
    })
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: 'failure-token' })
    await prepareGoogleAuthorization()
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
  })

  it('does not switch accounts during proactive renewal', async () => {
    const original = chooserLogin({ token: 'mismatch-token', expiresAt: Date.now() + 2 * 60_000 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      aud: 'test-chooser.apps.googleusercontent.com', sub: 'account-other',
    }), { status: 200 })))
    const next = await prepareGoogleAuthorization()
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual({
      ...original, renewalFailure: { code: 'expired', attempts: 1, retryAt: next },
    })
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: 'mismatch-token' })
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
  })

  it('does not immediately retry if Google returns a token with little lifetime left', async () => {
    chooserLogin({ token: 'short-start-token', expiresAt: Date.now() + 2 * 60_000 })
    chrome.identity.launchWebAuthFlow = vi.fn(async ({ url }: chrome.identity.WebAuthFlowDetails) =>
      'https://test.chromiumapp.org/#' + new URLSearchParams({
        access_token: 'short-token', expires_in: '90', scope: PICKER_SCOPE,
        state: new URL(url).searchParams.get('state') ?? '',
      }),
    )
    const next = await prepareGoogleAuthorization()
    expect(next).toBeGreaterThanOrEqual(Date.now() + 90_000)
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
  })

  it('does not use background maintenance to reconnect an explicitly disconnected account', async () => {
    chooserLogin({ expiresAt: 0 })
    localStorage[AUTH_DISCONNECTED_STORAGE_KEY] = true
    await expect(prepareGoogleAuthorization()).resolves.toBeUndefined()
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('does not delay the first authorized action while the account hint is being checked', async () => {
    chooserLogin()
    delete sessionStorage[WEB_OAUTH_STORAGE_KEY]
    let finishLookup!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finishLookup = resolve })))
    await expect(connectGooglePhotos(true)).resolves.toBeUndefined()
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({ token: 'renewed-token' })
    finishLookup(new Response(JSON.stringify({
      aud: 'test-chooser.apps.googleusercontent.com', sub: 'account-original',
    }), { status: 200 }))
    await vi.waitFor(() => expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({
      loginHint: 'account-original',
    }))
  })

  it('does not silently switch to a different Google account', async () => {
    const original = chooserLogin({ expiresAt: 0 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      aud: 'test-chooser.apps.googleusercontent.com', sub: 'account-other',
    }), { status: 200 })))
    await expect(getGoogleAuthorization(false)).rejects.toMatchObject({ code: 'expired' })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual({
      ...original, renewalFailure: { code: 'expired', attempts: 1, retryAt: expect.any(Number) },
    })
  })

  it('does not renew without a verified account binding', async () => {
    chooserLogin({ expiresAt: 0, loginHint: undefined })
    await expect(getGoogleAuthorization(false)).rejects.toMatchObject({ code: 'expired' })
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('does not start silent renewal of an old account while the account chooser is open', async () => {
    chooserLogin({ expiresAt: 0 })
    const launch = vi.mocked(chrome.identity.launchWebAuthFlow)
    let finishSwitch!: () => void
    const opened = new Promise<void>((opened) => {
      launch.mockImplementationOnce(({ url }) => new Promise<string>((finish) => {
        finishSwitch = () => finish('https://test.chromiumapp.org/#' + new URLSearchParams({
          access_token: 'switched-token', expires_in: '3600', scope: PICKER_SCOPE,
          state: new URL(url).searchParams.get('state')!,
        }))
        opened()
      }))
    })
    const switching = connectGooglePhotos(true)
    await opened
    try {
      await expect(prepareGoogleAuthorization()).resolves.toBeUndefined()
      await expect(getGoogleAuthorization(false)).rejects.toMatchObject({ code: 'required' })
      expect(launch.mock.calls.map(([flow]) => flow.interactive)).toEqual([true])
    } finally {
      finishSwitch()
      await switching
    }
  })

  it('maintains a synthetic account through a week of expiries, daily cold starts and an overnight sleep', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }) // Keep the IndexedDB task queue live.
    const day = 24 * 3600_000
    const start = Date.now()
    chooserLogin({ expiresAt: start + 3600_000 })
    let auth = await import('./google-auth')
    let previousDay = 0
    while (Date.now() < start + 7 * day) {
      const due = await auth.prepareGoogleAuthorization()
      expect(due).toBeGreaterThan(Date.now())
      vi.setSystemTime(due!)
      const currentDay = Math.floor((Date.now() - start) / day)
      if (currentDay > previousDay) {
        previousDay = currentDay
        sessionStorage = {}
        vi.resetModules()
        auth = await import('./google-auth')
        if (currentDay === 3) vi.setSystemTime(Date.now() + 8 * 3600_000)
      }
      await expect(auth.getAccessTokenForUserAction()).resolves.toBeTruthy()
    }
    const calls = vi.mocked(chrome.identity.launchWebAuthFlow).mock.calls
    expect(calls.length).toBeGreaterThan(150)
    expect(calls.every(([details]) => details.interactive === false)).toBe(true)
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({ loginHint: 'account-original', selectedAt: 12345 })
  })

  it('preserves the current account when choosing another account is cancelled', async () => {
    const original = chooserLogin()
    vi.mocked(chrome.identity.launchWebAuthFlow).mockRejectedValue(new Error('The user did not approve access'))
    await expect(connectGooglePhotos(true)).rejects.toMatchObject({ code: 'cancelled' })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual(original)
    await expect(getGoogleAuthorization(false)).resolves.toMatchObject({ token: 'saved-token' })
  })

  it('removes durable and session authorization on explicit disconnect', async () => {
    const original = chooserLogin()
    sessionStorage[WEB_OAUTH_STORAGE_KEY] = original
    await disconnectGooglePhotos()
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    await expect(getGoogleAuthorization(false)).rejects.toMatchObject({ code: 'required' })
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('cannot restore authorization after the user disconnects during renewal', async () => {
    chooserLogin({ expiresAt: 0 })
    let finishFlow: (() => void) | undefined
    const flowStarted = new Promise<void>((resolve) => {
      chrome.identity.launchWebAuthFlow = vi.fn(({ url }: chrome.identity.WebAuthFlowDetails) => {
        resolve()
        return new Promise<string>((finish) => {
          finishFlow = () => finish('https://test.chromiumapp.org/#' + new URLSearchParams({
            access_token: 'renewed-token', expires_in: '3600', scope: PICKER_SCOPE,
            state: new URL(url).searchParams.get('state') ?? '',
          }))
        })
      })
    })
    const result = getGoogleAuthorization(false).catch((error: unknown) => error)
    await flowStarted
    await disconnectGooglePhotos()
    finishFlow?.()
    await expect(result).resolves.toMatchObject({ code: 'required' })
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
  })

  it('rejects an OAuth redirect with the wrong path before saving a token', async () => {
    const original = chooserLogin()
    chrome.identity.launchWebAuthFlow = vi.fn().mockResolvedValue('https://test.chromiumapp.org/unexpected#access_token=bad')
    await expect(connectGooglePhotos(true)).rejects.toMatchObject({ code: 'failed' })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toEqual(original)
  })

  it('renews a rejected chooser token after 401 without losing its account binding', async () => {
    chooserLogin()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        aud: 'test-chooser.apps.googleusercontent.com', sub: 'account-original',
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(authorizedFetch('https://photospicker.googleapis.com/v1/sessions')).resolves.toMatchObject({ status: 200 })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toMatchObject({
      token: 'renewed-token', loginHint: 'account-original', selectedAt: 12345,
    })
    expect(new Headers(fetchMock.mock.calls[2]?.[1]?.headers).get('Authorization')).toBe('Bearer renewed-token')
    expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1)
  })

  it('serializes disconnect with a renewal whose storage write is still pending', async () => {
    chooserLogin({ expiresAt: 0 })
    let finishWrite: (() => void) | undefined
    let startedWrite: (() => void) | undefined
    const started = new Promise<void>((resolve) => { startedWrite = resolve })
    vi.mocked(chrome.storage.session.set).mockImplementation(async (values: Record<string, unknown>) => {
      Object.assign(sessionStorage, values)
      if ((values[WEB_OAUTH_STORAGE_KEY] as { token?: string } | undefined)?.token === 'renewed-token') {
        startedWrite?.()
        await new Promise<void>((resolve) => { finishWrite = resolve })
      }
    })
    const renewing = getGoogleAuthorization(false).catch((error: unknown) => error)
    await started
    const disconnecting = disconnectGooglePhotos()
    finishWrite?.()
    await disconnecting
    await expect(renewing).resolves.toMatchObject({ code: 'required' })
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })
    expect(sessionStorage[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
  })

  it('reports checking instead of a false connected state for a token alone', async () => {
    getAuthToken.mockResolvedValue(authorization('cached-token'))

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'checking',
      connected: false,
      authorized: true,
    })
  })

  it('reverifies Picker API access after the official session expiry', async () => {
    getAuthToken.mockResolvedValue(authorization('cached-token'))
    sessionStorage[GOOGLE_PHOTOS_READINESS_STORAGE_KEY] = {
      status: 'ready',
      checkedAt: 1,
      message: 'Picker verified',
      validUntil: '2000-01-01T00:00:00.000Z',
    }

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'checking',
      connected: false,
      authorized: true,
    })
  })

  it('reports a verified Picker API failure instead of a false connected state', async () => {
    getAuthToken.mockResolvedValue(authorization('cached-token'))
    sessionStorage[GOOGLE_PHOTOS_READINESS_STORAGE_KEY] = {
      status: 'error',
      checkedAt: 1,
      message: 'Picker access rejected',
      diagnosticCode: 'PICKER_API_HTTP_403_PERMISSION_DENIED',
    }

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'error',
      connected: false,
      authorized: true,
      reason: 'api',
      diagnosticCode: 'PICKER_API_HTTP_403_PERMISSION_DENIED',
    })
  })

  it('rejects a token that does not include the Picker scope', async () => {
    getAuthToken.mockResolvedValue({
      token: 'wrong-scope-token',
      grantedScopes: ['openid'],
    })

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'error',
      connected: false,
      authorized: false,
      reason: 'scope',
    })
  })

  it('reports disconnected without starting interactive authorization', async () => {
    getAuthToken.mockRejectedValue(new Error('OAuth2 request failed: no token'))

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'disconnected',
      connected: false,
      reason: 'required',
    })
    expect(getAuthToken).toHaveBeenCalledTimes(1)
    expect(getAuthToken.mock.calls[0]?.[0]).toMatchObject({ interactive: false })
  })

  it('turns Edge getAuthToken incompatibility into a product-facing state', async () => {
    getAuthToken.mockRejectedValue(
      new Error(
        'This API is not supported on Microsoft Edge. For more details, see extensions API documentation.',
      ),
    )

    await expect(getGoogleAuthState()).resolves.toMatchObject({
      status: 'error',
      connected: false,
      reason: 'unsupported',
    })
  })

  it('continues from silent auth to interactive auth after a user action', async () => {
    getAuthToken
      .mockRejectedValueOnce(new Error('OAuth2 request failed: no token'))
      .mockResolvedValueOnce(authorization('new-token'))

    await expect(getAccessTokenForUserAction()).resolves.toBe('new-token')
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([
      false,
      true,
    ])
  })

  it('turns user cancellation into a product-facing authorization error', async () => {
    getAuthToken
      .mockRejectedValueOnce(new Error('OAuth2 request failed: no token'))
      .mockRejectedValueOnce(new Error('The user did not approve access'))

    const error = await getAccessTokenForUserAction().catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(GoogleAuthError)
    expect(error).toMatchObject({ code: 'cancelled' })
    expect((error as Error).message).not.toContain('OAuth2 request failed')
  })

  it('does not request interactive OAuth for an already-authorized user', async () => {
    getAuthToken.mockResolvedValue(authorization('cached-token'))

    await expect(getAccessTokenForUserAction()).resolves.toBe('cached-token')
    expect(getAuthToken).toHaveBeenCalledTimes(1)
    expect(getAuthToken.mock.calls[0]?.[0]).toMatchObject({ interactive: false })
  })

  it('uses the first authorization token without requesting it again', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const request = await createAuthorizedFetchSession('first-auth-token')
    await request('https://photospicker.googleapis.com/v1/sessions')

    expect(getAuthToken).not.toHaveBeenCalled()
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    expect(headers.get('Authorization')).toBe('Bearer first-auth-token')
  })

  it('invalidates a rejected cached token and retries after API 401', async () => {
    getAuthToken
      .mockResolvedValueOnce(authorization('stale-token'))
      .mockResolvedValueOnce(authorization('fresh-token'))
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const response = await authorizedFetch('https://photospicker.googleapis.com/v1/sessions')

    expect(response.status).toBe(200)
    expect(removeCachedAuthToken).toHaveBeenCalledWith({ token: 'stale-token' })
    expect(getAuthToken).toHaveBeenCalledTimes(2)
  })

  it('reports an expired authorization when a 401 refresh cannot get a token', async () => {
    getAuthToken
      .mockResolvedValueOnce(authorization('stale-token'))
      .mockRejectedValueOnce(new Error('invalid_grant for stale-token'))
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('', { status: 401 })),
    )

    const error = await authorizedFetch('https://photospicker.googleapis.com/v1/sessions').catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(GoogleAuthError)
    expect(error).toMatchObject({ code: 'expired' })
    expect((error as Error).message).not.toContain('invalid_grant')
    expect((error as Error).message).not.toContain('stale-token')
  })

  it('reconnects interactively and clears the explicit disconnect flag', async () => {
    localStorage[AUTH_DISCONNECTED_STORAGE_KEY] = true
    getAuthToken.mockResolvedValue(authorization('reconnected-token'))

    await connectGooglePhotos(true)

    expect(clearAllCachedAuthTokens).toHaveBeenCalledTimes(1)
    expect(getAuthToken).toHaveBeenCalledWith({
      interactive: true,
      enableGranularPermissions: true,
      scopes: [PICKER_SCOPE],
    })
    expect(localStorage[AUTH_DISCONNECTED_STORAGE_KEY]).toBeUndefined()
  })

  it('disconnects without storing an OAuth token', async () => {
    await disconnectGooglePhotos()

    expect(clearAllCachedAuthTokens).toHaveBeenCalledTimes(1)
    expect(localStorage).toEqual({ [AUTH_DISCONNECTED_STORAGE_KEY]: true })

    const state = await getGoogleAuthState()
    expect(state).toMatchObject({ connected: false, status: 'disconnected' })
    expect(getAuthToken).not.toHaveBeenCalled()
  })
})
