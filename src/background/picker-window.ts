import type { PickerJob } from '../shared/types'

function pickerPath(url: URL): string {
  return url.pathname.replace(/^\/u\/\d+(?=\/)/, '').replace(/\/+$/, '').replace(/\/autoclose$/, '')
}

function integrationSession(path: string): string | undefined {
  return /^\/integration\/picker\/session\/([\w-]+)(?:\/done)?$/.exec(path)?.[1]
}

export function hasPickerWindow(job: PickerJob): boolean {
  return job.pickerPresentation === 'dedicated-window' || job.pickerPresentation === 'popup-window'
}

// Google's launch link can be opaque. Remember the first session document
// reached in the popup we opened, without saving Google's account query.
export function rememberPickerDocument(job: PickerJob, tab: chrome.tabs.Tab): boolean {
  if (!job.pickerUri || job.pickerDocumentId || !hasPickerWindow(job) ||
      tab.id === undefined || tab.id === job.targetTabId || tab.id !== job.pickerTabId ||
      tab.windowId !== job.pickerWindowId || !tab.url) return false
  const page = new URL(tab.url)
  const entry = new URL(job.pickerUri)
  if (page.origin !== 'https://photos.google.com' || entry.protocol !== 'https:') return false
  const id = integrationSession(pickerPath(page))
  if (!id || (entry.origin === page.origin && integrationSession(pickerPath(entry)))) return false
  if (tab.pendingUrl && !matchesPickerDocument(tab.pendingUrl, tab.url)) return false
  job.pickerDocumentId = id
  return true
}

export function matchesPickerDocument(actual: string | undefined, expected: string, job?: Pick<PickerJob, 'pickerDocumentId' | 'sessionId'>): boolean {
  if (!actual) return false
  try {
    const page = new URL(actual)
    const picker = new URL(expected)
    if (page.origin !== 'https://photos.google.com' || picker.protocol !== 'https:') return false
    const original = pickerPath(picker)
    const current = pickerPath(page)
    const session = integrationSession(current)
    if (session) {
      const pinned = (picker.origin === page.origin ? integrationSession(original) : undefined) ?? job?.pickerDocumentId
      if (pinned) return session === pinned
      if (picker.origin !== page.origin) return false
      const shortId = /^\/picker\/(?:p\/)?([^/]+)$/.exec(original)?.[1]
      return session === shortId || session === job?.sessionId
    }
    if (picker.origin !== page.origin || !original || !(current === original || current.startsWith(original + '/'))) return false
    if (picker.hash && page.hash !== picker.hash) return false
    return [...picker.searchParams].every(([key, value]) =>
      key === 'authuser' || key === 'hl' || page.searchParams.getAll(key).includes(value))
  } catch {
    return false
  }
}

export async function ownedPickerTab(job: PickerJob): Promise<chrome.tabs.Tab | undefined> {
  if (job.pickerTabId === job.targetTabId) return undefined
  if (job.pickerTabId !== undefined) {
    const tab = await chrome.tabs.get(job.pickerTabId).catch(() => undefined)
    if (tab) return tab
  }
  if (job.pickerWindowId === undefined || !job.pickerUri) return undefined
  const tabs = await chrome.tabs.query({ windowId: job.pickerWindowId }).catch((error: unknown) => {
    if (/no window with id|invalid window id/i.test(String(error))) return []
    throw error
  })
  return tabs.find(tab => tab.id !== job.targetTabId && matchesPickerDocument(tab.url, job.pickerUri!, job))
}

export function stillShowsPicker(tab: chrome.tabs.Tab, pickerUri: string, job?: PickerJob): boolean {
  if (tab.status === 'loading' && !tab.pendingUrl) return false
  return matchesPickerDocument(tab.url, pickerUri, job) &&
    (!tab.pendingUrl || matchesPickerDocument(tab.pendingUrl, pickerUri, job))
}

type CloseResult = 'closed' | 'detached' | 'retry'

function finishTabUrl(job: PickerJob): string {
  return chrome.runtime.getURL('picker-finished.html') + '#' + encodeURIComponent(job.id)
}

