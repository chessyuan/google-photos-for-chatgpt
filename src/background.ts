import { initializePrivacy } from './background/privacy'
import { forgetJobs } from './background/job-store'
import {
  AUTH_RENEWAL_ALARM,
  DEFAULT_MAX_ITEM_COUNT,
  MAX_ITEM_COUNT,
  OPENAI_DOCUMENTED_IMAGE_MIME_TYPES,
  STANDBY_SESSION_ALARM,
  SUPPORTED_IMAGE_MIME_TYPES,
} from './shared/constants'
import { ApiError, errorMessage, UserFacingError } from './shared/errors'
import type {
  DownloadPortMessage,
  JobStatus,
  JobStatusMessage,
  PickerJob,
  PickingSession,
  RuntimeRequest,
  RuntimeResponse,
  StandbyPickerSession,
  TargetKind,
} from './shared/types'
import {
  debugEpochLatency,
  debugEpochTimestamp,
  debugEvent,
  debugLatency,
} from './shared/debug'
import { CompletionCoordinator } from './background/completion-coordinator'
import { recoverOpenChatGPTPages } from './background/content-recovery'
import { streamJobToPort } from './background/download-stream'
import {
  authorizedFetch,
  authorizePickerClick,
  checkSilentRenewal,
  connectGooglePhotos,
  createAuthorizedFetchSession,
  disconnectGooglePhotos,
  getGoogleAuthorization,
  getGoogleAuthState,
  getManifestClientId,
  isChromeClientConfigured,
  isGoogleAccountChooserConfigured,
  isOAuthConfigured,
  prepareGoogleAuthorization,
} from './background/google-auth'
import {
  markGooglePhotosError,
  markGooglePhotosReady,
} from './background/google-photos-readiness'
import { authorizeAndCreatePickerSession } from './background/picker-authorization'
import {
  getAllJobs,
  getJob,
  getLatestJobForTab,
  loadJobs,
  publicJob,
  putJob,
} from './background/job-store'
import {
  appendAutoclose,
  getLaunchableSession,
  sessionAccessEnded,
  parseGoogleDuration,
  PickerApi,
} from './background/picker-api'
import { pickerCloseIsSettled } from './background/picker-lifecycle'
import { launchPicker } from './background/picker-launch'
import { closeCompletedPicker, hasPickerWindow, ownedPickerTab, rememberPickerDocument, stillShowsPicker } from './background/picker-window'
import { pickerStartDisposition } from './background/picker-start'
import { actOnRejectedDocument, rejectedPickerDocument } from './background/picker-page'
import { SingleFlight } from './background/single-flight'
import { transitionSessionState } from './background/session-state'
import {
  clearStandbyPreloadState,
  consumeStandbyAfterCreation,
  readStandbySession,
  removeStandbySession,
  standbyCanLaunch,
  standbyFromPickingSession,
  standbyIsUsable,
  withStandbySessionLock,
  writeStandbySession,
} from './background/standby-session'
import {
  createPerformanceTrace,
  epochPerformanceNow,
  hasPerformancePoint,
  markPerformance,
  performancePoints,
} from './shared/performance'
import { message } from './shared/i18n'
import { isVideo } from './shared/media'

let connectionActive = false
const privacyReady = initializePrivacy().then(saved => {
  connectionActive = saved
  return true
}, () => false)
const transfers = new Map<string, { documentId: string; claimed: boolean }>()
const pickerApi = new PickerApi(authorizedFetch)
let reuseCheck: Promise<RuntimeResponse> | undefined
const pollRetryDelays = [0, 1000, 2000] as const
const pickerPollAlarmPrefix = 'gpfcPickerPoll:'
const pickerCloseAlarmPrefix = 'gpfcPickerClose:'
const pickerCloseFlight = new SingleFlight()
const activePolls = new Set<string>()
const finalizationFlight = new SingleFlight()
const activePickerApis = new Map<string, Promise<PickerApi>>()
const activePickerStartsByTab = new Map<number, PickerJob>()
const completionCoordinator = new CompletionCoordinator()
const completionProbesUsed = new Set<string>()
const activeStreams = new Map<string, AbortController>()
let standbyCreation: Promise<void> | undefined
let standbyPostStarted = false
let standbyReplaceRequested = false
let lastPrewarmMissReason: 'auth unavailable' | undefined
let authMaintenance: Promise<void> | undefined
let authMaintenanceRequested = false
let authMaintenanceGeneration = 0
type AccountChange = 'switch' | 'chrome-profile' | 'disconnect'
let accountChange: { kind: AccountChange; finished: Promise<void> } | undefined
const terminalStatuses = new Set<JobStatus>([
  'complete',
  'cancelled',
  'error',
])

function pickerDiagnosticCode(error: unknown): string {
  if (error instanceof ApiError) {
    const apiStatus = error.apiStatus?.replace(/[^A-Z0-9_]/gi, '_')
    return (
      'PICKER_API_HTTP_' +
      error.status +
      (apiStatus ? '_' + apiStatus : '')
    )
  }
  if (
    error instanceof UserFacingError &&
    error.message === message('googlePhotosRequestTimedOut')
  ) {
    return 'PICKER_API_TIMEOUT'
  }
  if (error instanceof TypeError) return 'PICKER_API_NETWORK_ERROR'
  return 'PICKER_API_REQUEST_FAILED'
}

async function recordPickerApiError(error: unknown): Promise<void> {
  try {
    await markGooglePhotosError(
      friendlyError(error),
      pickerDiagnosticCode(error),
    )
  } catch (storageError) {
    debugEvent('could not persist Picker readiness error', {
      error: errorMessage(storageError),
    })
  }
}

function transitionJobSession(
  job: PickerJob,
  next: NonNullable<PickerJob['sessionState']>,
): void {
  job.sessionState = transitionSessionState(job.sessionState, next)
}

function ensureJobActive(job: PickerJob): void {
  if (terminalStatuses.has(job.status)) {
    throw new UserFacingError('This Picker job has already ended.')
  }
}

function pickerApiForJob(jobId: string): Promise<PickerApi> {
  let api = activePickerApis.get(jobId)
  if (!api) {
    api = createAuthorizedFetchSession().then(
      (fetchSession) => new PickerApi(fetchSession),
    )
    activePickerApis.set(jobId, api)
  }
  return api
}

async function cancelOrphanedPickerStart(job: PickerJob): Promise<boolean> {
  if (
    (job.status !== 'authorizing' && job.status !== 'creating_session') ||
    activePickerStartsByTab.get(job.targetTabId)?.id === job.id
  ) {
    return false
  }
  transitionJobSession(job, 'CANCELLED')
  job.status = 'cancelled'
  job.message = message('pickerOpeningInterrupted')
  await putJob(job)
  await closePickerWindow(job)
  await cleanupSession(job)
  return true
}

async function scheduleStandbyExpiry(
  standby: StandbyPickerSession,
): Promise<void> {
  const expireAt = Date.parse(standby.expireTime)
  if (!Number.isFinite(expireAt) || expireAt <= Date.now()) return
  await chrome.alarms.create(STANDBY_SESSION_ALARM, { when: expireAt })
}

async function discardStandbySession(
  expectedSessionId?: string,
): Promise<void> {
  const removed = await withStandbySessionLock(async () => {
    const current = await readStandbySession()
    if (
      !current ||
      (expectedSessionId !== undefined &&
        current.sessionId !== expectedSessionId)
    ) {
      return undefined
    }
    await removeStandbySession()
    return current
  })
  // Older builds left a used marker in the standby slot after handoff.
  // Its remote session belongs to the job, including during authorization.
  if (!removed || removed.used) return
  await chrome.alarms.clear(STANDBY_SESSION_ALARM)
  if (
    removed.preloadPresentation === 'minimized-popup' &&
    removed.pickerWindowId !== undefined
  ) {
    try {
      await chrome.windows.remove(removed.pickerWindowId)
    } catch {
      // The minimized preload window may already have been closed.
    }
  } else if (removed.pickerTabId !== undefined) {
    try {
      await chrome.tabs.remove(removed.pickerTabId)
    } catch {
      // A legacy preloaded tab may already have been closed.
    }
  }
  try {
    await pickerApi.deleteSession(removed.sessionId)
  } catch {
    // Standby cleanup is best effort; Google also expires sessions server-side.
  }
}

async function retirePreloadedPicker(): Promise<void> {
  let pickerWindowId: number | undefined
  let pickerTabId: number | undefined
  await withStandbySessionLock(async () => {
    const current = await readStandbySession()
    if (
      !current ||
      current.used ||
      (current.pickerTabId === undefined && current.pickerWindowId === undefined)
    ) {
      return
    }
    pickerWindowId = current.pickerWindowId
    pickerTabId = current.pickerTabId
    await writeStandbySession(clearStandbyPreloadState(current))
  })

  if (pickerWindowId !== undefined) {
    try {
      await chrome.windows.remove(pickerWindowId)
    } catch {
      // A preloaded popup from an older build may already be closed.
    }
  } else if (pickerTabId !== undefined) {
    try {
      await chrome.tabs.remove(pickerTabId)
    } catch {
      // A preloaded tab from an older build may already be closed.
    }
  }
}

