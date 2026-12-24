import { createHash, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DownloadPortMessage, PickerJob, PickedMediaItem, RuntimeRequest, RuntimeResponse, StandbyPickerSession } from './shared/types'
import { AUTH_RENEWAL_ALARM, JOB_STORAGE_KEY, PICKER_SCOPE, STANDBY_SESSION_STORAGE_KEY, WEB_OAUTH_STORAGE_KEY } from './shared/constants'

const api = vi.hoisted(() => ({
  getSession: vi.fn(), listAllMediaItems: vi.fn(), deleteSession: vi.fn(), createSession: vi.fn(),
}))
const auth = vi.hoisted(() => ({
  prepareGoogleAuthorization: vi.fn(), authorizePickerClick: vi.fn(), recover: vi.fn(), checkSilentRenewal: vi.fn(),
}))
vi.mock('./background/google-auth', () => ({
  authorizedFetch: vi.fn(),
  connectGooglePhotos: vi.fn(), disconnectGooglePhotos: vi.fn(),
  createAuthorizedFetchSession: vi.fn(async () => async () => new Response(new Uint8Array([1, 2, 3]))),
  getGoogleAuthorization: vi.fn(async () => { throw new Error('not connected') }),
  authorizePickerClick: auth.authorizePickerClick,
  checkSilentRenewal: auth.checkSilentRenewal,
  getGoogleAuthState: vi.fn(), getManifestClientId: vi.fn(), isGoogleAccountChooserConfigured: vi.fn(() => true), isChromeClientConfigured: vi.fn(() => true), isOAuthConfigured: vi.fn(() => true),
  prepareGoogleAuthorization: auth.prepareGoogleAuthorization,
}))

function event<T>() {
  const listeners: T[] = []
  return { listeners, addListener: (listener: T) => listeners.push(listener), removeListener: vi.fn() }
}

function job(status: PickerJob['status'] = 'picking'): PickerJob {
  return {
    id: 'job', targetTabId: 1, targetKind: 'chatgpt', status,
    sessionState: status === 'picking' ? 'WAITING_SELECTION' : 'METADATA_READY',
    sessionId: 'session', pickerWindowId: 2, pickerTabId: 2,
    message: '', createdAt: Date.now(), updatedAt: Date.now(), maxItemCount: 50,
    expireTime: new Date(Date.now() + 3600_000).toISOString(),
    pollingConfig: { pollInterval: '0.01s', timeoutIn: '600s' }, warnings: [],
    mediaItems: [{ id: 'photo', createTime: '', type: 'PHOTO', mediaFile: {
      baseUrl: 'https://lh3.googleusercontent.com/test', mimeType: 'image/png', filename: 'photo.png',
    } }],
  }
}

async function flush() {
  for (let index = 0; index < 60; index += 1) await Promise.resolve()
}

