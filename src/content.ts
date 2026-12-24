import {
  attachFilesToChatGPT,
  warmChatGPTUploadTargets,
} from './content/attachment'
import { createQuickUi } from './content/quick-ui'
import { errorMessage } from './shared/errors'
import { message } from './shared/i18n'
import { downloadJobFiles } from './shared/download-client'
import {
  markPerformance,
  mergePerformanceEntries,
  performancePoints,
  printPerformanceReport,
} from './shared/performance'
import type {
  JobStatusMessage,
  PublicJob,
  RuntimeRequest,
  RuntimeResponse,
} from './shared/types'

interface PhaseTwoCommand {
  type: 'RUN_PHASE2'
  count?: number
}

const activeDownloads = new Set<string>()
let attachmentQueue: Promise<void> = Promise.resolve()
let lastTerminalToast = ''

async function sendRequest(request: RuntimeRequest): Promise<RuntimeResponse> {
  try {
    return await chrome.runtime.sendMessage(request) as RuntimeResponse
  } catch (error) {
    if (/extension context invalidated/i.test(errorMessage(error))) {
      throw new Error(message('extensionUpdatedReload'), { cause: error })
    }
    throw error
  }
}

const ui = createQuickUi(() => {
  void startPicker()
}, warmPickerOnIntent)

let lastIntentWarmAt = 0

function warmPickerOnIntent(): void {
  const now = Date.now()
  if (now - lastIntentWarmAt < 5000) return
  lastIntentWarmAt = now
  void warmPicker()
}

async function warmPicker(): Promise<void> {
  try {
    await sendRequest({ type: 'WARM_PICKER' })
  } catch {
    // Prewarming is opportunistic and must never affect the page or first click.
  }
}

function displayJob(job: PublicJob, showTerminalToast = true): void {
  if (job.status === 'cancelled') {
    ui.clearToast()
    return
  }
  if (!showTerminalToast || !['complete', 'error'].includes(job.status)) {
    return
  }

  const toastKey = job.id + ':' + job.status + ':' + job.updatedAt
  if (toastKey === lastTerminalToast) return
  lastTerminalToast = toastKey

  if (job.status === 'complete') {
    const warningSuffix =
      job.warnings.length > 0
        ? ' ' +
          message('compatibilityWarnings', String(job.warnings.length))
        : ''
    ui.showToast(
      message(
        job.attachment?.verified ? 'photosAdded' : 'photosHandedOff',
        String(job.attachment?.attempted ?? job.selectedCount),
      ) + warningSuffix,
      job.attachment?.verified ? 'success' : 'info',
    )
  } else {
    ui.showToast(job.message, 'error')
  }
}

async function attachReadyJob(job: PublicJob): Promise<void> {
  if (activeDownloads.has(job.id)) return
  activeDownloads.add(job.id)
  const operation = attachmentQueue.then(() => attachFilesForJob(job))
  attachmentQueue = operation.catch(() => undefined)
  try {
    await operation
  } catch (error) {
    ui.showToast(errorMessage(error), 'error')
  } finally {
    activeDownloads.delete(job.id)
  }
}

async function attachFilesForJob(job: PublicJob): Promise<void> {
  const destination = location.href
  const transfer = await sendRequest({ type: 'BEGIN_TRANSFER', jobId: job.id })
  if (!transfer.ok) throw new Error(transfer.error)
  if (!transfer.approved) return
  if (location.href !== destination) {
    await sendRequest({ type: 'CANCEL_JOB', jobId: job.id })
    throw new Error(message('requestExpired'))
  }
  const trace = job.performanceTrace
    ? structuredClone(job.performanceTrace)
    : undefined
  let workingToastShown = false
  let handoffStarted = false
  let attachmentReported = false
  const workingToastTimer = window.setTimeout(() => {
    workingToastShown = true
    ui.showToast(message('addingPhotos'), 'info', 30_000)
  }, 300)

  try {
    const downloaded = await downloadJobFiles(job.id, () => undefined)
    mergePerformanceEntries(trace, downloaded.performanceEntries)
    if (downloaded.files.length === 0) {
      const detail =
        'No photo was downloaded. ' + downloaded.skipped.join(' | ')
      await sendRequest({
        type: 'ATTACH_RESULT',
        jobId: job.id,
        result: {
          attempted: 0,
          method: 'none',
          verified: false,
          detail,
        },
      })
      throw new Error(detail)
    }

    const permission = await sendRequest({ type: 'VERIFY_HANDOFF', jobId: job.id })
    if (!permission.ok || !permission.approved || location.href !== destination) {
      await sendRequest({ type: 'CANCEL_JOB', jobId: job.id })
      throw new Error(message('requestExpired'))
    }
    handoffStarted = true
    const result = await attachFilesToChatGPT(downloaded.files, trace)
    markPerformance(trace, performancePoints.totalComplete)
    result.performanceEntries = trace?.entries
    window.clearTimeout(workingToastTimer)
    if (workingToastShown) ui.clearToast()
    printPerformanceReport(trace)
    attachmentReported = true
    const response = await sendRequest({
      type: 'ATTACH_RESULT',
      jobId: job.id,
      result,
    })
    if (!response.ok) throw new Error(response.error)

    if (response.job) displayJob(response.job)
  } catch (error) {
    window.clearTimeout(workingToastTimer)
    if (workingToastShown) ui.clearToast()
    ui.showToast(errorMessage(error), 'error')
    if (handoffStarted && !attachmentReported) {
      await sendRequest({
        type: 'ATTACH_RESULT', jobId: job.id,
        result: { attempted: 0, method: 'none', verified: false, detail: errorMessage(error) },
      }).catch(() => undefined)
    }
  } finally {
    window.clearTimeout(workingToastTimer)
  }
}