async function createStandbySession(): Promise<void> {
  await retirePreloadedPicker()
  const current = await withStandbySessionLock(readStandbySession)
  if (current && standbyIsUsable(current, DEFAULT_MAX_ITEM_COUNT)) {
    await markGooglePhotosReady(
      message('pickerReadyDetail'),
      current.expireTime,
    )
    await scheduleStandbyExpiry(current)
    return
  }
  if (current) await discardStandbySession(current.sessionId)

  let authorization
  const authStartedAt = performance.now()
  try {
    authorization = await getGoogleAuthorization(false)
  } catch {
    lastPrewarmMissReason = 'auth unavailable'
    return
  } finally {
    debugLatency('auth token latency', authStartedAt)
  }
  lastPrewarmMissReason = undefined

  let session
  const createStartedAt = performance.now()
  try {
    const standbyApi = new PickerApi(
      await createAuthorizedFetchSession(authorization.token),
    )
    standbyPostStarted = true
    session = await standbyApi.createSession(DEFAULT_MAX_ITEM_COUNT, false)
    await markGooglePhotosReady(
      message('pickerReadyDetail'),
      session.expireTime,
    )
  } catch (error) {
    await recordPickerApiError(error)
    throw error
  } finally {
    debugLatency('session create latency', createStartedAt)
  }

  const standby = standbyFromPickingSession(
    session,
    DEFAULT_MAX_ITEM_COUNT,
  )
  standby.accountKey = authorization.accountKey
  let duplicate = false
  await withStandbySessionLock(async () => {
    const existing = await readStandbySession()
    if (standbyIsUsable(existing, DEFAULT_MAX_ITEM_COUNT)) {
      duplicate = true
      return
    }
    await writeStandbySession(standby)
  })
  if (duplicate) {
    try {
      await pickerApi.deleteSession(standby.sessionId)
    } catch {
      // The unused duplicate will expire if cleanup is unavailable.
    }
  } else {
    await scheduleStandbyExpiry(standby)
  }
}

async function prewarmStandbySession(replaceUsed = false): Promise<void> {
  if (!connectionActive) return
  if (accountChange) return
  if (standbyCreation) {
    if (replaceUsed) standbyReplaceRequested = true
    return standbyCreation
  }
  standbyCreation = createStandbySession()
    .catch((error) => {
      // Prewarming is opportunistic and must never affect the normal Picker flow.
      debugEvent('standby session prewarm failed', {
        error: friendlyError(error),
      })
    })
    .finally(() => {
      standbyPostStarted = false
      standbyCreation = undefined
      if (standbyReplaceRequested) {
        standbyReplaceRequested = false
        scheduleStandbyPrewarm(true)
      }
    })
  return standbyCreation
}

function scheduleStandbyPrewarm(replaceUsed = false): void {
  void prewarmStandbySession(replaceUsed)
}

function scheduleAuthMaintenance(): void {
  if (!connectionActive) return
  if (accountChange) return
  if (authMaintenance) {
    authMaintenanceRequested = true
    return
  }
  const generation = authMaintenanceGeneration
  authMaintenance = (async () => {
    const renewAt = await prepareGoogleAuthorization()
    if (generation !== authMaintenanceGeneration) return
    if (renewAt !== undefined) {
      await chrome.alarms.create(AUTH_RENEWAL_ALARM, { when: renewAt })
    } else {
      await chrome.alarms.clear(AUTH_RENEWAL_ALARM)
    }
  })().catch(() => {
    // A later page visit can retry; background maintenance never asks to sign in.
  }).finally(() => {
    authMaintenance = undefined
    if (authMaintenanceRequested) {
      authMaintenanceRequested = false
      scheduleAuthMaintenance()
    }
  })
}

async function takeStandbySession(
  maxItemCount: number,
): Promise<{
  standby?: StandbyPickerSession
  missReason?: string
}> {
  await retirePreloadedPicker()
  const creation = maxItemCount === DEFAULT_MAX_ITEM_COUNT ? standbyCreation : undefined
  const result = await consumeStandbyAfterCreation(
    maxItemCount,
    creation,
    undefined,
    () => creation === standbyCreation && standbyPostStarted,
  )
  debugEvent('chrome.storage.session read latency', {
    milliseconds: Number(result.storageReadMilliseconds.toFixed(1)),
  })
  if (result.standby) {
    void chrome.alarms.clear(STANDBY_SESSION_ALARM)
    debugEvent('standby hit', { mode: 'standby' })
    return { standby: result.standby }
  }
  const missReason =
    result.missReason === 'no session' && standbyCreation
      ? 'prewarm still running'
      : result.missReason === 'no session' && lastPrewarmMissReason
        ? lastPrewarmMissReason
        : result.missReason ?? 'no session'
  debugEvent('standby miss', { reason: missReason })
  return { missReason }
}

function friendlyError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return message('authorizationExpired')
    }
    if (error.status === 403) {
      return message('googlePhotosPermissionDenied')
    }
    if (error.apiStatus === 'FAILED_PRECONDITION') {
      return message('googlePhotosServiceUnavailable')
    }
    if (error.apiStatus === 'RESOURCE_EXHAUSTED') {
      return message('googlePhotosServiceUnavailable')
    }
  }
  return errorMessage(error)
}

function statusBadge(status: JobStatus, selectedCount: number): string {
  if (status === 'error') return '!'
  if (status === 'complete') return '✓'
  if (status === 'ready' || status === 'downloading' || status === 'attaching') {
    return selectedCount > 99 ? '99+' : String(selectedCount || '•')
  }
  if (status === 'cancelled') return ''
  return '…'
}

async function notifyJob(job: PickerJob): Promise<void> {
  const visible = publicJob(job)
  const message: JobStatusMessage = {
    type: 'JOB_STATUS',
    targetTabId: job.targetTabId,
    job: visible,
  }

  // The badge and the page are independent consumers. Attachment handoff
  // can start immediately even when the toolbar is slow to repaint.
  void Promise.all([
    chrome.action.setBadgeBackgroundColor({
      tabId: job.targetTabId,
      color: visible.status === 'error' ? '#b91c1c' : '#2563eb',
    }),
    chrome.action.setBadgeText({
      tabId: job.targetTabId,
      text: statusBadge(visible.status, visible.selectedCount),
    }),
  ]).catch(() => undefined)

  try {
    if (job.targetKind === 'chatgpt') {
      await chrome.tabs.sendMessage(job.targetTabId, message)
    } else {
      await chrome.runtime.sendMessage(message)
    }
  } catch {
    // Content scripts can be absent during navigation. They query the job on load.
  }
}

async function updateJob(
  job: PickerJob,
  status: JobStatus,
  message: string,
): Promise<void> {
  job.status = status
  job.message = message
  await putJob(job)
  await notifyJob(job)
}

function forgetPickerWindow(job: PickerJob): void {
  job.pickerWindowId = undefined
  job.pickerTabId = undefined
  job.pickerPresentation = undefined
  job.pickerUri = undefined
  delete job.pickerDocumentId
  delete job.pickerCloseUntil
}

async function closePickerWindow(job: PickerJob): Promise<void> {
  if (job.pickerCloseUntil) return finishPickerWindow(job, false)
  try {
    const tab = await ownedPickerTab(job)
    if (tab?.id !== undefined && (!job.pickerUri || stillShowsPicker(tab, job.pickerUri, job))) {
      await chrome.tabs.remove(tab.id)
    }
  } catch {
    // The user may have already closed the Picker.
  }
  forgetPickerWindow(job)
}

async function newerPickerIsActive(job: PickerJob): Promise<boolean> {
  const starting = activePickerStartsByTab.get(job.targetTabId)
  if (starting && starting.id !== job.id) return true
  const latest = await getLatestJobForTab(job.targetTabId)
  return Boolean(latest && latest.id !== job.id &&
    ['authorizing', 'creating_session', 'picking'].includes(latest.status) &&
    latest.pickerWindowClosedAt === undefined)
}

async function focusTargetTab(job: PickerJob): Promise<void> {
  try {
    if (await newerPickerIsActive(job)) return
    const tab = await chrome.tabs.get(job.targetTabId)
    if (!tab.active) {
      if (await newerPickerIsActive(job)) return
      await chrome.tabs.update(job.targetTabId, { active: true })
    }
    if (tab.windowId !== chrome.windows.WINDOW_ID_NONE) {
      const targetWindow = await chrome.windows.get(tab.windowId)
      if (!targetWindow.focused && !(await newerPickerIsActive(job))) {
        await chrome.windows.update(tab.windowId, { focused: true })
      }
    }
  } catch {
    // The target tab may have closed while the Picker was open.
  }
}

