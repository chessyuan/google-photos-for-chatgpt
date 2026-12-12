import type { PickerJob } from '../shared/types'
import { hasPickerWindow, stillShowsPicker } from './picker-window'

// Serialized by chrome.scripting. Keep all DOM logic inside this function.
// Return a boolean only. The fixed phrases must both be visible and present
// on the specific integration document opened for this job.
export async function isPickerReconnectPage(expectedPath: string, waitForRender: boolean, replacementUrl?: string): Promise<boolean> {
  const matches = () => {
    if (location.origin !== 'https://photos.google.com' || location.pathname !== expectedPath) return false
    const heading = /^(?:无法打开\s*google\s*相册|無法開啟\s*google\s*相簿|(?:can['’]t|cannot|unable to|couldn['’]t) open google photos)[.!。]?$/i
    const instruction = /(?:重新(?:连接到?|連線至?|連結至?)\s*google\s*(?:相册|相簿)|reconnect to google photos)/i
    const visibleLabel = (query: string, pattern: RegExp) => {
      const nodes = document.evaluate(query, document, null, XPathResult.ORDERED_NODE_ITERATOR_TYPE)
      for (let node = nodes.iterateNext(); node; node = nodes.iterateNext()) {
        let label = node.parentElement
        if (!label?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
            !label.getClientRects().length || label.closest('[aria-hidden="true"]')) continue
        if (pattern.test(node.textContent?.trim() ?? '')) return true
        // The product name can be in a separate inline element. Read only
        // the small visible label containing the matching text fragment.
        for (let depth = 0; label && label !== document.body && depth < 3; depth++) {
          const line = label.innerText?.trim().replace(/\s+/g, ' ')
          if (line && line.length < 360 && pattern.test(line)) return true
          label = label.parentElement
        }
      }
      return false
    }
    return visibleLabel('//body//text()[contains(., "无法打开") or contains(., "無法開啟") or contains(., "open")]', heading) &&
      visibleLabel('//body//text()[contains(., "重新") or contains(., "reconnect") or contains(., "Reconnect")]', instruction)
  }
  // Google's app can render the error after Chrome marks the tab complete.
  // Observe delayed rendering only during opening, not throughout selection.
  if (matches()) {
    if (replacementUrl) location.replace(replacementUrl)
    return true
  }
  if (!waitForRender) return false
  // Opening, tab completion and refocusing can probe the same document.
  // A navigation gets its own isolated world and starts a fresh observation.
  const scope = globalThis as typeof globalThis & { gpfcReconnectCheck?: Promise<boolean> }
  if (scope.gpfcReconnectCheck) return scope.gpfcReconnectCheck
  scope.gpfcReconnectCheck = new Promise<boolean>(resolve => {
    let scheduled: number | undefined
    function finish(found: boolean) {
      observer.disconnect()
      window.clearTimeout(scheduled)
      window.clearTimeout(deadline)
      delete scope.gpfcReconnectCheck
      resolve(found)
    }
    const observer = new MutationObserver(() => {
      if (scheduled !== undefined) return
      scheduled = window.setTimeout(() => {
        scheduled = undefined
        if (location.pathname !== expectedPath) finish(false)
        else if (matches()) finish(true)
      }, 150)
    })
    const deadline = window.setTimeout(() => finish(matches()), 60_000)
    observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['hidden', 'aria-hidden', 'class', 'style'],
    })
  })
  return scope.gpfcReconnectCheck
}

export async function rejectedPickerDocument(job: PickerJob): Promise<{ documentId: string; path: string } | undefined> {
  if (job.status !== 'picking' || !hasPickerWindow(job) || job.pickerWindowClosedAt !== undefined ||
      !job.pickerUri || job.pickerTabId === undefined || job.pickerTabId === job.targetTabId) return
  const tab = await chrome.tabs.get(job.pickerTabId).catch(() => undefined)
  if (!tab?.url || tab.windowId !== job.pickerWindowId || !stillShowsPicker(tab, job.pickerUri, job)) return
  const path = new URL(tab.url).pathname
  if (!/^\/(?:u\/\d+\/)?integration\/picker\/session\/[\w-]+(?:\/autoclose)?\/?$/.test(path)) return
  const [probe] = await chrome.scripting.executeScript({
    target: { tabId: job.pickerTabId, frameIds: [0] }, func: isPickerReconnectPage, args: [path, true],
  }).catch(() => [])
  return probe?.result && probe.documentId ? { documentId: probe.documentId, path } : undefined
}

// Navigate only if the original document and its error screen are still
// present. A tab ID alone could point at a page the user has since opened.
export async function actOnRejectedDocument(tabId: number, documentId: string, path: string, url?: string): Promise<boolean> {
  const args: [string, boolean, string?] = [path, false]
  if (url) args.push(url)
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] }, func: isPickerReconnectPage, args,
  }).catch(() => [])
  return result?.result === true
}
