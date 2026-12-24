import { sealBinding } from './account-binding'
import {
  PICKER_SCOPE, AUTH_DISCONNECTED_STORAGE_KEY, AUTH_RENEWAL_ALARM, GOOGLE_PHOTOS_READINESS_STORAGE_KEY, JOB_STORAGE_KEY,
  STANDBY_SESSION_ALARM, STANDBY_SESSION_STORAGE_KEY, WEB_OAUTH_STORAGE_KEY,
} from '../shared/constants'

// Restore background work only for a saved account. A fresh install stays
// idle until a user action completes the normal Google authorization flow.
export async function initializePrivacy(): Promise<boolean> {
  const { local, session } = chrome.storage
  await local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  await session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  // Remove the obsolete version flag without treating it as a connection.
  await local.remove('yuanpickNotice')
  // Never import a legacy disk token into the new account cache.
  const legacy = (await local.get(WEB_OAUTH_STORAGE_KEY))[WEB_OAUTH_STORAGE_KEY] as Record<string, unknown> | undefined
  let saved = false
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
    if (hint) {
      await local.set({ [WEB_OAUTH_STORAGE_KEY]: await sealBinding(hint) })
      saved = true
    }
  } else if (legacy) {
    saved = Array.isArray(legacy.iv) && Array.isArray(legacy.ciphertext)
  }
  if (!saved) {
    const web = (await session.get(WEB_OAUTH_STORAGE_KEY))[WEB_OAUTH_STORAGE_KEY] as Record<string, unknown> | undefined
    saved = typeof web?.token === 'string' && web.token.length > 0 &&
      Array.isArray(web.grantedScopes) && web.grantedScopes.includes(PICKER_SCOPE)
  }
  if (!saved || (await local.get(AUTH_DISCONNECTED_STORAGE_KEY))[AUTH_DISCONNECTED_STORAGE_KEY] === true) {
    await session.remove([WEB_OAUTH_STORAGE_KEY, JOB_STORAGE_KEY, STANDBY_SESSION_STORAGE_KEY, GOOGLE_PHOTOS_READINESS_STORAGE_KEY])
    await Promise.all([chrome.alarms.clear(AUTH_RENEWAL_ALARM), chrome.alarms.clear(STANDBY_SESSION_ALARM)])
    return false
  }
  return true
}