async function reconcilePickerWindow(job: PickerJob): Promise<void> {
  if (job.pickerWindowClosedAt !== undefined) {
    return
  }
  try {
    if (job.pickerTabId !== undefined) {
      const tab = await ownedPickerTab(job)
      if (!tab) {
        if (hasPickerWindow(job) && job.pickerWindowId !== undefined) {
          await chrome.windows.get(job.pickerWindowId)
          markPickerClosed(job)
          requestCompletionCheck(job)
          await putJob(job)
          return
        }
        throw new Error('Picker tab closed')
      }
      if (tab.id !== undefined && tab.id !== job.pickerTabId) {
        job.pickerTabId = tab.id
        await putJob(job)
      }
    } else if (job.pickerWindowId !== undefined) {
      await chrome.windows.get(job.pickerWindowId)
    } else {
      return
    }
  } catch {
    job.pickerWindowId = undefined
    job.pickerTabId = undefined
    job.pickerPresentation = undefined
    markPickerClosed(job)
    requestCompletionCheck(job)
    await putJob(job)
  }
}

async function cleanupSession(job: PickerJob): Promise<void> {
  transfers.delete(job.id)
  const unused = job.pickerPageError?.replacement
  delete job.pickerPageError
  if (unused && unused.id !== job.sessionId) void pickerApi.deleteSession(unused.id).catch(() => undefined)
  if (!job.sessionId) return
  try {
    await pickerApi.deleteSession(job.sessionId)
    job.sessionId = undefined
    if (job.status === 'cancelled') transitionJobSession(job, 'CANCELLED')
    else if (job.status !== 'error') transitionJobSession(job, 'CONSUMED')
    await putJob(job)
  } catch (error) {
    job.warnings.push(
      'Session cleanup failed; Google will expire it automatically: ' +
        friendlyError(error),
    )
    await putJob(job)
  }
  scheduleStandbyPrewarm(true)
}

async function failJob(job: PickerJob, error: unknown): Promise<void> {
  if (terminalStatuses.has(job.status)) return
  job.error = friendlyError(error)
  if (
    !job.sessionState ||
    !['CONSUMED', 'CANCELLED', 'EXPIRED', 'FAILED'].includes(
      job.sessionState,
    )
  ) {
    transitionJobSession(job, 'FAILED')
  }
  await updateJob(job, 'error', job.error)
  await closePickerWindow(job)
  await focusTargetTab(job)
  await cleanupSession(job)
}

// Keep only a per-job digest in session memory. A tab can change chats
// without a document reload while the Google Picker is still open.
async function routeHash(jobId: string, targetUrl: string): Promise<string> {
  const url = new URL(targetUrl)
  const route = [jobId, url.pathname, url.searchParams.get('temporary-chat')]
  const bytes = new TextEncoder().encode(JSON.stringify(route))
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))))
}

async function targetTabExists(job: PickerJob): Promise<boolean> {
  try {
    const tab = await chrome.tabs.get(job.targetTabId)
    if (job.targetKind === 'chatgpt') {
      if (!tab.url?.startsWith('https://chatgpt.com/')) return false
      return !job.targetRouteHash || job.targetRouteHash === await routeHash(job.id, tab.url)
    }
    return true
  } catch {
    return false
  }
}

function filterPickedMedia(job: PickerJob, allItems: PickerJob['mediaItems']) {
  const valid = []
  const seenIds = new Set<string>()
  for (const item of allItems ?? []) {
    const mediaFile = item.mediaFile
    const mimeType = mediaFile?.mimeType?.toLowerCase() ?? ''
    const filename = mediaFile?.filename || item.id

    if (
      (!isVideo(item) && !mimeType.startsWith('image/')) ||
      !mediaFile?.baseUrl
    ) {
      job.warnings.push(filename + ': skipped because it is not a downloadable image or video.')
      continue
    }

    if (seenIds.has(item.id)) {
      job.warnings.push(filename + ': duplicate Picker result was ignored.')
      continue
    }
    seenIds.add(item.id)

    if (isVideo(item)) {
      const status = mediaFile.mediaFileMetadata?.videoMetadata?.processingStatus
      if (status && status !== 'READY') {
        job.warnings.push(filename + ': video is not ready in Google Photos (' + status + '). Try again after processing finishes.')
        continue
      }
      valid.push(item)
      continue
    }
    if (!SUPPORTED_IMAGE_MIME_TYPES.has(mimeType)) {
      job.warnings.push(
        filename + ': uncommon image MIME type ' + mimeType + '; ChatGPT may reject it.',
      )
    } else if (mimeType === 'image/gif') {
      job.warnings.push(
        filename +
          ': OpenAI currently documents non-animated GIF only; animated GIF may be rejected.',
      )
    } else if (!OPENAI_DOCUMENTED_IMAGE_MIME_TYPES.has(mimeType)) {
      job.warnings.push(
        filename +
          ': compatibility mode — OpenAI currently documents PNG, JPEG, and non-animated GIF, so ChatGPT may reject ' +
          mimeType +
          '.',
      )
    }
    valid.push(item)
  }
  return valid
}

function markPickerClosed(job: PickerJob): void {
  const closedAt = epochPerformanceNow()
  job.pickerWindowClosedAt = closedAt
  if (
    !hasPerformancePoint(
      job.performanceTrace,
      performancePoints.pickerDoneDetected,
    )
  ) {
    markPerformance(
      job.performanceTrace,
      performancePoints.pickerDoneDetected,
      { note: 'inferred from official /autoclose tab or window close' },
      closedAt,
    )
  }
  if (
    !hasPerformancePoint(
      job.performanceTrace,
      performancePoints.pickerClosedDetected,
    )
  ) {
    markPerformance(
      job.performanceTrace,
      performancePoints.pickerClosedDetected,
      undefined,
      closedAt,
    )
  }
}

function requestCompletionCheck(job: PickerJob): void {
  completionCoordinator.request(job.id)
  if (!activePolls.has(job.id)) void pollSession(job)
}

function finishPickerWindow(job: PickerJob, restoreFocus: boolean): Promise<void> {
  return pickerCloseFlight.run(job.id, async () => {
    const alarm = pickerCloseAlarmPrefix + job.id
    if (!job.pickerUri && hasPickerWindow(job) && job.sessionId) {
      const session = await (await pickerApiForJob(job.id)).getSession(job.sessionId).catch(() => undefined)
      if (session?.mediaItemsSet && session.pickerUri) job.pickerUri = appendAutoclose(session.pickerUri)
    }
    const focusBeforeClose = job.pickerPresentation === 'app-window' || job.pickerPresentation === 'popup-window'
    if (restoreFocus && focusBeforeClose) await focusTargetTab(job)
    const result = await closeCompletedPicker(job)
    if (result === 'retry') {
      // Keep the owned tab and pinned document across MV3 worker suspension.
      if (job.pickerCloseUntil && Date.now() < job.pickerCloseUntil) {
        await putJob(job)
        await chrome.alarms.create(alarm, { when: Math.min(job.pickerCloseUntil, Date.now() + 30_000) })
      }
      return
    }
    if (result === 'closed' && !hasPerformancePoint(job.performanceTrace, performancePoints.pickerClosedDetected)) {
      markPerformance(job.performanceTrace, performancePoints.pickerClosedDetected)
    }
    forgetPickerWindow(job)
    await putJob(job)
    await chrome.alarms.clear(alarm)
    if (result === 'closed' && restoreFocus && !focusBeforeClose) await focusTargetTab(job)
  })
}

