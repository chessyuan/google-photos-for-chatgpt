import { sealBinding } from './account-binding'
import {
  PICKER_SCOPE, AUTH_RENEWAL_ALARM, GOOGLE_PHOTOS_READINESS_STORAGE_KEY, JOB_STORAGE_KEY,
  STANDBY_SESSION_ALARM, STANDBY_SESSION_STORAGE_KEY, WEB_OAUTH_STORAGE_KEY,
} from '../shared/constants'
import { UserFacingError } from '../shared/errors'
import { message } from '../shared/i18n'

// Change on any material change to access, use, destination or retention.
// The worker is the only writer. Never infer consent from an OAuth grant.
export const NOTICE_VERSION = '2026-12-23.1'
const key = 'yuanpickNotice'
let accepted = false
let prompting = false
let epoch = 0

export async function initializePrivacy(): Promise<void> {
  accepted = false
  const { local, session } = chrome.storage
  await local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  await session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  // Never import a legacy disk token into the new account cache.
  const legacy = (await local.get(WEB_OAUTH_STORAGE_KEY))[WEB_OAUTH_STORAGE_KEY] as Record<string, unknown> | undefined
  if (legacy && (legacy.format !== 'gcm-v1' || Object.keys(legacy).some(name => !['format', 'iv', 'ciphertext'].includes(name)))) {
    await local.remove(WEB_OAUTH_STORAGE_KEY)
    await session.remove(WEB_OAUTH_STORAGE_KEY)
    // Only an identifier and renewal context can survive the upgrade.
    // Drop an unknown shape rather than guessing which user it represents.
    let hint
    if (legacy.provider === 'chrome-profile' && typeof legacy.accountId === 'string' &&
        legacy.accountId.length > 0 && legacy.accountId.length <= 255) {
      hint = { provider: 'chrome-profile', accountId: legacy.accountId }
    } else if (typeof legacy.loginHint === 'string' && legacy.loginHint.length > 0 && legacy.loginHint.length <= 255 &&
      Number.isSafeInteger(legacy.selectedAt) && Array.isArray(legacy.grantedScopes) && legacy.grantedScopes.includes(PICKER_SCOPE)) {
      hint = {
        selectedAt: legacy.selectedAt, loginHint: legacy.loginHint, expiresAt: 0,
        grantedScopes: legacy.grantedScopes.includes('openid') ? [PICKER_SCOPE, 'openid'] : [PICKER_SCOPE],
      }
    }
    if (hint) await local.set({ [WEB_OAUTH_STORAGE_KEY]: await sealBinding(hint) })
  }
  accepted = (await local.get(key))[key] === NOTICE_VERSION
  if (!accepted) {
    await session.remove([WEB_OAUTH_STORAGE_KEY, JOB_STORAGE_KEY, STANDBY_SESSION_STORAGE_KEY, GOOGLE_PHOTOS_READINESS_STORAGE_KEY])
    await Promise.all([chrome.alarms.clear(AUTH_RENEWAL_ALARM), chrome.alarms.clear(STANDBY_SESSION_ALARM)])
  }
}

export const hasConsent = () => accepted

interface Review {
  count?: number
  windowId?: number
  answer: (choice: boolean) => void
}
const pending = new Map<string, Review>()

// This UI runs only on chrome-extension://.../review.html. The host page
// cannot inspect, simulate a click in, or write a decision to this window.
export function reviewDecision(
  request: { type: 'READ_REVIEW' | 'DECIDE_REVIEW'; key: string; decision?: 'allow' | 'cancel'; protectedDestination?: boolean },
  sender: chrome.runtime.MessageSender,
) {
  const review = pending.get(request.key)
  if (!review || sender.url !== chrome.runtime.getURL('review.html?key=' + request.key) ||
    sender.frameId !== 0 || sender.tab?.windowId !== review.windowId || review.windowId === undefined) {
    throw new UserFacingError(message('reviewExpired'))
  }
  if (request.type === 'DECIDE_REVIEW') {
    review.answer(request.decision === 'allow' && (review.count === undefined || request.protectedDestination === true))
  }
  return { ok: true as const, count: review.count }
}

export function reviewClosed(windowId: number) {
  for (const review of pending.values()) if (review.windowId === windowId) review.answer(false)
}

export async function requestReview(count?: number): Promise<boolean> {
  const id = crypto.randomUUID()
  let finish!: (choice: boolean) => void
  const result = new Promise<boolean>((resolve) => { finish = resolve })
  const review: Review = { count, answer: (choice) => { pending.delete(id); finish(choice) } }
  pending.set(id, review)
  try {
    // Create first so the decision is bound to an owned window before its script runs.
    const popup = await chrome.windows.create({
      type: 'popup', url: 'about:blank', width: 572, height: 740, focused: true,
    })
    review.windowId = popup?.id
    const tabId = popup?.tabs?.[0]?.id
    if (tabId === undefined || review.windowId === undefined) throw new UserFacingError(message('reviewExpired'))
    await chrome.tabs.update(tabId, { url: chrome.runtime.getURL('review.html?key=' + id) })
    return await result
  } finally {
    pending.delete(id)
  }
}

export async function requireConsent() {
  if (accepted) return
  if (prompting) throw new UserFacingError(message('reviewPending'))
  prompting = true
  const generation = epoch
  try {
    if (!await requestReview() || generation !== epoch) throw new UserFacingError(message('noticeDeclined'))
    await chrome.storage.local.set({ [key]: NOTICE_VERSION })
    if (generation !== epoch) {
      await chrome.storage.local.remove(key)
      throw new UserFacingError(message('noticeDeclined'))
    }
    accepted = true
  } finally {
    prompting = false
  }
}

export async function withdrawConsent() {
  epoch++
  accepted = false
  for (const request of pending.values()) request.answer(false)
  await chrome.storage.local.remove(key)
}
