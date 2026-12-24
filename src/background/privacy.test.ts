import { webcrypto } from 'node:crypto'
import 'fake-indexeddb/auto'
import { openBinding, sealBinding } from './account-binding'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initializePrivacy } from './privacy'
import { AUTH_DISCONNECTED_STORAGE_KEY, PICKER_SCOPE, WEB_OAUTH_STORAGE_KEY } from '../shared/constants'

describe('worker connection startup', () => {
  let disk: Record<string, unknown>
  let memory: Record<string, unknown>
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
    vi.stubGlobal('chrome', {
      storage: { local: area(disk), session: area(memory) },
      alarms: { clear: vi.fn() },
      windows: { create: vi.fn() },
      tabs: { update: vi.fn(), create: vi.fn() },
    })
    expect(await initializePrivacy()).toBe(false)
  })
  afterEach(() => {
    expect(chrome.windows.create).not.toHaveBeenCalled()
    expect(chrome.tabs.create).not.toHaveBeenCalled()
    expect(chrome.tabs.update).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('purges legacy credentials, stale notice grants and orphaned metadata before any interaction', () => {
    expect(disk.yuanpickNotice).toBeUndefined()
    expect(disk[WEB_OAUTH_STORAGE_KEY]).toBeUndefined()
    expect(memory).toEqual({})
    expect(chrome.windows.create).not.toHaveBeenCalled()
    for (const storage of [chrome.storage.local, chrome.storage.session]) {
      expect(storage.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' })
    }
  })

  it.each(['2026-12-23.1', '2026-12-23.2', 'unknown'])('discards the old %s marker without enabling account access', async version => {
    disk.yuanpickNotice = version
    memory.gpfcJobs = { stale: { status: 'ready' } }
    expect(await initializePrivacy()).toBe(false)
    expect(memory).toEqual({})
    expect(disk).toEqual({})
    expect(chrome.storage.local.set).not.toHaveBeenCalled()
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
    expect(await initializePrivacy()).toBe(true)
    expect(disk.yuanpickNotice).toBeUndefined()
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

  it('preserves an encrypted binding and current job across restarts without writing a decision', async () => {
    const binding = await sealBinding({ provider: 'chrome-profile', accountId: 'test-account' })
    disk[WEB_OAUTH_STORAGE_KEY] = binding
    disk.yuanpickNotice = '2026-12-23.2'
    memory.gpfcJobs = { current: { status: 'picking' } }
    expect(await initializePrivacy()).toBe(true)
    expect(await initializePrivacy()).toBe(true)
    expect(disk).toEqual({ [WEB_OAUTH_STORAGE_KEY]: binding })
    expect(memory.gpfcJobs).toEqual({ current: { status: 'picking' } })
    expect(chrome.storage.local.set).not.toHaveBeenCalled()
  })

  it('respects disconnect even with a leftover account record and transient grant', async () => {
    disk[AUTH_DISCONNECTED_STORAGE_KEY] = true
    disk[WEB_OAUTH_STORAGE_KEY] = await sealBinding({ provider: 'chrome-profile', accountId: 'test-account' })
    memory[WEB_OAUTH_STORAGE_KEY] = { token: 'fixture', grantedScopes: [PICKER_SCOPE] }
    expect(await initializePrivacy()).toBe(false)
    expect(memory).toEqual({})
    expect(disk[AUTH_DISCONNECTED_STORAGE_KEY]).toBe(true)
    expect(disk.yuanpickNotice).toBeUndefined()
  })

  it('restores a scoped session on worker wake but rejects an unrelated grant', async () => {
    memory[WEB_OAUTH_STORAGE_KEY] = { token: 'fixture', grantedScopes: [PICKER_SCOPE] }
    expect(await initializePrivacy()).toBe(true)
    memory[WEB_OAUTH_STORAGE_KEY] = { token: 'fixture', grantedScopes: ['openid'] }
    expect(await initializePrivacy()).toBe(false)
    expect(memory).toEqual({})
  })
})