async function finalizeSelection(job: PickerJob): Promise<void> {
  const finalization = finalizationFlight.run(job.id, async () => {
    ensureJobActive(job)
    if (!job.sessionId) {
      throw new UserFacingError('Picker session is missing during completion.')
    }
    job.pickerWindowClosedAt = undefined
    if (job.sessionState !== 'FETCHING_MEDIA') transitionJobSession(job, 'COMPLETING')
    job.status = 'selected'
    job.message = 'Selection complete. Reading selected media metadata…'
    if (job.pickerWindowId !== undefined || job.pickerTabId !== undefined) job.pickerCloseUntil ??= Date.now() + 120_000
    const selectionPersistence = putJob(job)
    void notifyJob(job)
    const closing = finishPickerWindow(job, true).catch(() => undefined)

    transitionJobSession(job, 'FETCHING_MEDIA')
    markPerformance(job.performanceTrace, performancePoints.mediaListStart)
    const api = await pickerApiForJob(job.id)
    const mediaItemsPromise = api.listAllMediaItems(job.sessionId).then((items) => {
      markPerformance(job.performanceTrace, performancePoints.mediaListResponse)
      return items
    })
    const [allItems] = await Promise.all([
      mediaItemsPromise,
      selectionPersistence,
    ])
    ensureJobActive(job)
    job.mediaItems = filterPickedMedia(job, allItems)
    markPerformance(job.performanceTrace, performancePoints.mediaMetadataReady, {
      note: String(job.mediaItems.length) + ' unique media item(s)',
    })

    if (job.mediaItems.length === 0) {
      throw new UserFacingError(
        allItems.length === 0
          ? 'The Picker completed without any selected media.'
          : 'No selected image or video is ready to be sent to ChatGPT.',
      )
    }

    if (!(await targetTabExists(job))) {
      throw new UserFacingError(
        'The target ChatGPT page no longer exists. Open ChatGPT and start again.',
      )
    }

    ensureJobActive(job)
    transitionJobSession(job, 'METADATA_READY')
    job.status = 'ready'
    job.message = message('addingPhotos')
    const readyPersistence = putJob(job)
    await notifyJob(job)
    await readyPersistence
    await closing
  })
  try {
    await finalization
  } finally {
    if (!activePolls.has(job.id)) activePickerApis.delete(job.id)
  }
}

function checkPickerPage(job: PickerJob): void {
  const id = job.sessionId
  if (!id || job.status !== 'picking' || job.pickerPageError) return
  void rejectedPickerDocument(job).then(async rejected => {
    if (!rejected || job.pickerPageError || job.status !== 'picking' || job.sessionId !== id || job.pickerWindowClosedAt !== undefined) return
    job.pickerPageError = rejected
    job.nextPollAt = Date.now()
    await putJob(job)
    completionCoordinator.wake(job.id)
    if (!activePolls.has(job.id)) void pollSession(job)
  }).catch(() => undefined)
}

// Only the polling loop replaces a session. It first checks for a completed
// selection so an error signal cannot race attachment delivery.
async function recoverPickerPage(job: PickerJob, api: PickerApi): Promise<boolean> {
  const rejected = job.pickerPageError
  const tabId = job.pickerTabId
  if (!rejected || !job.sessionId || tabId === undefined || job.pickerWindowClosedAt !== undefined) return false
  const oldId = job.sessionId
  const tab = await chrome.tabs.get(tabId).catch(() => undefined)
  if (!tab || tab.id === job.targetTabId || tab.windowId !== job.pickerWindowId || job.status !== 'picking') return false
  let replacement = rejected.replacement
  // If the worker slept just after navigation, finish adopting the session
  // it already created instead of creating another or closing the new tab.
  const alreadyNavigated = replacement && stillShowsPicker(tab, appendAutoclose(replacement.pickerUri), { ...job, pickerDocumentId: undefined, sessionId: replacement.id })
  if (!alreadyNavigated) {
    if (!job.pickerUri || !stillShowsPicker(tab, job.pickerUri, job)) return false
    if (job.pickerPageRetried) {
      if (await actOnRejectedDocument(tabId, rejected.documentId, rejected.path)) {
        throw new UserFacingError(message('pickerPageRejected'))
      }
      delete job.pickerPageError
      return false
    }
    if (!replacement) {
      replacement = await api.createSession(job.maxItemCount, false)
      if (job.status !== 'picking' || job.pickerWindowClosedAt !== undefined) {
        void api.deleteSession(replacement.id).catch(() => undefined)
        return false
      }
      rejected.replacement = replacement
      await putJob(job)
    }
    if (job.status !== 'picking' || job.pickerWindowClosedAt !== undefined) return false
    const moved = await actOnRejectedDocument(tabId, rejected.documentId, rejected.path, appendAutoclose(replacement.pickerUri))
    if (!moved) {
      delete job.pickerPageError
      void api.deleteSession(replacement.id).catch(() => undefined)
      await putJob(job)
      return false
    }
  }
  if (!replacement || job.status !== 'picking') return false
  job.sessionId = replacement.id
  job.pickerUri = appendAutoclose(replacement.pickerUri)
  job.expireTime = replacement.expireTime
  job.pollingConfig = replacement.pollingConfig
  job.pickerPageRetried = true
  delete job.pickerPageError
  delete job.pickerDocumentId
  delete job.nextPollAt
  delete job.pollDeadline
  completionCoordinator.clear(job.id)
  completionProbesUsed.delete(job.id)
  await putJob(job)
  void api.deleteSession(oldId).catch(() => undefined)
  checkPickerPage(job)
  return true
}

function pollDeadline(job: PickerJob): number {
  const timeout = parseGoogleDuration(job.pollingConfig?.timeoutIn) || 10 * 60_000
  const expireAt = Date.parse(job.expireTime ?? '')
  return job.pollDeadline ??= Math.min(Number.isFinite(expireAt) ? expireAt : Infinity, Date.now() + timeout)
}

async function pollSession(job: PickerJob): Promise<void> {
  if (activePolls.has(job.id) || !job.sessionId) return
  activePolls.add(job.id)

  try {
    let deadline = pollDeadline(job)
    let consecutiveFailures = 0

    while (Date.now() < deadline) {
      if (terminalStatuses.has(job.status) || !job.sessionId) return
      const configuredInterval = parseGoogleDuration(
        job.pollingConfig?.pollInterval,
      )
      const interval = configuredInterval > 0 ? configuredInterval : 2000
      const delay = Math.max(interval, pollRetryDelays[consecutiveFailures]!)
      const nextPollAt = Math.min(job.nextPollAt ?? Date.now() + delay, deadline)
      if (nextPollAt - Date.now() >= 25_000) {
        // The worker can go idle during a long server-requested interval.
        job.nextPollAt = nextPollAt
        await putJob(job)
        await chrome.alarms.create(pickerPollAlarmPrefix + job.id, { when: nextPollAt })
      }
      const wakeReason = await completionCoordinator.wait(job.id, Math.max(0, (job.nextPollAt ?? nextPollAt) - Date.now()))
      job.nextPollAt = undefined
      if (terminalStatuses.has(job.status) || !job.sessionId) return
      if (Date.now() >= deadline) break
      if (wakeReason === 'completion') {
        if (consecutiveFailures > 0 || completionProbesUsed.has(job.id)) continue
        completionProbesUsed.add(job.id)
        markPerformance(
          job.performanceTrace,
          performancePoints.completionFastPathStart,
        )
      }

      markPerformance(job.performanceTrace, performancePoints.sessionGetStart)
      let session: PickingSession
      try {
        session = await (await pickerApiForJob(job.id)).getSession(job.sessionId)
        consecutiveFailures = 0
      } catch (error) {
        if (job.pickerPageError && sessionAccessEnded(error) && await recoverPickerPage(job, await pickerApiForJob(job.id))) {
          consecutiveFailures = 0
          deadline = pollDeadline(job)
          continue
        }
        const reason = pickerDiagnosticCode(error)
        const lostResponse = reason === 'PICKER_API_NETWORK_ERROR' || reason === 'PICKER_API_TIMEOUT'
        if (!lostResponse || consecutiveFailures >= pollRetryDelays.length - 1) throw error
        consecutiveFailures += 1
        continue
      }
      if (terminalStatuses.has(job.status)) return
      markPerformance(job.performanceTrace, performancePoints.sessionGetResponse)
      job.pollingConfig = session.pollingConfig
      job.expireTime = session.expireTime

      if (session.mediaItemsSet) {
        if (!job.pickerUri && session.pickerUri) job.pickerUri = appendAutoclose(session.pickerUri)
        if (
          !hasPerformancePoint(
            job.performanceTrace,
            performancePoints.pickerDoneDetected,
          )
        ) {
          markPerformance(
            job.performanceTrace,
            performancePoints.pickerDoneDetected,
            { note: 'detected by official session polling' },
          )
        }
        markPerformance(job.performanceTrace, performancePoints.mediaItemsSet)
        await finalizeSelection(job)
        return
      }

      if (job.pickerPageError && await recoverPickerPage(job, await pickerApiForJob(job.id))) {
        deadline = pollDeadline(job)
        continue
      }

      await reconcilePickerWindow(job)
      if (terminalStatuses.has(job.status)) return
      if (
        pickerCloseIsSettled(
          job.pickerWindowClosedAt,
          Date.now(),
          interval,
        )
      ) {
        transitionJobSession(job, 'CANCELLED')
        await updateJob(
          job,
          'cancelled',
          'Google Photos Picker was closed before a selection was completed.',
        )
        await closePickerWindow(job)
        await focusTargetTab(job)
        await cleanupSession(job)
        return
      }

      await updateJob(
        job,
        'picking',
        'Google Photos Picker is open. Choose one or more photos and click Done.',
      )
    }

    if (terminalStatuses.has(job.status)) return
    if (job.expireTime && Date.now() >= Date.parse(job.expireTime)) {
      transitionJobSession(job, 'EXPIRED')
    }
    throw new UserFacingError(
      'Google Photos Picker timed out before the selection was completed.',
    )
  } catch (error) {
    if (!terminalStatuses.has(job.status)) await failJob(job, error)
  } finally {
    activePolls.delete(job.id)
    void chrome.alarms.clear(pickerPollAlarmPrefix + job.id)
    completionCoordinator.clear(job.id)
    completionProbesUsed.delete(job.id)
    activePickerApis.delete(job.id)
  }
}