function isFinishTab(tab: chrome.tabs.Tab, job: PickerJob): boolean {
  if (job.pickerPresentation !== 'dedicated-window' || tab.windowId !== job.pickerWindowId) return false
  const marker = finishTabUrl(job)
  return (tab.url === marker || tab.pendingUrl === marker) && (!tab.pendingUrl || tab.pendingUrl === marker)
}

async function makePickerInactive(job: PickerJob, tab: chrome.tabs.Tab): Promise<boolean> {
  const windowId = job.pickerWindowId
  if (tab.windowId !== windowId || windowId === undefined || tab.id === undefined) return false
  const tabs = await chrome.tabs.query({ windowId })
  const marker = tabs.find(other => isFinishTab(other, job))
  const active = marker?.id !== undefined
    ? await chrome.tabs.update(marker.id, { active: true })
    : await chrome.tabs.create({ windowId, active: true, url: finishTabUrl(job) })
  return active?.windowId === windowId
}

async function verifyPickerWindowGone(job: PickerJob): Promise<CloseResult> {
  if (!hasPickerWindow(job) || job.pickerWindowId === undefined) return 'closed'
  const id = job.pickerWindowId
  const get = () => chrome.windows.get(id, { populate: true }).catch((error: unknown) => {
    if (/no window with id|invalid window id/i.test(String(error))) return undefined
    throw error
  })
  const popup = await get()
  if (!popup) return 'closed'
  if (popup.type !== (job.pickerPresentation === 'dedicated-window' ? 'normal' : 'popup') || !popup.tabs) return 'detached'
  if (popup.tabs.length) {
    if (popup.tabs.some(tab => job.pickerUri && stillShowsPicker(tab, job.pickerUri, job))) return 'retry'
    const markers = popup.tabs.filter(tab => isFinishTab(tab, job))
    // Remove only our inert local page. Chrome closes its window after the last
    // tab goes away, and keeps any other tab the user opened in this window.
    for (const marker of markers) if (marker.id !== undefined) await chrome.tabs.remove(marker.id)
    if (markers.length < popup.tabs.length) return 'detached'
    return await get() ? 'retry' : 'closed'
  }
  // The last tab is gone. If Chrome still exposes its empty popup, close it.
  await chrome.windows.remove(id)
  return await get() ? 'retry' : 'closed'
}

export async function closeCompletedPicker(job: PickerJob): Promise<CloseResult> {
  const expected = job.pickerUri
  if (job.pickerWindowId === undefined && job.pickerTabId === undefined) return 'closed'
  if (job.pickerTabId === job.targetTabId) return 'detached'
  if (!expected) return 'retry'
  for (const delay of [0, 150, 450, 1200]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    try {
      let tab = await ownedPickerTab(job)
      if (!tab || tab.id === undefined) return await verifyPickerWindowGone(job)
      if (tab.status === 'loading' || !tab.url) continue
      rememberPickerDocument(job, tab)
      if (!stillShowsPicker(tab, expected, job)) return 'detached'
      if (tab.active && !tab.discarded && job.pickerPresentation === 'dedicated-window') {
        if (!await makePickerInactive(job, tab)) continue
        tab = await chrome.tabs.get(tab.id)
        if (tab.id === undefined || tab.active || !stillShowsPicker(tab, expected, job)) continue
      }
      // Discard prevents a second beforeunload prompt. Chrome may replace the
      // tab ID; verify the returned document before closing that tab only.
      const retired = tab.discarded ? tab : await chrome.tabs.discard(tab.id)
      if (!retired?.discarded || retired.id === undefined || retired.id === job.targetTabId) continue
      job.pickerTabId = retired.id
      if (retired.status === 'loading' || !retired.url) continue
      if (!stillShowsPicker(retired, expected, job)) return 'detached'
      await chrome.tabs.remove(retired.id)
      if (!await ownedPickerTab(job)) return await verifyPickerWindowGone(job)
    } catch {
      // Chrome may be committing navigation or moving the tab. Recheck ownership.
    }
  }
  return 'retry'
}
