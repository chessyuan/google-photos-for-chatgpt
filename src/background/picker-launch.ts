import type { PickerJob } from '../shared/types'

const popup = { type: 'popup', focused: true, width: 1180, height: 820 } as const

// A link with no opener is eligible for Chrome's installed-app handling.
// Keep the URL in the isolated world, outside ChatGPT's document tree.
function followPickerLink(url: string): boolean {
  if (location.origin !== 'https://chatgpt.com') return false
  const link = document.createElement('a')
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.click()
  return true
}

async function launchLink(targetTabId: number, url: string): Promise<chrome.tabs.Tab | undefined> {
  let finish!: (tab?: chrome.tabs.Tab) => void
  const opened = new Promise<chrome.tabs.Tab | undefined>(resolve => { finish = resolve })
  const check = (tab: chrome.tabs.Tab) => {
    if (tab.id !== undefined && tab.id !== targetTabId && (tab.pendingUrl || tab.url) === url) finish(tab)
  }
  const created = (tab: chrome.tabs.Tab) => {
    check(tab)
    // A PWA window's first onCreated event can precede its pending URL.
    if (tab.id !== undefined && !tab.pendingUrl) void chrome.tabs.get(tab.id).then(check).catch(() => undefined)
  }
  const updated = (_id: number, _change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => check(tab)
  chrome.tabs.onCreated.addListener(created)
  chrome.tabs.onUpdated.addListener(updated)
  let timeout
  try {
    const result = await chrome.scripting.executeScript({
      target: { tabId: targetTabId, frameIds: [0] }, func: followPickerLink, args: [url],
    }).catch(() => [])
    if (!result[0]?.result) finish()
    // Only wait for local tab creation, never for Google's page to load.
    timeout = setTimeout(() => finish(), 900)
    return await opened
  } finally {
    clearTimeout(timeout)
    chrome.tabs.onCreated.removeListener(created)
    chrome.tabs.onUpdated.removeListener(updated)
  }
}

export async function launchPicker(job: PickerJob, url: string): Promise<chrome.windows.Window | undefined> {
  const canOpenApp = job.targetKind === 'chatgpt' && new URL(url).origin === 'https://photos.google.com'
  const tab = canOpenApp ? await launchLink(job.targetTabId, url) : undefined
  if (tab?.id === undefined) {
    if (job.status === 'cancelled' || job.status === 'error') return
    return chrome.windows.create({ ...popup, url })
  }

  const owner = await chrome.windows.get(tab.windowId)
  if (owner.type === 'app' || owner.type === 'popup') return { ...owner, tabs: [tab] }

  // Without link capture, detach this exact navigation into a compact window.
  // Reopening the same URL can consume a Picker link twice.
  try {
    return await chrome.windows.create({ ...popup, tabId: tab.id })
  } catch (error) {
    // If Chrome is temporarily unable to move a tab (e.g. while dragging),
    // keep the original navigation attached to this job so Done still works.
    const current = await chrome.tabs.get(tab.id).catch(() => undefined)
    if (!current || current.windowId !== owner.id || (current.pendingUrl || current.url) !== url) throw error
    return { ...owner, tabs: [current] }
  }
}