function observePickerTabForClick(
  tab: chrome.tabs.Tab,
  clickStartedAt?: number,
): void {
  if (tab.id === undefined) return
  const tabId = tab.id
  let loadingLogged = false

  const logLoading = () => {
    if (loadingLogged) return
    loadingLogged = true
    debugEpochTimestamp('Picker tab status=loading')
  }
  const logComplete = () => {
    debugEpochTimestamp('Picker tab status=complete')
    debugEpochLatency('click → picker tab complete', clickStartedAt)
  }

  if (tab.status === 'complete') {
    logComplete()
    return
  }
  logLoading()

  const onUpdated = (
    updatedTabId: number,
    changeInfo: { status?: string },
  ) => {
    if (updatedTabId !== tabId) return
    if (changeInfo.status === 'loading') logLoading()
    if (changeInfo.status === 'complete') {
      cleanup()
      logComplete()
    }
  }
  const onRemoved = (removedTabId: number) => {
    if (removedTabId !== tabId) return
    cleanup()
  }
  const cleanup = () => {
    chrome.tabs.onUpdated.removeListener(onUpdated)
    chrome.tabs.onRemoved.removeListener(onRemoved)
  }
  chrome.tabs.onUpdated.addListener(onUpdated)
  chrome.tabs.onRemoved.addListener(onRemoved)
}

async function focusExistingPicker(
  job: PickerJob,
  clickStartedAt?: number,
): Promise<boolean> {
  try {
    if (job.pickerTabId !== undefined) {
      const tab = await chrome.tabs.get(job.pickerTabId)
      markPerformance(job.performanceTrace, performancePoints.pickerActivateStart)
      if (!tab.active) {
        await chrome.tabs.update(job.pickerTabId, { active: true })
      }
      if (tab.windowId !== chrome.windows.WINDOW_ID_NONE) {
        const pickerWindow = await chrome.windows.get(tab.windowId)
        if (!pickerWindow.focused) {
          await chrome.windows.update(tab.windowId, { focused: true })
        }
      }
      markPerformance(job.performanceTrace, performancePoints.pickerVisible)
      observePickerTabForClick(tab, clickStartedAt)
      debugEpochLatency('click → existing Picker focused', clickStartedAt)
      return true
    }
    if (job.pickerWindowId !== undefined) {
      await chrome.windows.update(job.pickerWindowId, { focused: true })
      debugEpochLatency('click → existing Picker focused', clickStartedAt)
      return true
    }
  } catch {
    return false
  }
  return false
}

async function openPickerWindow(
  job: PickerJob,
  pickerUri: string,
  clickStartedAt?: number,
): Promise<void> {
  transitionJobSession(job, 'OPENING')
  markPerformance(job.performanceTrace, performancePoints.pickerActivateStart)
  debugEpochTimestamp('Picker launch start')
  debugEpochLatency('click → picker navigation started', clickStartedAt)
  const pickerWindow = await launchPicker(job, pickerUri)
  if (!pickerWindow || pickerWindow.id === undefined) {
    throw new UserFacingError(
      'The browser blocked the Google Photos Picker window.',
    )
  }
  if (terminalStatuses.has(job.status)) {
    const picker = pickerWindow.tabs?.[0]
    if (picker?.id !== undefined && picker.id !== job.targetTabId) await chrome.tabs.remove(picker.id).catch(() => undefined)
    ensureJobActive(job)
  }
  debugEpochLatency('click → window created', clickStartedAt)
  markPerformance(job.performanceTrace, performancePoints.pickerVisible)
  transitionJobSession(job, 'VISIBLE')
  job.pickerWindowId = pickerWindow.id
  job.pickerPresentation = pickerWindow.type === 'app' ? 'app-window'
    : pickerWindow.type === 'normal' ? 'tab' : 'popup-window'
  const pickerTab = pickerWindow.tabs?.[0] ?? (await chrome.tabs.query({ windowId: pickerWindow.id }).catch(() => []))[0]
  if (pickerTab?.id !== undefined) {
    job.pickerTabId = pickerTab.id
    rememberPickerDocument(job, pickerTab)
    observePickerTabForClick(pickerTab, clickStartedAt)
  }
}

async function beginPicker(
  job: PickerJob,
  clickStartedAt?: number,
  standby?: StandbyPickerSession,
): Promise<'standby' | 'fallback'> {
  try {
    ensureJobActive(job)
    const click = await authorizePickerClick()
    ensureJobActive(job)
    if (accountChange) throw new UserFacingError(message('accountChangeInProgress'))
    connectionActive = true
    let authorization = click.authorization
    const bindApi = async () => {
      ensureJobActive(job)
      const api = new PickerApi(await createAuthorizedFetchSession(authorization.token))
      activePickerApis.set(job.id, Promise.resolve(api))
      return api
    }
    let api = await bindApi()
    const recover = async (error: unknown) => {
      ensureJobActive(job)
      authorization = await click.recover(error)
      api = await bindApi()
      return api
    }

    const checkPrepared = async (candidate: StandbyPickerSession): Promise<PickingSession | undefined> => {
      if (candidate.accountKey !== authorization.accountKey) return
      job.sessionId = candidate.sessionId
      if (!standbyCanLaunch(candidate)) return
      let current
      try {
        current = await getLaunchableSession(api, candidate.sessionId)
      } catch (error) {
        await recover(error)
        if (candidate.accountKey !== authorization.accountKey) return
        if (!standbyCanLaunch(candidate)) return
        current = await getLaunchableSession(api, candidate.sessionId)
      }
      if (!current || !standbyCanLaunch({ ...candidate, expireTime: current.expireTime })) return
      return current
    }
    const create = async (client: PickerApi) => {
      ensureJobActive(job)
      const session = await client.createSession(job.maxItemCount, false)
      job.sessionId = session.id
      if (terminalStatuses.has(job.status)) {
        await cleanupSession(job)
        ensureJobActive(job)
      }
      await markGooglePhotosReady(message('pickerReadyDetail'), session.expireTime)
      return session
    }
    const prepared = standby && await checkPrepared(standby)
    ensureJobActive(job)
    let session = prepared
    if (!session) {
      if (standby && job.sessionId === standby.sessionId) {
        job.sessionId = undefined
        if (standby.accountKey === authorization.accountKey) {
          void api.deleteSession(standby.sessionId).catch(() => undefined)
        }
      }
      job.status = 'creating_session'
      await putJob(job)
      const startedAt = performance.now()
      try {
        session = await authorizeAndCreatePickerSession(async () => api, create, recover)
      } catch (error) {
        await recordPickerApiError(error)
        throw error
      } finally {
        debugLatency('session create latency', startedAt)
      }
    }

    ensureJobActive(job)
    transitionJobSession(job, 'READY')
    job.expireTime = session.expireTime
    job.pollingConfig = session.pollingConfig
    job.pickerUri = appendAutoclose(session.pickerUri)
    await putJob(job)
    await openPickerWindow(job, job.pickerUri, clickStartedAt)
    ensureJobActive(job)
    job.status = 'picking'
    transitionJobSession(job, 'WAITING_SELECTION')
    job.message =
      'Google Photos Picker is open. Choose one or more photos and click Done.'
    await putJob(job)
    void notifyJob(job)
    checkPickerPage(job)
    void pollSession(job)
    return prepared ? 'standby' : 'fallback'
  } catch (error) {
    activePickerApis.delete(job.id)
    await failJob(job, error)
    throw error
  }
}

async function resolveTarget(
  request: Extract<RuntimeRequest, { type: 'START_PICKER' }>,
  sender: chrome.runtime.MessageSender,
): Promise<{ tabId: number; kind: TargetKind; targetUrl: string }> {
  const tabId = request.targetTabId ?? sender.tab?.id
  if (tabId === undefined) {
    throw new UserFacingError('No target browser tab was provided.')
  }
  const tab = await chrome.tabs.get(tabId)
  const targetUrl =
    sender.tab?.id === tabId && sender.url ? sender.url : tab.url
  const inferredKind: TargetKind = targetUrl?.startsWith('https://chatgpt.com/')
    ? 'chatgpt'
    : 'test'
  const kind = request.targetKind ?? inferredKind
  if (import.meta.env.MODE === 'production' && kind !== 'chatgpt') throw new UserFacingError(message('openChatGptFirst'))

  if (kind === 'chatgpt' && !targetUrl?.startsWith('https://chatgpt.com/')) {
    throw new UserFacingError(
      'Open https://chatgpt.com in the active tab before selecting photos.',
    )
  }
  if (
    kind === 'test' &&
    !targetUrl?.startsWith(chrome.runtime.getURL(''))
  ) {
    throw new UserFacingError('Invalid extension target.')
  }
  return { tabId, kind, targetUrl: tab.url ?? targetUrl ?? '' }
}

