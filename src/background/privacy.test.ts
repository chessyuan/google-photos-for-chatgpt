import { webcrypto } from 'node:crypto'
import 'fake-indexeddb/auto'
import { openBinding, sealBinding } from './account-binding'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasConsent, initializePrivacy, NOTICE_VERSION, requireConsent, reviewClosed, reviewDecision, withdrawConsent } from './privacy'
import { PICKER_SCOPE, WEB_OAUTH_STORAGE_KEY } from '../shared/constants'

describe('worker disclosure boundary', () => {
  let disk: Record<string, unknown>
  let memory: Record<string, unknown>
  let url: string
  const area = (values: Record<string, unknown>) => ({
    get: vi.fn(async (key: string) => ({ [key]: values[key] })),
    set: vi.fn(async (entries: Record<string, unknown>) => { Object.assign(values, entries) }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const k of [keys].flat()) delete values[k]
    }),
    setAccessLevel: vi.fn(),
  })
  beforeEach(async () => {
    vi.stubGlobal('crypto', webcrypto)
    disk = { yuanpickNotice: 'earlier', [WEB_OAUTH_STORAGE_KEY]: { token: 'old' } }
    memory = { [WEB_OAUTH_STORAGE_KEY]: { token: 'old' }, gpfcJobs: { old: {} } }
    url = ''
    vi.stubGlobal('chrome', {
      storage: { local: area(disk), session: area(memory) },
      alarms: { clear: vi.fn() },
      windows: { create: vi.fn(async () => ({ id: 99, tabs: [{ id: 7 }] })) },
      tabs: { update: vi.fn(async (_id, options) => { url = options.url }) },
      runtime: { getURL: (path: string) => 'chrome-extension://example/' + path },
    })
    await initializePrivacy()
  })
  afterEach(() => { reviewClosed(99); vi.unstubAllGlobals() })
  const sender = () => ({ url, tab: { windowId: 99 } as chrome.tabs.Tab, frameId: 0 })
  const approve = () => ({
    type: 'DECIDE_REVIEW' as const, key: new URL(url).searchParams.get('key')!, decision: 'allow' as const,
  })

  it('purges legacy credentials, stale notice grants and orphaned metadata before any interaction', () => {
    expect(hasConsent()).toBe(false)
    expect(disk[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    expect(memory).toEqual({})
    expect(chrome.windows.create).not.toHaveBeenCalled()
    for (const storage of [chrome.storage.local, chrome.storage.session]) {
      expect(storage.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' })
    }
  })

  it('rejects page, iframe, wrong-window and replay decisions, persists for one policy version only', async () => {
    const pending = requireConsent()
    await vi.waitFor(() => expect(url).toContain('review.html?key='))
    expect(() => reviewDecision(approve(), { ...sender(), url: 'https://chatgpt.com/' })).toThrow()
    expect(() => reviewDecision(approve(), { ...sender(), frameId: 1 })).toThrow()
    expect(() => reviewDecision(approve(), { ...sender(), tab: { windowId: 4 } as chrome.tabs.Tab })).toThrow()
    expect(hasConsent()).toBe(false)
    reviewDecision(approve(), sender())
    await pending
    expect(() => reviewDecision(approve(), sender())).toThrow()
    expect(disk.yuanpickNotice).toBe(NOTICE_VERSION)
    await initializePrivacy()
    await requireConsent()
    expect(chrome.windows.create).toHaveBeenCalledTimes(1)
    disk.yuanpickNotice = 'outdated'
    await initializePrivacy()
    expect(hasConsent()).toBe(false)
    await withdrawConsent()
    expect(disk.yuanpickNotice).toBeUndefined()
  })

  it('migrates the known account identity without a credential or unrecognized values', async () => {
    disk[WEB_OAUTH_STORAGE_KEY] = {
      loginHint: 'selected', selectedAt: 100, token: 'old-grant', expiresAt: Date.now() + 99999,
      grantedScopes: [PICKER_SCOPE, 'openid', 'obsolete'], extra: 'discard me',
    }
    await initializePrivacy()
    expect(JSON.stringify(disk)).not.toContain('selected')
    expect(await openBinding(disk[WEB_OAUTH_STORAGE_KEY])).toEqual({
      loginHint: 'selected', selectedAt: 100, expiresAt: 0, grantedScopes: [PICKER_SCOPE, 'openid'],
    })
    expect(hasConsent()).toBe(false)
  })

  it('encrypts each binding with a new IV and rejects altered storage', async () => {
    const first = await sealBinding({ accountId: 'account-fixture' })
    const other = await sealBinding({ accountId: 'account-fixture' })
    expect(first.iv).not.toEqual(other.iv)
    expect(await openBinding(first)).toEqual({ accountId: 'account-fixture' })
    other.ciphertext[0] ^= 1
    await expect(openBinding(other)).rejects.toThrow()
    await expect(openBinding({ accountId: 'forged' })).rejects.toThrow()
  })

  it('does not treat closing the window as agreement', async () => {
    const pending = requireConsent()
    await vi.waitFor(() => expect(url).not.toBe(''))
    reviewClosed(99)
    await expect(pending).rejects.toThrow()
    expect(hasConsent()).toBe(false)
  })

  it('asks once when upgrading from batch review and reuses consent across worker restarts', async () => {
    disk.yuanpickNotice = '2026-12-23.1'
    memory.gpfcJobs = { stale: { status: 'ready' } }
    await initializePrivacy()
    expect(memory.gpfcJobs).toBeUndefined()
    expect(hasConsent()).toBe(false)
    const pending = requireConsent()
    await vi.waitFor(() => expect(url).not.toBe(''))
    await expect(requireConsent()).rejects.toThrow()
    reviewDecision(approve(), sender())
    await pending
    await requireConsent()
    await initializePrivacy()
    await requireConsent()
    expect(hasConsent()).toBe(true)
    expect(chrome.windows.create).toHaveBeenCalledTimes(1)
  })
})