async function handleJob(job: PublicJob): Promise<void> {
  displayJob(job)
  if (job.status === 'ready') await attachReadyJob(job)
}

async function startPicker(): Promise<void> {
  ui.setBusy(true)
  ui.clearToast()
  try {
    const response = await sendRequest({
      type: 'START_PICKER',
      targetKind: 'chatgpt',
      clickStartedAt: performance.timeOrigin + performance.now(),
    })
    if (!response.ok) throw new Error(response.error)
    if (response.job) await handleJob(response.job)
  } catch (error) {
    ui.showToast(errorMessage(error), 'error')
  } finally {
    ui.setBusy(false)
  }
}

function phaseTwoFiles(count = 2): File[] {
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4sUAAAAASUVORK5CYII='
  const binary = atob(pngBase64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  const safeCount = Math.max(1, Math.min(5, Math.trunc(count)))
  return Array.from(
    { length: safeCount },
    (_, index) =>
      new File([bytes], 'gpfc-phase2-' + (index + 1) + '.png', {
        type: 'image/png',
      }),
  )
}

async function runPhaseTwo(count = 2): Promise<string> {
  ui.setBusy(true)
  ui.clearToast()
  try {
    const result = await attachFilesToChatGPT(phaseTwoFiles(count))
    ui.showToast(
      'Phase 2: ' + result.detail,
      result.method === 'none' ? 'error' : result.verified ? 'success' : 'info',
    )
    return result.detail
  } finally {
    ui.setBusy(false)
  }
}

function isJobStatusMessage(value: unknown): value is JobStatusMessage {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === 'JOB_STATUS'
  )
}

function isPhaseTwoCommand(value: unknown): value is PhaseTwoCommand {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === 'RUN_PHASE2'
  )
}

chrome.runtime.onMessage.addListener(
  (
    message: unknown,
    _sender,
    sendResponse: (response: { ok: boolean; detail?: string; error?: string }) => void,
  ) => {
    if (message && typeof message === 'object' && (message as { type?: unknown }).type === 'GPFC_PING') {
      sendResponse({ ok: true })
      return false
    }
    if (isJobStatusMessage(message)) {
      void handleJob(message.job)
      return false
    }
    if (import.meta.env.MODE !== 'production' && isPhaseTwoCommand(message)) {
      void runPhaseTwo(message.count)
        .then((detail) => sendResponse({ ok: true, detail }))
        .catch((error: unknown) =>
          sendResponse({ ok: false, error: errorMessage(error) }),
        )
      return true
    }
    return false
  },
)

async function refreshJob(showTerminalToast = false): Promise<void> {
  try {
    const response = await sendRequest({ type: 'GET_JOB' })
    if (response.ok) {
      if (response.job) displayJob(response.job, showTerminalToast)
      const readyJobs = response.readyJobs ??
        (response.job?.status === 'ready' ? [response.job] : [])
      await Promise.all(readyJobs.map((job) => attachReadyJob(job)))
    }
  } catch {
    // The quick button remains available even when no old job can be restored.
  }
}

void refreshJob()
warmChatGPTUploadTargets()
void warmPicker()

window.addEventListener('online', () => {
  lastIntentWarmAt = 0
  void warmPicker()
})

// A tab can outlive the worker, standby session, or access token. Prepare again
// on return, silently, rather than making the next click pay for that recovery.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  warmChatGPTUploadTargets()
  void warmPicker()
  void refreshJob()
})