async function startPicker(
  request: Extract<RuntimeRequest, { type: 'START_PICKER' }>,
  sender: chrome.runtime.MessageSender,
): Promise<RuntimeResponse> {
  if (accountChange) throw new UserFacingError(message('accountChangeInProgress'))
  const generation = authMaintenanceGeneration
  debugEpochTimestamp(
    'click timestamp',
    request.clickStartedAt ?? performance.timeOrigin + performance.now(),
  )
  const { tabId, kind, targetUrl } = await resolveTarget(request, sender)
  const existing = await getLatestJobForTab(tabId)
  if (existing?.status === 'picking' && existing.expireTime && Date.parse(existing.expireTime) <= Date.now()) {
    // A suspended worker's polling timer may not have fired yet. Keep the
    // old window identifiers for cleanup and start the click independently.
    requestCompletionCheck(existing)
  } else if (existing && !terminalStatuses.has(existing.status)) {
    const disposition = pickerStartDisposition(
      existing.status,
      activePickerStartsByTab.get(tabId)?.id === existing.id,
    )
    if (disposition === 'focus-existing') {
      const focused = await focusExistingPicker(
        existing,
        request.clickStartedAt,
      )
      if (focused) {
        checkPickerPage(existing)
        void notifyJob(existing)
        return {
          ok: true,
          jobId: existing.id,
          job: publicJob(existing),
          pickerOpened: true,
          pickerReused: true,
        }
      }
      // Closing can mean either cancellation or Google's /autoclose after
      // Done. Continue checking the old session without blocking a new Picker.
      if (existing.pickerWindowClosedAt === undefined) {
        markPickerClosed(existing)
        existing.pickerWindowId = undefined
        existing.pickerTabId = undefined
        existing.pickerPresentation = undefined
        void putJob(existing).catch(() => undefined)
      }
      requestCompletionCheck(existing)
    } else if (disposition === 'wait') {
      void notifyJob(existing)
      return {
        ok: true,
        jobId: existing.id,
        job: publicJob(existing),
        pickerOpened: false,
        pickerReused: true,
      }
    } else {
      await cancelOrphanedPickerStart(existing)
    }
  }

  const requestedMaximum =
    request.maxItemCount ?? DEFAULT_MAX_ITEM_COUNT
  if (
    !Number.isInteger(requestedMaximum) ||
    requestedMaximum < 1 ||
    requestedMaximum > MAX_ITEM_COUNT
  ) {
    throw new UserFacingError(
      'Maximum photo count must be an integer from 1 to ' +
        MAX_ITEM_COUNT +
        '.',
    )
  }

  if (generation !== authMaintenanceGeneration) throw new UserFacingError(message('accountChangeInProgress'))
  const concurrentStart = activePickerStartsByTab.get(tabId)
  if (concurrentStart) {
    return {
      ok: true,
      jobId: concurrentStart.id,
      job: publicJob(concurrentStart),
      pickerOpened: false,
      pickerReused: true,
    }
  }

  const now = Date.now()
  const job: PickerJob = {
    id: crypto.randomUUID(),
    targetTabId: tabId,
    targetKind: kind,
    status: 'authorizing',
    sessionState: 'CREATING',
    message: message('openingGooglePhotos'),
    createdAt: now,
    updatedAt: now,
    maxItemCount: requestedMaximum,
    warnings: [],
  }
  job.performanceTrace = createPerformanceTrace(job.id, request.clickStartedAt)
  activePickerStartsByTab.set(tabId, job)
  try {
    if (kind === 'chatgpt') job.targetRouteHash = await routeHash(job.id, targetUrl)
    if (generation !== authMaintenanceGeneration) throw new UserFacingError(message('accountChangeInProgress'))
    await putJob(job)
    const taken =
      kind === 'chatgpt'
        ? await takeStandbySession(requestedMaximum)
        : { standby: undefined }
    const standby = taken.standby
    const pickerMode = await beginPicker(
      job,
      request.clickStartedAt,
      standby,
    )
    if (kind === 'chatgpt') scheduleStandbyPrewarm(true)
    return {
      ok: true,
      jobId: job.id,
      job: publicJob(job),
      pickerOpened: true,
      pickerMode,
    }
  } finally {
    if (kind === 'chatgpt') scheduleAuthMaintenance()
    if (activePickerStartsByTab.get(tabId)?.id === job.id) {
      activePickerStartsByTab.delete(tabId)
    }
  }
}

async function cancelActiveJobsForAuthorizationChange(): Promise<void> {
  for (const job of await getAllJobs()) {
    if (terminalStatuses.has(job.status)) continue
    if (
      job.sessionState === 'CONSUMED' ||
      job.sessionState === 'CANCELLED' ||
      job.sessionState === 'EXPIRED' ||
      job.sessionState === 'FAILED'
    ) {
      continue
    }
    try {
      transitionJobSession(job, 'CANCELLED')
      activeStreams.get(job.id)?.abort()
      await updateJob(
        job,
        'cancelled',
        'Google account connection changed. The previous Picker was closed.',
      )
      await closePickerWindow(job)
      await cleanupSession(job)
    } catch (error) {
      debugEvent('could not fully clean up Picker during account change', {
        jobId: job.id,
        error: friendlyError(error),
      })
    }
  }
}

function changeAccount(kind: AccountChange): Promise<void> {
  if (accountChange?.kind === kind) return accountChange.finished
  if (accountChange && kind !== 'disconnect') throw new UserFacingError(message('accountChangeInProgress'))
  const generation = ++authMaintenanceGeneration
  const finished = (async () => {
    transfers.clear()
    await cancelActiveJobsForAuthorizationChange()
    if (standbyCreation) await standbyCreation
    await discardStandbySession().catch(error => {
      if (kind !== 'disconnect') throw error
    })
    if (generation !== authMaintenanceGeneration) throw new UserFacingError(message('accountChangeInProgress'))
    if (kind === 'disconnect') {
      try {
        await disconnectGooglePhotos()
      } finally {
        connectionActive = false
        for (const job of await getAllJobs()) {
          await chrome.alarms.clear(pickerPollAlarmPrefix + job.id)
          await chrome.alarms.clear(pickerCloseAlarmPrefix + job.id)
        }
        await forgetJobs()
        await chrome.storage.session.remove(['gpfcGooglePhotosReadiness', 'gpfcStandbyPickerSession', 'gpfcGoogleWebOAuth'])
        await chrome.alarms.clear(AUTH_RENEWAL_ALARM)
        await chrome.alarms.clear(STANDBY_SESSION_ALARM)
      }
    } else {
      await connectGooglePhotos(true, kind === 'chrome-profile' ? kind : undefined)
      if (generation === authMaintenanceGeneration) connectionActive = true
    }
  })().finally(() => {
    if (generation !== authMaintenanceGeneration) return
    accountChange = undefined
    // A cancelled switch leaves the previous account connected.
    scheduleAuthMaintenance()
  })
  accountChange = { kind, finished }
  return finished
}

async function checkAuthReuse(): Promise<RuntimeResponse> {
  const first = await getGoogleAuthorization(false)
  const ownerApi = new PickerApi(await createAuthorizedFetchSession(first.token))
  const session = await ownerApi.createSession(1, false)
  try {
    const second = await checkSilentRenewal(first)
    if (second.provider !== first.provider || second.accountKey !== first.accountKey) {
      throw new UserFacingError(message('accountChangeInProgress'))
    }
    const secondApi = new PickerApi(await createAuthorizedFetchSession(second.token))
    const result = await secondApi.getSession(session.id)
    if (!session.id || result.id !== session.id) throw new UserFacingError(message('authorizationFailed'))
    return { ok: true, verifiedProvider: second.provider, webAccountUnbound: second.provider === 'google-chooser' && !second.hasRenewalHint }
  } finally {
    await ownerApi.deleteSession(session.id)
  }
}

function isRuntimeRequest(value: unknown): value is RuntimeRequest {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  const type = (value as { type: unknown }).type
  return [
    'BEGIN_TRANSFER', 'VERIFY_HANDOFF',
    'START_PICKER',
    'WARM_PICKER',
    'GET_JOB',
    'GET_CONFIG',
    'GET_AUTH_STATE',
    'CHECK_AUTH_REUSE',
    'CONNECT_AUTH',
    'DISCONNECT_AUTH',
    'ATTACH_RESULT',
    'CANCEL_JOB',
    'CLEAR_AUTH',
  ].includes(String(type))
}

