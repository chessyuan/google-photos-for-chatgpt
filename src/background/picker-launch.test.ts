import { afterEach, expect, it, vi } from 'vitest'
import type { PickerJob } from '../shared/types'
import { launchPicker } from './picker-launch'

const url = 'https://photos.google.com/picker/p/session/autoclose'
const job = { targetTabId: 1, targetKind: 'chatgpt', status: 'creating_session' } as PickerJob
const tab = { id: 7, windowId: 10, pendingUrl: url } as chrome.tabs.Tab

function browser(type: string) {
  const onCreated = { addListener: vi.fn(), removeListener: vi.fn() }
  const onUpdated = { addListener: vi.fn(), removeListener: vi.fn() }
  const tabs = { onCreated, onUpdated, get: vi.fn().mockResolvedValue(tab) }
  const windows = {
    get: vi.fn().mockResolvedValue({ id: tab.windowId, type }),
    create: vi.fn().mockResolvedValue({ id: 11, type: 'popup' }),
  }
  const executeScript = vi.fn().mockResolvedValue([{ result: true }])
  vi.stubGlobal('chrome', { tabs, windows, scripting: { executeScript } })
  return { tabs, windows, executeScript }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('adopts the app tab even when its URL arrives after onCreated, ignoring other windows', async () => {
  const { tabs, windows } = browser('app')
  const opening = launchPicker(job, url)
  const created = tabs.onCreated.addListener.mock.calls[0][0]
  const updated = tabs.onUpdated.addListener.mock.calls[0][0]
  created({ ...tab, id: 3, pendingUrl: url + '-unrelated' })
  updated(1, {}, { ...tab, id: 1 })
  created({ id: tab.id, windowId: tab.windowId })
  await expect(opening).resolves.toMatchObject({ type: 'app', id: 10, tabs: [tab] })
  expect(windows.create).not.toHaveBeenCalled()
  expect(tabs.onCreated.removeListener).toHaveBeenCalledWith(created)
  expect(tabs.onUpdated.removeListener).toHaveBeenCalledWith(updated)
})

it('moves an uncaptured navigation into a popup without loading the link twice', async () => {
  const { tabs, windows } = browser('normal')
  const opening = launchPicker(job, url)
  tabs.onUpdated.addListener.mock.calls[0][0](tab.id, {}, tab)
  await expect(opening).resolves.toMatchObject({ type: 'popup' })
  expect(windows.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'popup', tabId: 7 }))
  expect(windows.create.mock.calls[0][0]).not.toHaveProperty('url')
})

it('opens a single compact window if Chrome blocks the link and unregisters the listeners', async () => {
  vi.useFakeTimers()
  const { windows, tabs } = browser('normal')
  const opening = launchPicker(job, url)
  await vi.advanceTimersByTimeAsync(1000)
  await opening
  expect(windows.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'popup', url }))
  expect(tabs.onCreated.removeListener).toHaveBeenCalledOnce()
  expect(tabs.onUpdated.removeListener).toHaveBeenCalledOnce()
})

it('does not open a fallback after cancellation', async () => {
  vi.useFakeTimers()
  const { windows } = browser('normal')
  const pending = { ...job }
  const opening = launchPicker(pending, url)
  pending.status = 'cancelled'
  await vi.advanceTimersByTimeAsync(1000)
  await expect(opening).resolves.toBeUndefined()
  expect(windows.create).not.toHaveBeenCalled()
})
