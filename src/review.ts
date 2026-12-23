import { localizeDocument, message } from './shared/i18n'
import type { RuntimeRequest, RuntimeResponse } from './shared/types'

localizeDocument()
const key = new URL(location.href).searchParams.get('key') ?? ''
const allow = document.querySelector<HTMLButtonElement>('#allow')!
const cancel = document.querySelector<HTMLButtonElement>('#cancel')!
const protectedDestination = document.querySelector<HTMLInputElement>('#protected')!
const error = document.querySelector<HTMLElement>('#error')!
let waiting = true

async function send(request: RuntimeRequest): Promise<RuntimeResponse> {
  try {
    return await chrome.runtime.sendMessage(request)
  } catch {
    return { ok: false, error: message('reviewExpired') }
  }
}

function expired() {
  waiting = false
  allow.disabled = true
  error.textContent = message('reviewExpired')
}

async function decide(decision: 'allow' | 'cancel') {
  if (!waiting || !key) return window.close()
  if (decision === 'allow' && allow.disabled) return
  waiting = false
  allow.disabled = true
  const result = await send({ type: 'DECIDE_REVIEW', key, decision, protectedDestination: protectedDestination.checked })
  if (result.ok || decision === 'cancel') window.close()
  else expired()
}

cancel.onclick = () => void decide('cancel')
allow.onclick = () => void decide('allow')
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') void decide('cancel')
})

async function showReview() {
  const result = await send({ type: 'READ_REVIEW', key })
  if (!result.ok) return expired()
  if (result.count === undefined) {
    document.querySelector<HTMLElement>('#notice')!.hidden = false
    allow.disabled = false
  } else {
    document.querySelector<HTMLElement>('#transfer')!.hidden = false
    document.querySelector<HTMLElement>('#count')!.textContent = message('reviewCount', String(result.count))
    allow.textContent = message('reviewAction')
    protectedDestination.checked = false
    protectedDestination.onchange = () => { allow.disabled = !waiting || !protectedDestination.checked }
  }
  // This short-lived view owns an outstanding request. A worker restart
  // invalidates that request. Never restore an approval from a previous view.
  const timer = window.setInterval(async () => {
    if (!waiting) return window.clearInterval(timer)
    if (!(await send({ type: 'READ_REVIEW', key })).ok) expired()
  }, 20_000)
}
void showReview()