function inactiveState() {
  return {
    status: 'disconnected' as const, connected: false, authorized: false,
    message: message('beforeConnect'), accountSelection: 'google-chooser' as const,
    canChooseProvider: isOAuthConfigured() && isGoogleAccountChooserConfigured() && isChromeClientConfigured(),
  }
}

async function handleRequest(
  request: RuntimeRequest,
  sender: chrome.runtime.MessageSender,
): Promise<RuntimeResponse> {
  if (!await privacyReady) throw new UserFacingError(message('requestExpired'))
  const fromChat = sender.url?.startsWith('https://chatgpt.com/') && sender.frameId === 0
  const control = sender.url === chrome.runtime.getURL('options.html') || sender.url === chrome.runtime.getURL('popup.html')
  const testPage = import.meta.env.MODE !== 'production' && sender.url?.startsWith(chrome.runtime.getURL('test.html'))
  if (request.type === 'GET_CONFIG' && sender.url === chrome.runtime.getURL('picker-finished.html')) return { ok: true, oauthConfigured: isOAuthConfigured() }
  if (!control && !fromChat && !testPage) throw new UserFacingError(message('useConnectionSettings'))
  if (fromChat && ('targetTabId' in request && request.targetTabId !== undefined && request.targetTabId !== sender.tab?.id ||
    ['GET_AUTH_STATE', 'CONNECT_AUTH', 'DISCONNECT_AUTH', 'CLEAR_AUTH', 'GET_CONFIG'].includes(request.type))) {
    throw new UserFacingError(message('useConnectionSettings'))
  }
  if (!connectionActive) {
    if (request.type === 'GET_AUTH_STATE') return { ok: true, authState: inactiveState() }
    if (request.type === 'WARM_PICKER' || request.type === 'GET_JOB') return { ok: true }
    if (!['GET_CONFIG', 'START_PICKER', 'CONNECT_AUTH', 'DISCONNECT_AUTH', 'CLEAR_AUTH'].includes(request.type)) {
      throw new UserFacingError(message('requestExpired'))
    }
  }
  switch (request.type) {
    case 'BEGIN_TRANSFER':
    case 'VERIFY_HANDOFF': {
      const job = await getJob(request.jobId)
      const documentId = sender.documentId
      if (!fromChat || !documentId || sender.frameId !== 0 || !job || job.targetTabId !== sender.tab?.id || accountChange) {
        throw new UserFacingError(message('requestExpired'))
      }
      const generation = authMaintenanceGeneration
      const validTarget = await targetTabExists(job)
      if (generation !== authMaintenanceGeneration || !connectionActive || accountChange) return { ok: true, approved: false }
      if (!validTarget) {
        await handleRequest({ type: 'CANCEL_JOB', jobId: job.id }, sender)
        throw new UserFacingError(message('requestExpired'))
      }
      const permit = transfers.get(job.id)
      if (request.type === 'VERIFY_HANDOFF') {
        if (job.status !== 'attaching' || permit?.documentId !== documentId || !permit.claimed) {
          return { ok: true, approved: false }
        }
        transfers.delete(job.id)
        return { ok: true, approved: true }
      }
      // Picker Done is the user's action. Bind the download to this document
      // without opening another window or accepting a result from another tab.
      if (job.status !== 'ready' || !job.mediaItems?.length || activeStreams.has(job.id)) {
        return { ok: true, approved: false }
      }
      transfers.set(job.id, { documentId, claimed: false })
      return { ok: true, approved: true }
    }
    case 'START_PICKER':
      if (!isOAuthConfigured()) throw new UserFacingError(message('developmentBuildNotConfigured'))
      return startPicker(request, sender)
    case 'WARM_PICKER':
      scheduleAuthMaintenance()
      await prewarmStandbySession(false)
      return { ok: true }
    case 'GET_JOB': {
      const tabId = request.targetTabId ?? sender.tab?.id
      if (tabId === undefined) return { ok: true }
      const job = await getLatestJobForTab(tabId)
      if (job) await cancelOrphanedPickerStart(job)
      const readyJobs = (await getAllJobs())
        .filter((item) => item.targetTabId === tabId && item.status === 'ready')
        .sort((left, right) => left.createdAt - right.createdAt)
        .map(publicJob)
      return { ok: true, job: job ? publicJob(job) : undefined, readyJobs }
    }
    case 'GET_CONFIG':
      return {
        ok: true,
        extensionId: chrome.runtime.id,
        clientId: getManifestClientId(),
        oauthConfigured: isOAuthConfigured(),
      }
    case 'GET_AUTH_STATE': {
      const authState = await getGoogleAuthState()
      scheduleAuthMaintenance()
      if (authState.status === 'checking') scheduleStandbyPrewarm(false)
      return { ok: true, authState }
    }
    case 'CHECK_AUTH_REUSE':
      if (sender.url !== chrome.runtime.getURL('options.html')) throw new UserFacingError(message('useConnectionSettings'))
      if (accountChange) throw new UserFacingError(message('accountChangeInProgress'))
      reuseCheck ??= checkAuthReuse().finally(() => { reuseCheck = undefined })
      return reuseCheck
    case 'CONNECT_AUTH':
      if (!isOAuthConfigured()) throw new UserFacingError(message('developmentBuildNotConfigured'))
      if (request.provider === 'chrome-profile') {
        if (sender.url !== chrome.runtime.getURL('options.html')) {
          throw new UserFacingError(message('useConnectionSettings'))
        }
        await changeAccount('chrome-profile')
      } else if (request.force) {
        await changeAccount('switch')
      } else {
        if (accountChange) throw new UserFacingError(message('accountChangeInProgress'))
        const generation = authMaintenanceGeneration
        await connectGooglePhotos()
        if (generation !== authMaintenanceGeneration) throw new UserFacingError(message('accountChangeInProgress'))
        connectionActive = true
        scheduleAuthMaintenance()
      }
      await prewarmStandbySession(false)
      return { ok: true, authState: await getGoogleAuthState() }
    case 'DISCONNECT_AUTH':
    case 'CLEAR_AUTH':
      await changeAccount('disconnect')
      return { ok: true, authState: inactiveState() }
    case 'CANCEL_JOB': {
      const job = await getJob(request.jobId)
      if (!job || (fromChat && job.targetTabId !== sender.tab?.id)) throw new UserFacingError('Picker job was not found.')
      if (terminalStatuses.has(job.status)) return { ok: true, job: publicJob(job) }
      transitionJobSession(job, 'CANCELLED')
      activeStreams.get(job.id)?.abort()
      await updateJob(job, 'cancelled', 'Picker job cancelled.')
      await closePickerWindow(job)
      await focusTargetTab(job)
      await cleanupSession(job)
      return { ok: true, job: publicJob(job) }
    }
    case 'ATTACH_RESULT': {
      const job = await getJob(request.jobId)
      if (!job || (fromChat && job.targetTabId !== sender.tab?.id)) throw new UserFacingError('Picker job was not found.')
      if (terminalStatuses.has(job.status)) return { ok: true, job: publicJob(job) }
      if (job.status !== 'attaching') {
        throw new UserFacingError('The photo download has not finished yet.')
      }
      const { performanceEntries, ...attachment } = request.result
      job.attachment = attachment
      if (performanceEntries) {
        job.performanceTrace = {
          operationId: job.id,
          entries: performanceEntries,
        }
      }
      if (
        request.result.method === 'none' ||
        request.result.attempted === 0
      ) {
        job.error = request.result.detail
        await updateJob(job, 'error', request.result.detail)
      } else {
        const verification = request.result.verified
          ? 'ChatGPT attachment UI changed.'
          : 'Files were handed to ChatGPT, but its attachment UI could not be verified.'
        await updateJob(
          job,
          'complete',
          String(request.result.attempted) +
            ' media file(s) handed to ChatGPT via ' +
            request.result.method +
            '. ' +
            verification,
        )
      }
      await cleanupSession(job)
      return { ok: true, job: publicJob(job) }
    }
  }
}

chrome.runtime.onMessage.addListener(
  (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: RuntimeResponse) => void,
  ) => {
    if (!isRuntimeRequest(message)) return false

    void handleRequest(message, sender)
      .then(sendResponse)
      .catch((error: unknown) => {
        sendResponse({ ok: false, error: friendlyError(error) })
      })
    return true
  },
)