describe('background lifecycle integration', () => {
  let runtimeMessage: ReturnType<typeof event<(request: unknown, sender: chrome.runtime.MessageSender, reply: (response: RuntimeResponse) => void) => boolean>>
  let connect: ReturnType<typeof event<(port: chrome.runtime.Port) => void>>
  let windowRemoved: ReturnType<typeof event<(windowId: number) => void>>
  let alarmFired: ReturnType<typeof event<(alarm: { name: string }) => void>>
  let sendMessage: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.useFakeTimers()
    // Keep real SHA-256 results on the fake clock. The Node Web Crypto
    // thread pool otherwise runs after the simulated click deadline.
    vi.stubGlobal('crypto', {
      randomUUID,
      subtle: { digest: async (algorithm: string, bytes: Uint8Array) =>
        Uint8Array.from(createHash(algorithm).update(bytes).digest()).buffer },
    })
    const { PickerApi } = await import('./background/picker-api')
    for (const method of ['getSession', 'createSession', 'listAllMediaItems', 'deleteSession'] as const) {
      api[method].mockReset()
      vi.spyOn(PickerApi.prototype, method).mockImplementation(api[method])
    }
    api.deleteSession.mockResolvedValue(undefined)
    auth.authorizePickerClick.mockResolvedValue({ authorization: { token: 'test-token' }, recover: auth.recover })
    auth.recover.mockImplementation(async (error: unknown) => { throw error })
    auth.prepareGoogleAuthorization.mockResolvedValue(undefined)
    api.listAllMediaItems.mockResolvedValue(job().mediaItems)
    api.getSession.mockImplementation(async (id: string) => ({
      id, pickerUri: 'https://photos.google.com/picker/' + id,
      mediaItemsSet: false, expireTime: job().expireTime, pollingConfig: job().pollingConfig,
    }))
  })
  afterEach(async () => {
    const store = await import('./background/job-store')
    for (const record of await store.getAllJobs()) {
      if (!['complete', 'cancelled', 'error'].includes(record.status)) {
        await request({ type: 'CANCEL_JOB', jobId: record.id })
      }
    }
    await vi.runOnlyPendingTimersAsync()
    await flush()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function start(record: PickerJob, standby?: StandbyPickerSession, alarmAt?: number) {
    runtimeMessage = event()
    connect = event()
    windowRemoved = event()
    alarmFired = event()
    sendMessage = vi.fn().mockResolvedValue(undefined)
    const stored: Record<string, unknown> = {
      [JOB_STORAGE_KEY]: { [record.id]: structuredClone(record) },
      [WEB_OAUTH_STORAGE_KEY]: { token: 'fixture', grantedScopes: [PICKER_SCOPE] },
      ...(standby ? { [STANDBY_SESSION_STORAGE_KEY]: standby } : {}),
    }
    vi.stubGlobal('chrome', {
      runtime: { onMessage: runtimeMessage, onConnect: connect, onInstalled: event(), onStartup: event(), sendMessage, getURL: (path: string) => 'chrome-extension://test/' + path },
      storage: { local: {
        setAccessLevel: vi.fn(), remove: vi.fn(),
        get: vi.fn(async () => ({})),
      }, session: {
        setAccessLevel: vi.fn(),
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(stored, structuredClone(values)) }),
        remove: vi.fn(async (key: string) => { delete stored[key] }),
      } },
      tabs: {
        query: vi.fn().mockResolvedValue([]),
        get: vi.fn(async (id: number) => ({ id, url: 'https://chatgpt.com/', active: true, windowId: 1 })),
        sendMessage, update: vi.fn(), remove: vi.fn(), onCreated: event(), onRemoved: event(), onUpdated: event(), onReplaced: event(),
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([]) },
      windows: { get: vi.fn(async () => ({ focused: true })), remove: vi.fn(), update: vi.fn(), create: vi.fn(), onRemoved: windowRemoved, WINDOW_ID_NONE: -1 },
      alarms: {
        create: vi.fn(), clear: vi.fn(), onAlarm: alarmFired,
        get: vi.fn().mockResolvedValue(alarmAt ? { name: AUTH_RENEWAL_ALARM, scheduledTime: alarmAt } : undefined),
      },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
    })
    await import('./background')
    await flush()
    return import('./background/job-store')
  }

  function request(value: RuntimeRequest, url = 'https://chatgpt.com/') {
    return new Promise<RuntimeResponse>((resolve) => {
      runtimeMessage.listeners[0]!(value, { tab: { id: 1 } as chrome.tabs.Tab, url, documentId: 'doc', frameId: 0 }, resolve)
    })
  }

  it('allows a ready selection without a popup and rejects unauthorized ports and other tabs', async () => {
    await start(job('ready'))
    const denied = async (id: number, documentId: string) => {
      const messages = event<(message: DownloadPortMessage) => void>()
      const sent: DownloadPortMessage[] = []
      const port = {
        name: 'gpfc-download:job', sender: { tab: { id }, frameId: 0, documentId, url: 'https://chatgpt.com/' },
        onMessage: messages, onDisconnect: event(), postMessage: (m: DownloadPortMessage) => sent.push(m),
      } as unknown as chrome.runtime.Port
      connect.listeners[0]!(port)
      messages.listeners[0]!({ type: 'START_DOWNLOAD' })
      await vi.advanceTimersByTimeAsync(0)
      expect(sent).toEqual([expect.objectContaining({ type: 'STREAM_ERROR' })])
    }
    await denied(1, 'doc')
    await expect(request({ type: 'BEGIN_TRANSFER', jobId: 'job' })).resolves.toMatchObject({ approved: true })
    expect(chrome.windows.create).not.toHaveBeenCalled()
    await denied(2, 'doc')
    await denied(1, 'replacement')
    await expect(request({ type: 'VERIFY_HANDOFF', jobId: 'job' })).resolves.toMatchObject({ approved: false })
  })

  it('never downloads from an unfinished or empty Picker session', async () => {
    const store = await start(job('picking'))
    await expect(request({ type: 'BEGIN_TRANSFER', jobId: 'job' })).resolves.toMatchObject({ approved: false })
    await store.putJob({ ...job('ready'), mediaItems: [] })
    await expect(request({ type: 'BEGIN_TRANSFER', jobId: 'job' })).resolves.toMatchObject({ approved: false })
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('cancels the selection if the tab switched conversations while the Picker was open', async () => {
    const store = await start({ ...job('ready'), targetRouteHash: 'previous-route' })
    await expect(request({ type: 'BEGIN_TRANSFER', jobId: 'job' })).resolves.toMatchObject({ ok: false })
    expect((await store.getJob('job'))?.status).toBe('cancelled')
    expect((await store.getJob('job'))?.targetRouteHash).toBeUndefined()
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('ignores obsolete window decisions and rejects selection requests from frames or unrelated pages', async () => {
    await start(job('complete'))
    const reply = vi.fn()
    const oldSender = { url: chrome.runtime.getURL('review.html?key=old'), frameId: 0 }
    for (const type of ['READ_REVIEW', 'DECIDE_REVIEW', 'REVIEW_TRANSFER']) {
      expect(runtimeMessage.listeners[0]!({ type, decision: 'allow', key: 'old' }, oldSender, reply)).toBe(false)
    }
    expect(reply).not.toHaveBeenCalled()
    for (const sender of [oldSender, { url: 'https://chatgpt.com/', frameId: 1 }, { url: 'https://example.test/', frameId: 0 }]) {
      const response = await new Promise<RuntimeResponse>(resolve => {
        runtimeMessage.listeners[0]!({ type: 'START_PICKER' }, sender, resolve)
      })
      expect(response.ok).toBe(false)
    }
    expect(auth.authorizePickerClick).not.toHaveBeenCalled()
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('checks account reuse only from settings, with two silent lookups and cleanup of the empty session', async () => {
    await start(job('complete'))
    const silent = vi.mocked((await import('./background/google-auth')).getGoogleAuthorization)
    const grant = { provider: 'chrome-profile' as const, token: 'fixture', grantedScopes: [], accountKey: 'primary' }
    silent.mockClear().mockResolvedValueOnce(grant)
    auth.checkSilentRenewal.mockResolvedValueOnce({ ...grant, token: 'renewed' })
    const check = { type: 'CHECK_AUTH_REUSE' } as const
    expect((await request(check)).ok).toBe(false)
    expect(silent).not.toHaveBeenCalled()
    api.createSession.mockResolvedValueOnce({ id: 'empty-session' })
    api.getSession.mockResolvedValueOnce({ id: 'empty-session' })
    const options = chrome.runtime.getURL('options.html')
    const results = await Promise.all([request(check, options), request(check, options)])
    expect(results).toEqual(Array(2).fill({ ok: true, verifiedProvider: 'chrome-profile', webAccountUnbound: false }))
    expect(silent.mock.calls).toEqual([[false]])
    expect(auth.checkSilentRenewal).toHaveBeenCalledExactlyOnceWith(grant)
    expect(api.createSession).toHaveBeenCalledWith(1, false)
    expect(api.deleteSession).toHaveBeenCalledExactlyOnceWith('empty-session')
    expect(api.listAllMediaItems).not.toHaveBeenCalled()
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('cleans the test session and reports failure when Google does not confirm the created session', async () => {
    await start(job('complete'))
    const grant = { provider: 'google-chooser' as const, token: 'fixture', grantedScopes: [], accountKey: 'selected' }
    vi.mocked((await import('./background/google-auth')).getGoogleAuthorization).mockResolvedValueOnce(grant)
    auth.checkSilentRenewal.mockResolvedValueOnce({ ...grant, token: 'renewed' })
    api.createSession.mockResolvedValueOnce({ id: 'empty-session' })
    api.getSession.mockResolvedValueOnce({ id: 'unexpected-session' })
    expect((await request({ type: 'CHECK_AUTH_REUSE' }, chrome.runtime.getURL('options.html'))).ok).toBe(false)
    expect(api.deleteSession).toHaveBeenCalledExactlyOnceWith('empty-session')
  })

  it('does not revive a cancelled job when an in-flight poll completes', async () => {
    let finishPoll!: (value: unknown) => void
    api.getSession.mockImplementationOnce(() => new Promise((resolve) => { finishPoll = resolve }))
    const store = await start(job())
    await vi.advanceTimersByTimeAsync(10)
    expect(api.getSession).toHaveBeenCalledOnce()
    await request({ type: 'CANCEL_JOB', jobId: 'job' })
    finishPoll({ mediaItemsSet: true })
    await flush()
    expect((await store.getJob('job'))?.status).toBe('cancelled')
    expect(api.listAllMediaItems).not.toHaveBeenCalled()
  })

  it('keeps an open Picker and recovers its selection after a lost polling response', async () => {
    const record = job()
    record.pollingConfig = { pollInterval: '2s', timeoutIn: '60s' }
    api.getSession.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ mediaItemsSet: true })
    const store = await start(record)
    await vi.advanceTimersByTimeAsync(2000)
    expect((await store.getJob('job'))?.status).toBe('picking')
    expect(chrome.windows.remove).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1999)
    expect(api.getSession).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect((await store.getJob('job'))?.status).toBe('ready')
    expect(api.getSession.mock.calls).toEqual([['session'], ['session']])
    expect(api.listAllMediaItems).toHaveBeenCalledOnce()
  })

  it('restores an overdue long poll after the worker sleeps and completes it just once', async () => {
    const record = job()
    record.pollingConfig = { pollInterval: '90s', timeoutIn: '300s' }
    record.nextPollAt = Date.now() - 10
    api.getSession.mockResolvedValueOnce({ mediaItemsSet: true })
    const store = await start(record)
    alarmFired.listeners[0]!({ name: 'gpfcPickerPoll:job' })
    await vi.advanceTimersByTimeAsync(1)
    expect((await store.getJob('job'))?.status).toBe('ready')
    expect(api.getSession).toHaveBeenCalledOnce()
    expect(api.listAllMediaItems).toHaveBeenCalledOnce()
  })

  it('persists the next wake when the server recommends a long polling interval', async () => {
    const record = job()
    record.pollingConfig = { pollInterval: '90s', timeoutIn: '300s' }
    const store = await start(record)
    expect((await store.getJob('job'))?.nextPollAt).toBe(Date.now() + 90_000)
    expect(chrome.alarms.create).toHaveBeenCalledWith('gpfcPickerPoll:job', { when: Date.now() + 90_000 })
    expect(api.getSession).not.toHaveBeenCalled()
  })

  it('stops retrying an offline Picker after two retries', async () => {
    api.getSession.mockRejectedValue(new TypeError('Failed to fetch'))
    const store = await start(job())
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.getSession).toHaveBeenCalledTimes(3)
    expect((await store.getJob('job'))?.status).toBe('error')
    expect(api.createSession).not.toHaveBeenCalled()
  })

  it('respects the session deadline while waiting to retry a network failure', async () => {
    const record = job()
    record.pollingConfig = { pollInterval: '0.1s', timeoutIn: '0.5s' }
    api.getSession.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const store = await start(record)
    await vi.advanceTimersByTimeAsync(100)
    expect((await store.getJob('job'))?.status).toBe('picking')
    await vi.advanceTimersByTimeAsync(400)
    expect(api.getSession).toHaveBeenCalledOnce()
    expect((await store.getJob('job'))?.status).toBe('error')
  })

  it('does not revive a cancelled job when metadata arrives late', async () => {
    let finishList!: (value: unknown) => void
    api.getSession.mockResolvedValueOnce({ mediaItemsSet: true })
    api.listAllMediaItems.mockImplementationOnce(() => new Promise((resolve) => { finishList = resolve }))
    const store = await start(job())
    await vi.advanceTimersByTimeAsync(10)
    expect(api.listAllMediaItems).toHaveBeenCalledOnce()
    await request({ type: 'CANCEL_JOB', jobId: 'job' })
    finishList(job().mediaItems)
    await flush()
    expect((await store.getJob('job'))?.status).toBe('cancelled')
    expect(sendMessage.mock.calls.some(([, value]) => value?.job?.status === 'ready')).toBe(false)
  })

  it('persists the handoff before ALL_DONE and retains the session until acknowledgement', async () => {
    const store = await start(job('ready'))
    const messages = event<(message: DownloadPortMessage) => void>()
    const disconnected = event<() => void>()
    const sent: DownloadPortMessage[] = []
    let handoffStatus: string | undefined
    const port = {
      name: 'gpfc-download:job', sender: { tab: { id: 1 }, url: 'https://chatgpt.com/', documentId: 'doc', frameId: 0 },
      onMessage: messages, onDisconnect: disconnected,
      postMessage: (message: DownloadPortMessage) => {
        sent.push(message)
        if (message.type === 'ALL_DONE') {
          void store.getJob('job').then((record) => { handoffStatus = record?.status })
          disconnected.listeners.forEach((listener) => listener())
        }
      },
    } as unknown as chrome.runtime.Port
    await expect(request({ type: 'BEGIN_TRANSFER', jobId: 'job' })).resolves.toMatchObject({ approved: true })
    connect.listeners[0]!(port)
    messages.listeners[0]!({ type: 'START_DOWNLOAD' })
    await vi.advanceTimersByTimeAsync(0)
    await flush()
    expect(sent.at(-1)?.type).toBe('ALL_DONE')
    expect(handoffStatus).toBe('attaching')
    expect((await store.getJob('job'))?.sessionId).toBe('session')
    expect(api.deleteSession).not.toHaveBeenCalled()
    await expect(request({ type: 'VERIFY_HANDOFF', jobId: 'job' })).resolves.toMatchObject({ approved: true })
    await expect(request({ type: 'VERIFY_HANDOFF', jobId: 'job' })).resolves.toMatchObject({ approved: false })
    expect(chrome.windows.create).not.toHaveBeenCalled()
    await request({ type: 'ATTACH_RESULT', jobId: 'job', result: {
      method: 'file-input', attempted: 1, verified: true, detail: 'attached',
    } })
    expect((await store.getJob('job'))?.status).toBe('complete')
    expect(api.deleteSession).toHaveBeenCalledWith('session')
  })

  it('keeps the completed popup for a later retry and releases its record only after Chrome closes it', async () => {
    const store = await start(job('complete'))
    const completed = (await store.getJob('job'))!
    Object.assign(completed, {
      sessionId: undefined, pickerUri: 'https://photos.google.com/picker/p/opaque/autoclose',
      pickerDocumentId: 'known-document', pickerCloseUntil: Date.now() + 120000,
      pickerPresentation: 'popup-window', pickerTabId: 2, pickerWindowId: 4,
    })
    await store.putJob(completed)
    const tab = { id: 2, windowId: 4, status: 'complete', url: 'https://photos.google.com/integration/picker/session/known-document?obfsgid=fixture' } as chrome.tabs.Tab
    let remains = true
    vi.mocked(chrome.tabs.get).mockImplementation(async () => {
      if (!remains) throw Error('No tab with id: 2.')
      return tab
    })
    const discard = vi.fn().mockRejectedValue(new Error('Tab cannot currently be discarded'))
    chrome.tabs.discard = discard
    const alarm = { name: 'gpfcPickerClose:job' }
    alarmFired.listeners[0]!(alarm)
    await vi.advanceTimersByTimeAsync(2400)
    expect((await store.getJob('job'))?.pickerTabId).toBe(2)
    expect(chrome.alarms.create).toHaveBeenCalledWith(alarm.name, { when: expect.any(Number) })
    discard.mockResolvedValue({ ...tab, discarded: true })
    vi.mocked(chrome.tabs.remove).mockImplementation(async () => { remains = false })
    vi.mocked(chrome.windows.get).mockRejectedValue(new Error('No window with id: 4.'))
    alarmFired.listeners[0]!(alarm)
    await flush()
    expect(chrome.tabs.remove).toHaveBeenCalledWith(2)
    expect((await store.getJob('job'))?.pickerCloseUntil).toBeUndefined()
    expect((await store.getJob('job'))?.pickerTabId).toBeUndefined()
    expect(api.listAllMediaItems).not.toHaveBeenCalled()
  })

  it('requires checking attachments after a restart during handoff', async () => {
    const store = await start(job('attaching'))
    expect((await store.getJob('job'))?.status).toBe('error')
    expect((await store.getJob('job'))?.message).toContain('Check ChatGPT attachments')
  })

  it('resumes metadata retrieval from FETCHING_MEDIA after worker termination', async () => {
    const record = job('selected')
    record.sessionState = 'FETCHING_MEDIA'
    const store = await start(record)
    expect((await store.getJob('job'))?.status).toBe('ready')
    expect(api.listAllMediaItems).toHaveBeenCalledOnce()
  })

  it('retains ready videos and skips videos still processing in Google Photos', async () => {
    const record = job('selected')
    record.sessionState = 'FETCHING_MEDIA'
    const ready = { ...record.mediaItems![0]!, id: 'video', type: 'VIDEO' as const, mediaFile: {
      baseUrl: 'https://lh3.googleusercontent.com/clip', filename: 'clip.mp4', mimeType: 'video/mp4',
      mediaFileMetadata: { videoMetadata: { processingStatus: 'READY' as const } },
    } }
    const pending: PickedMediaItem = structuredClone(ready)
    pending.id = 'pending'
    pending.mediaFile!.mediaFileMetadata!.videoMetadata!.processingStatus = 'PROCESSING'
    api.listAllMediaItems.mockResolvedValueOnce([record.mediaItems![0], ready, pending])
    const store = await start(record)
    const result = await store.getJob('job')
    expect(result?.status).toBe('ready')
    expect(result?.mediaItems?.map((item) => item.id)).toEqual(['photo', 'video'])
    expect(result?.warnings).toContainEqual(expect.stringContaining('not ready'))
  })

  it('reopens immediately while the closed session is still checking for a completed selection', async () => {
    const previous = job()
    previous.createdAt -= 1000
    const standby: StandbyPickerSession = {
      sessionId: 'next-session', pickerUri: 'https://photos.google.com/picker/next/autoclose',
      expireTime: new Date(Date.now() + 60_000).toISOString(), createdAt: Date.now(),
      used: false, maxItemCount: 50, ready: false,
      pollingConfig: { pollInterval: '2s', timeoutIn: '60s' },
    }
    let finishOldPoll!: (value: unknown) => void
    api.getSession.mockImplementationOnce(() => new Promise((resolve) => { finishOldPoll = resolve }))
    const store = await start(previous, standby)
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3, windowId: 3 }] } as unknown as void)
    vi.mocked(chrome.windows.get).mockResolvedValue({ focused: false } as unknown as void)
    windowRemoved.listeners[0]!(2)
    await flush()
    expect(api.getSession).toHaveBeenCalledOnce()

    const response = await request({ type: 'START_PICKER' })
    expect(response).toMatchObject({ ok: true, pickerOpened: true, pickerMode: 'standby' })
    expect(chrome.windows.create).toHaveBeenCalledOnce()
    expect(response.ok && response.jobId).not.toBe('job')
    expect((await store.getJob('job'))?.status).toBe('picking')

    finishOldPoll({ mediaItemsSet: true, expireTime: previous.expireTime, pollingConfig: previous.pollingConfig })
    await flush()
    expect((await store.getJob('job'))?.status).toBe('ready')
    expect(chrome.windows.update).not.toHaveBeenCalled()
    const restored = await request({ type: 'GET_JOB' })
    expect(restored).toMatchObject({
      ok: true,
      job: { id: response.ok ? response.jobId : '' },
      readyJobs: [expect.objectContaining({ id: 'job', status: 'ready' })],
    })
    const focused = await request({ type: 'START_PICKER' })
    expect(focused).toMatchObject({ ok: true, pickerReused: true, jobId: response.ok ? response.jobId : '' })
    expect(chrome.windows.create).toHaveBeenCalledOnce()
  })

  it('opens a new Picker if the old window vanished before its close event arrived', async () => {
    const standby: StandbyPickerSession = {
      sessionId: 'replacement', pickerUri: 'https://photos.google.com/picker/replacement/autoclose',
      expireTime: new Date(Date.now() + 60_000).toISOString(), createdAt: Date.now(),
      used: false, maxItemCount: 50, ready: false,
      pollingConfig: { pollInterval: '2s', timeoutIn: '60s' },
    }
    const store = await start(job(), standby)
    vi.mocked(chrome.windows.get).mockRejectedValueOnce(new Error('window no longer exists'))
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3, windowId: 3 }] } as unknown as void)
    const response = await request({ type: 'START_PICKER' })
    expect(response).toMatchObject({ ok: true, pickerOpened: true, pickerMode: 'standby' })
    expect(chrome.windows.create).toHaveBeenCalledOnce()
    expect((await store.getJob('job'))?.pickerWindowClosedAt).toBeDefined()
  })

  it('does not restore focus to an old result if a new Picker opens while the tab lookup is pending', async () => {
    const previous = job()
    previous.createdAt -= 1000
    const standby: StandbyPickerSession = {
      sessionId: 'next-focus', pickerUri: 'https://photos.google.com/picker/next-focus/autoclose',
      expireTime: new Date(Date.now() + 60_000).toISOString(), createdAt: Date.now(),
      used: false, maxItemCount: 50, ready: false,
      pollingConfig: { pollInterval: '2s', timeoutIn: '60s' },
    }
    api.getSession.mockResolvedValueOnce({ mediaItemsSet: true, expireTime: previous.expireTime, pollingConfig: previous.pollingConfig })
    await start(previous, standby)
    let finishLookup!: (value: chrome.tabs.Tab) => void
    vi.mocked(chrome.tabs.get).mockImplementationOnce(() =>
      new Promise<chrome.tabs.Tab>((resolve) => { finishLookup = resolve }),
    )
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3, windowId: 3 }] } as unknown as void)
    windowRemoved.listeners[0]!(2)
    await flush()
    expect(finishLookup).toBeTypeOf('function')
    const response = await request({ type: 'START_PICKER' })
    expect(response).toMatchObject({ ok: true, pickerOpened: true })
    finishLookup({ id: 1, active: false, windowId: 1, url: 'https://chatgpt.com/' } as chrome.tabs.Tab)
    await flush()
    expect(chrome.tabs.update).not.toHaveBeenCalled()
  })

  it('schedules silent authorization renewal while warming a ChatGPT page', async () => {
    const renewAt = Date.now() + 20 * 60_000
    auth.prepareGoogleAuthorization.mockResolvedValue(renewAt)
    await start(job('complete'))
    await request({ type: 'WARM_PICKER' })
    await flush()
    expect(chrome.alarms.create).toHaveBeenCalledWith(
      'gpfcGoogleAuthorizationRenewal', { when: renewAt },
    )
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('opens the in-flight 600 ms session with one POST when clicked 100 ms into prewarm', async () => {
    await start(job('complete'))
    const account = await import('./background/google-auth')
    vi.mocked(account.getGoogleAuthorization).mockResolvedValueOnce({ token: 'warm-token', grantedScopes: [], provider: 'google-chooser' })
    let serial = 0
    api.createSession.mockImplementation(() => {
      const id = 'slow-' + ++serial
      return new Promise((resolve) => setTimeout(() => resolve({
        id, pickerUri: 'https://photos.google.com/picker/' + id, expireTime: job().expireTime,
        pollingConfig: { pollInterval: '2s', timeoutIn: '60s' }, mediaItemsSet: false,
      }), 600))
    })
    const prewarming = request({ type: 'WARM_PICKER' })
    await vi.advanceTimersByTimeAsync(100)
    const clickedAt = Date.now()
    let opened: { elapsed: number; creates: number } | undefined
    vi.mocked(chrome.windows.create).mockImplementation(() => {
      opened = { elapsed: Date.now() - clickedAt, creates: serial }
      return Promise.resolve({ id: 3, tabs: [{ id: 3, windowId: 3 }] }) as unknown as void
    })
    const opening = request({ type: 'START_PICKER' })
    await vi.advanceTimersByTimeAsync(1000)
    await Promise.all([prewarming, opening])
    expect(opened).toEqual({ elapsed: 500, creates: 1 })
  })

  it('starts a custom-size picker immediately during an unrelated prewarm', async () => {
    await start(job('complete'))
    const account = await import('./background/google-auth')
    vi.mocked(account.getGoogleAuthorization).mockResolvedValueOnce({ token: 'warm-token', grantedScopes: [], provider: 'google-chooser' })
    api.createSession.mockImplementation((max: number) => new Promise((resolve) =>
      setTimeout(() => resolve({ id: 'size-' + max, pickerUri: 'https://photos.google.com/picker/' + max,
        expireTime: job().expireTime, mediaItemsSet: false }), 600),
    ))
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3, windowId: 3 }] } as unknown as void)
    const warming = request({ type: 'WARM_PICKER' })
    await vi.advanceTimersByTimeAsync(100)
    const opening = request({ type: 'START_PICKER', maxItemCount: 5 })
    await vi.advanceTimersByTimeAsync(0)
    const createdByClick = api.createSession.mock.calls.map(([count]) => count)
    await vi.advanceTimersByTimeAsync(1200)
    await Promise.all([warming, opening])
    expect(createdByClick).toEqual([50, 5])
  })

  it('restores a missing renewal alarm on worker startup without a ChatGPT tab', async () => {
    const renewAt = Date.now() + 20 * 60_000
    auth.prepareGoogleAuthorization.mockResolvedValue(renewAt)
    await start(job('complete'))
    expect(chrome.alarms.create).toHaveBeenCalledWith(AUTH_RENEWAL_ALARM, { when: renewAt })
    expect(api.createSession).not.toHaveBeenCalled()
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('keeps a tab from preparing the old account or reopening sign-in during disconnect', async () => {
    await start(job('complete'), {
      sessionId: 'old-account', pickerUri: 'https://photos.google.com/picker/old-account',
      expireTime: new Date(Date.now() + 3600_000).toISOString(), createdAt: Date.now(),
      used: false, ready: false, maxItemCount: 50,
    })
    const account = await import('./background/google-auth')
    let finishCleanup!: () => void
    const deleting = new Promise<void>((started) => {
      api.deleteSession.mockImplementationOnce(() => new Promise<void>((resolve) => {
        finishCleanup = resolve
        started()
      }))
    })
    const disconnecting = request({ type: 'DISCONNECT_AUTH' }, chrome.runtime.getURL('options.html'))
    await deleting
    try {
      await request({ type: 'WARM_PICKER' })
      expect(account.getGoogleAuthorization).not.toHaveBeenCalled()
      await expect(request({ type: 'START_PICKER' })).resolves.toMatchObject({ ok: false })
      expect(account.authorizePickerClick).not.toHaveBeenCalled()
    } finally {
      finishCleanup()
      await disconnecting
    }
  })

  it('keeps an existing alarm on wake and schedules its successor with all ChatGPT tabs closed', async () => {
    const renewAt = Date.now() + 55 * 60_000
    auth.prepareGoogleAuthorization.mockResolvedValue(renewAt)
    await start(job('complete'), undefined, Date.now() + 60_000)
    expect(auth.prepareGoogleAuthorization).not.toHaveBeenCalled()
    alarmFired.listeners[0]!({ name: AUTH_RENEWAL_ALARM })
    await flush()
    expect(chrome.alarms.create).toHaveBeenCalledWith(AUTH_RENEWAL_ALARM, { when: renewAt })
    expect(api.createSession).not.toHaveBeenCalled()
    expect(chrome.windows.create).not.toHaveBeenCalled()
  })

  it('delivers ready attachments to the composer while the toolbar badge is still updating', async () => {
    api.getSession.mockResolvedValueOnce({ mediaItemsSet: true })
    await start(job())
    let releaseBadge!: () => void
    const slowBadge = new Promise<void>((resolve) => { releaseBadge = resolve })
    vi.mocked(chrome.action.setBadgeBackgroundColor).mockImplementation(() => slowBadge)
    try {
      await vi.advanceTimersByTimeAsync(10)
      expect(sendMessage).toHaveBeenCalledWith(1, expect.objectContaining({
        job: expect.objectContaining({ status: 'ready' }),
      }))
    } finally {
      releaseBadge()
      await flush()
    }
  })

  const preparedSession = (): StandbyPickerSession => ({
    sessionId: 'prepared', pickerUri: 'https://photos.google.com/picker/prepared',
    createdAt: Date.now(), expireTime: new Date(Date.now() + 86400_000).toISOString(),
    used: false, ready: false, maxItemCount: 50,
  })

  const freshSession = () => ({
    id: 'fresh', pickerUri: 'https://photos.google.com/picker/fresh',
    expireTime: new Date(Date.now() + 3600_000).toISOString(), mediaItemsSet: false,
  })

  it('opens a new session when sleep expires a still-open Picker before its timer fires', async () => {
    const previous = job()
    previous.pickerUri = 'https://photos.google.com/picker/session/autoclose'
    previous.expireTime = new Date(Date.now() + 60_000).toISOString()
    const store = await start(previous)
    vi.setSystemTime(Date.now() + 8 * 3600_000)
    vi.mocked(chrome.tabs.get).mockImplementation(async (id: number) =>
      ({ id, url: id === 2 ? previous.pickerUri : 'https://chatgpt.com/', windowId: id, active: true }) as chrome.tabs.Tab)
    api.createSession.mockResolvedValueOnce(freshSession())
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3 }] } as unknown as void)
    const reply = await request({ type: 'START_PICKER' })
    expect(reply).toMatchObject({ ok: true, pickerOpened: true, pickerMode: 'fallback' })
    await flush()
    expect(chrome.tabs.remove).toHaveBeenCalledWith(2)
    expect((await store.getJob(previous.id))?.sessionState).toBe('EXPIRED')
  })

  it.each(['NOT_FOUND', 'PERMISSION_DENIED', 'completed'] as const)(
    'replaces a locally fresh standby before opening when Google reports %s', async reason => {
      const prepared = preparedSession()
      await start(job('complete'), prepared)
      const { ApiError } = await import('./shared/errors')
      if (reason === 'completed') api.getSession.mockResolvedValueOnce({ mediaItemsSet: true })
      else api.getSession.mockRejectedValueOnce(new ApiError(reason === 'NOT_FOUND' ? 404 : 403, reason, reason))
      api.createSession.mockResolvedValueOnce(freshSession())
      vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3 }] } as unknown as void)
      await expect(request({ type: 'START_PICKER' })).resolves.toMatchObject({ ok: true, pickerOpened: true })
      expect(chrome.windows.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        url: 'https://photos.google.com/picker/fresh/autoclose',
      }))
      expect(api.listAllMediaItems).not.toHaveBeenCalled()
      expect(auth.recover).not.toHaveBeenCalled()
    })

  it.each(['overnight', 'about to expire', 'expired during authorization'] as const)(
    'opens only a fresh URL on the first click when a standby is %s', async scenario => {
      const prepared = preparedSession()
      if (scenario === 'overnight') prepared.createdAt -= 8 * 3600_000
      else prepared.expireTime = new Date(Date.now() + (scenario === 'about to expire' ? 1000 : 90_000)).toISOString()
      await start(job('complete'), prepared)
      if (scenario === 'expired during authorization') {
        auth.authorizePickerClick.mockImplementationOnce(async () => {
          vi.setSystemTime(Date.now() + 120_000)
          return { authorization: { token: 'test-token' }, recover: auth.recover }
        })
      }
      vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3 }] } as unknown as void)
      api.createSession.mockResolvedValueOnce(freshSession())
      await expect(request({ type: 'START_PICKER' })).resolves.toMatchObject({ ok: true, pickerOpened: true })
      expect(chrome.windows.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        url: 'https://photos.google.com/picker/fresh/autoclose',
      }))
      expect(auth.recover).not.toHaveBeenCalled()
    })

  it('never lets a concurrent wake prewarm delete the session already claimed by a click', async () => {
    const prepared = preparedSession()
    await start(job('complete'), prepared)
    let allowAuth!: () => void
    auth.authorizePickerClick.mockImplementationOnce(() => new Promise(resolve => {
      allowAuth = () => resolve({ authorization: { token: 'test-token' }, recover: auth.recover })
    }))
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3 }] } as unknown as void)
    const click = request({ type: 'START_PICKER' })
    await flush()
    try {
      expect(allowAuth).toBeTypeOf('function')
      await request({ type: 'WARM_PICKER' })
      expect(api.deleteSession).not.toHaveBeenCalledWith(prepared.sessionId)
    } finally {
      allowAuth()
      await click
    }
    expect(chrome.windows.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      url: prepared.pickerUri + '/autoclose',
    }))
  })

  it('opens a prepared picker without waiting for toolbar badge updates', async () => {
    const standby: StandbyPickerSession = {
      sessionId: 'standby', pickerUri: 'https://photos.google.com/picker/standby/autoclose',
      expireTime: new Date(Date.now() + 60_000).toISOString(), createdAt: Date.now(),
      used: false, maxItemCount: 50, ready: false,
      pollingConfig: { pollInterval: '2s', timeoutIn: '60s' },
    }
    await start(job('complete'), standby)
    let releaseBadge: (() => void) | undefined
    vi.mocked(chrome.action.setBadgeBackgroundColor).mockImplementation(() =>
      new Promise<void>((resolve) => { releaseBadge = resolve }),
    )
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3, windowId: 3 }] } as unknown as void)
    try {
      const starting = request({ type: 'START_PICKER' })
      await flush()
      expect(chrome.windows.create).toHaveBeenCalledOnce()
      await expect(starting).resolves.toMatchObject({ ok: true, pickerOpened: true, pickerMode: 'standby' })
    } finally {
      releaseBadge?.()
      vi.mocked(chrome.action.setBadgeBackgroundColor).mockResolvedValue(undefined)
    }
  })

  it('waits outside the API deadline for reauthorization on a cold click and opens the Picker once', async () => {
    await start(job('complete'))
    let approve!: () => void
    const refusal = new Error('Picker refused the cached token')
    api.createSession.mockRejectedValueOnce(refusal).mockResolvedValueOnce({
      id: 'new', pickerUri: 'https://photos.google.com/picker/new', expireTime: job().expireTime,
    })
    auth.recover.mockImplementationOnce(() => new Promise(resolve => {
      approve = () => resolve({ token: 'fresh' })
    }))
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3 }] } as unknown as void)
    const starting = request({ type: 'START_PICKER', maxItemCount: 4 })
    await flush()
    expect(auth.recover).toHaveBeenCalledWith(refusal)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(chrome.windows.create).not.toHaveBeenCalled()
    approve()
    await expect(starting).resolves.toMatchObject({ ok: true, pickerOpened: true })
    expect(chrome.windows.create).toHaveBeenCalledOnce()
    expect(api.createSession.mock.calls.filter(([count]) => count === 4)).toHaveLength(2)
  })

  it('replaces an old prepared session after a click reconnects a different account', async () => {
    await start(job('complete'), {
      sessionId: 'profile-standby', accountKey: 'chrome:original', used: false, ready: false, maxItemCount: 50,
      pickerUri: 'https://photos.google.com/picker/old', expireTime: job().expireTime!, createdAt: Date.now(),
    })
    auth.authorizePickerClick.mockResolvedValueOnce({ authorization: { token: 'new', accountKey: 'chrome:new' }, recover: auth.recover })
    api.createSession.mockResolvedValueOnce({ id: 'new', pickerUri: 'https://photos.google.com/picker/new', expireTime: job().expireTime })
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 3, tabs: [{ id: 3 }] } as unknown as void)
    await expect(request({ type: 'START_PICKER' })).resolves.toMatchObject({ ok: true, pickerMode: 'fallback' })
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://photos.google.com/picker/new/autoclose' }))
  })

  it('ignores late attachment acknowledgements after cancellation', async () => {
    const store = await start(job('attaching'))
    const record = (await store.getJob('job'))!
    record.status = 'cancelled'
    record.sessionState = 'CANCELLED'
    await store.putJob(record)
    await request({ type: 'ATTACH_RESULT', jobId: 'job', result: {
      method: 'file-input', attempted: 1, verified: true, detail: 'late result',
    } })
    expect((await store.getJob('job'))?.status).toBe('cancelled')
    expect((await store.getJob('job'))?.attachment).toBeUndefined()
  })
})