chrome.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith('gpfc-download:')) return
  const jobId = port.name.slice('gpfc-download:'.length)
  let portDisconnected = false
  let portController: AbortController | undefined
  port.onDisconnect.addListener(() => {
    portDisconnected = true
    portController?.abort()
  })

  port.onMessage.addListener((command: DownloadPortMessage) => {
    if (command.type !== 'START_DOWNLOAD' || activeStreams.has(jobId)) return
    const streamController = new AbortController()
    portController = streamController
    activeStreams.set(jobId, streamController)
    let downloadJob: PickerJob | undefined

    void (async () => {
      if (!await privacyReady || !connectionActive || accountChange) throw new UserFacingError(message('requestExpired'))
      const job = await getJob(jobId)
      if (!job) throw new UserFacingError('Picker download job was not found.')
      if (port.sender?.tab?.id !== job.targetTabId) {
        throw new UserFacingError('Download request came from the wrong tab.')
      }
      if (job.status !== 'ready' && job.status !== 'downloading') {
        throw new UserFacingError(
          'Picker job is not ready for download (status: ' + job.status + ').',
        )
      }
      if (job.targetKind === 'chatgpt' || import.meta.env.MODE === 'production') {
        const permit = transfers.get(job.id)
        if (!permit || permit.claimed || permit.documentId !== port.sender?.documentId ||
          port.sender.frameId !== 0 || !port.sender.url?.startsWith('https://chatgpt.com/')) throw new UserFacingError(message('requestExpired'))
        permit.claimed = true
      }
      downloadJob = job
      if (portDisconnected) streamController.abort()
      streamController.signal.throwIfAborted()

      await updateJob(
        job,
        'downloading',
        'Downloading selected images and videos into browser memory…',
      )
      await streamJobToPort(
        port,
        job,
        command.supportsBinary === true,
        streamController.signal,
        undefined,
        async (result) => {
          ensureJobActive(job)
          if (result.downloaded === 0) {
            throw new UserFacingError(
              'No media could be downloaded. ' + result.skipped.join(' | '),
            )
          }
          if (result.skipped.length > 0) job.warnings.push(...result.skipped)
          // Persist before releasing files to the receiver. Keep the Picker
          // session alive until its attachment acknowledgement so retries work.
          await updateJob(job, 'attaching', 'Adding downloaded media to ChatGPT…')
          ensureJobActive(job)
        },
      )
    })()
      .catch(async (error: unknown) => {
        const job = downloadJob
        if (job && terminalStatuses.has(job.status)) return
        if (job) {
          if (portDisconnected) {
            await updateJob(
              job,
              'ready',
              'The download connection closed. Reload ChatGPT to retry.',
            )
          } else {
            await failJob(job, error)
          }
        }
        try {
          const message: DownloadPortMessage = {
            type: 'STREAM_ERROR',
            error: friendlyError(error),
          }
          port.postMessage(message)
        } catch {
          // The receiving tab closed.
        }
      })
      .finally(() => activeStreams.delete(jobId))
  })
})

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!connectionActive) return
  if ((!change.url && change.status !== 'complete') || !tab.url?.startsWith('https://photos.google.com/')) return
  void getAllJobs().then(async jobs => {
    const job = jobs.find(job => job.pickerTabId === tabId)
    if (!job) return
    if (job.pickerCloseUntil && change.status === 'complete') {
      await finishPickerWindow(job, false)
    } else if (['authorizing', 'creating_session', 'picking'].includes(job.status) && rememberPickerDocument(job, tab)) {
      await putJob(job)
    }
    // Google's app may switch from an opaque launch URL to its session path
    // with history.replaceState after the tab has already finished loading.
    checkPickerPage(job)
  }).catch(() => undefined)
})

chrome.windows.onRemoved.addListener((windowId) => {
  if (!connectionActive) return
  void (async () => {
    for (const job of await getAllJobs()) {
      if (job.pickerWindowId === windowId && job.status === 'picking') {
        if (job.pickerUri && job.pickerTabId !== undefined) {
          const tab = await chrome.tabs.get(job.pickerTabId).catch(() => undefined)
          if (tab && tab.windowId !== windowId && stillShowsPicker(tab, job.pickerUri, job)) {
            job.pickerWindowId = tab.windowId
            await putJob(job)
            continue
          }
        }
        markPickerClosed(job)
        job.pickerWindowId = undefined
        job.pickerTabId = undefined
        job.pickerPresentation = undefined
        requestCompletionCheck(job)
        await putJob(job)
      }
    }
  })()
}, { windowTypes: ['normal', 'popup', 'app'] })

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  if (!connectionActive) return
  void getAllJobs().then(async jobs => {
    const job = jobs.find(job => job.pickerTabId === removedTabId && hasPickerWindow(job))
    if (!job || addedTabId === job.targetTabId) return
    const replacement = await chrome.tabs.get(addedTabId)
    if (replacement.windowId !== job.pickerWindowId) return
    job.pickerTabId = addedTabId
    rememberPickerDocument(job, replacement)
    await putJob(job)
  }).catch(() => undefined)
})

chrome.tabs.onRemoved.addListener((tabId) => {
  if (!connectionActive) return
  void (async () => {
    for (const job of await getAllJobs()) {
      if (
        job.pickerTabId === tabId &&
        job.status === 'picking'
      ) {
        if (hasPickerWindow(job)) {
          const replacement = await ownedPickerTab(job)
          if (replacement?.id !== undefined && replacement.id !== tabId) {
            job.pickerTabId = replacement.id
            await putJob(job)
            continue
          }
        }
        // A tab removal can precede a replacement or the actual window removal.
        // Keep the window ID available to verified selection cleanup.
        markPickerClosed(job)
        requestCompletionCheck(job)
        await putJob(job)
      }
    }

  })().catch(() => undefined)
})

chrome.alarms.onAlarm.addListener((alarm) => {
  void privacyReady.then(ok => { if (ok && connectionActive) handleAlarm(alarm) })
})

function handleAlarm(alarm: chrome.alarms.Alarm) {
  if (alarm.name.startsWith(pickerCloseAlarmPrefix)) {
    void getJob(alarm.name.slice(pickerCloseAlarmPrefix.length)).then(job => {
      if (job?.pickerCloseUntil) return finishPickerWindow(job, false)
    }).catch(() => undefined)
    return
  }
  if (alarm.name.startsWith(pickerPollAlarmPrefix)) {
    void getJob(alarm.name.slice(pickerPollAlarmPrefix.length)).then(job => {
      if (job?.status === 'picking') return pollSession(job)
    }).catch(() => undefined)
    return
  }
  if (alarm.name === AUTH_RENEWAL_ALARM) {
    scheduleAuthMaintenance()
    return
  }
  if (alarm.name !== STANDBY_SESSION_ALARM) return
  void (async () => {
    const standby = await withStandbySessionLock(readStandbySession)
    if (
      standby &&
      !standby.used &&
      !standbyIsUsable(standby, DEFAULT_MAX_ITEM_COUNT)
    ) {
      await discardStandbySession(standby.sessionId)
    }
    try {
      const tabs = await chrome.tabs.query({ url: 'https://chatgpt.com/*' })
      if (tabs.length > 0) {
        scheduleStandbyPrewarm(false)
      }
    } catch {
      // A future ChatGPT page load will request the next prewarm.
    }
  })()
}

async function resumeJobs(): Promise<void> {
  await loadJobs()
  await retirePreloadedPicker()
  for (const job of await getAllJobs()) {
    if (job.pickerCloseUntil && job.status !== 'selected') void finishPickerWindow(job, false).catch(() => undefined)
    if (job.status === 'picking' && job.sessionId) {
      checkPickerPage(job)
      void pollSession(job)
    } else if (job.status === 'selected' && job.sessionId) {
      void finalizeSelection(job).catch((error: unknown) => failJob(job, error))
    } else if (job.status === 'ready') {
      await notifyJob(job)
    } else if (job.status === 'attaching') {
      await updateJob(
        job,
        'error',
        'The extension restarted while adding photos. Check ChatGPT attachments before selecting again.',
      )
      await cleanupSession(job)
    } else if (job.status === 'downloading') {
      await updateJob(
        job,
        'ready',
        'The extension background restarted. Reload ChatGPT to retry the in-memory download.',
      )
    } else if (
      job.status === 'authorizing' || job.status === 'creating_session'
    ) {
      await cancelOrphanedPickerStart(job)
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void recoverOpenChatGPTPages().catch(() => undefined)
})
chrome.runtime.onStartup.addListener(() => {
  void recoverOpenChatGPTPages().catch(() => undefined)
})

// Chrome may drop one-shot alarms on restart or update. Restore from the
// trusted account record once on worker start, even with no open ChatGPT tab.
void privacyReady.then(async ok => {
  if (!ok || !connectionActive) return
  void chrome.alarms.get(AUTH_RENEWAL_ALARM).then((alarm) => {
    if (!alarm) scheduleAuthMaintenance()
  }).catch(() => undefined)

  await resumeJobs().catch((error: unknown) => {
    debugEvent('could not resume Picker jobs', { error: friendlyError(error) })
  })
})
