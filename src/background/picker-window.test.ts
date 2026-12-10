import { afterEach, expect, it, vi } from 'vitest'
import type { PickerJob } from '../shared/types'
import { closeCompletedPicker, matchesPickerDocument, rememberPickerDocument } from './picker-window'
import { appendAutoclose } from './picker-api'

const pickerUri = 'https://photos.google.com/picker/abc?session=first'
const job = { pickerTabId: 2, targetTabId: 1, pickerWindowId: 4, pickerUri } as PickerJob
afterEach(() => vi.unstubAllGlobals())

it('accepts the session URL after Google adds an account slot and rejects other documents', () => {
  expect(appendAutoclose(pickerUri)).toBe('https://photos.google.com/picker/abc/autoclose?session=first')
  expect(matchesPickerDocument(pickerUri.replace('/picker/', '/u/0/picker/') + '&hl=zh', pickerUri)).toBe(true)
  for (const other of [undefined, 'https://photos.google.com/', pickerUri.replace('/abc', '/abcdef'),
    pickerUri.replace('first', 'second'), pickerUri.replace('photos.google.com', 'example.org')]) {
    expect(matchesPickerDocument(other, pickerUri)).toBe(false)
  }
})

it('pins the first integration session in the original popup, through an opaque entry link', () => {
  const entry = 'https://photos.google.com/picker/p/opaque/autoclose?hl=en'
  const actual = 'https://photos.google.com/integration/picker/session/fixture-uuid?obfsgid=first'
  const tracked = { ...job, pickerPresentation: 'popup-window', pickerUri: entry } as PickerJob
  const tab = { id: 2, windowId: 4, url: actual } as chrome.tabs.Tab
  expect(rememberPickerDocument(tracked, { ...tab, windowId: 55 })).toBe(false)
  expect(rememberPickerDocument(tracked, tab)).toBe(true)
  expect(tracked.pickerDocumentId).toBe('fixture-uuid')
  expect(matchesPickerDocument(actual.replace('/integration', '/u/1/integration'), entry, tracked)).toBe(true)
  const other = actual.replace('fixture-uuid', 'different-session')
  expect(rememberPickerDocument(tracked, { ...tab, url: other })).toBe(false)
  expect(matchesPickerDocument(other, entry, tracked)).toBe(false)
  expect(matchesPickerDocument(actual, entry, { sessionId: 'fixture-uuid' })).toBe(true)
  expect(matchesPickerDocument(actual, actual + '&hl=en')).toBe(true)
})

it('removes the new ID Chrome returns for a discarded Picker and preserves its sibling tabs', async () => {
  const tabs = { get: vi.fn().mockResolvedValueOnce({ id: 2, url: pickerUri }).mockRejectedValue(new Error('No tab with id')),
    query: vi.fn().mockResolvedValue([]),
    discard: vi.fn(async () => ({ id: 9, url: pickerUri, discarded: true })), remove: vi.fn() }
  vi.stubGlobal('chrome', { tabs })
  await expect(closeCompletedPicker({ ...job })).resolves.toBe('closed')
  expect(tabs.discard).toHaveBeenCalledWith(2)
  expect(tabs.remove.mock.calls).toEqual([[9]])
})

it('leaves a tab with an unrelated pending navigation and the ChatGPT draft alone', async () => {
  const tabs = { get: vi.fn(async () => ({ id: 2, url: pickerUri, pendingUrl: 'https://photos.google.com/albums' })),
    discard: vi.fn(), remove: vi.fn() }
  vi.stubGlobal('chrome', { tabs })
  await expect(closeCompletedPicker({ ...job })).resolves.toBe('detached')
  await expect(closeCompletedPicker({ ...job, pickerTabId: job.targetTabId })).resolves.toBe('detached')
  expect(tabs.discard).not.toHaveBeenCalled()
  expect(tabs.remove).not.toHaveBeenCalled()
})

it('waits for the final Picker navigation to settle before retiring the page', async () => {
  vi.useFakeTimers()
  try {
    const tabs = { get: vi.fn().mockResolvedValueOnce({ id: 2, url: pickerUri, status: 'loading' })
      .mockResolvedValueOnce({ id: 2, url: pickerUri, status: 'complete' }).mockRejectedValue(new Error('No tab with id')),
    query: vi.fn().mockResolvedValue([]),
    discard: vi.fn(async () => ({ id: 9, url: pickerUri, discarded: true })), remove: vi.fn() }
    vi.stubGlobal('chrome', { tabs })
    const finished = closeCompletedPicker({ ...job })
    await vi.advanceTimersByTimeAsync(150)
    await expect(finished).resolves.toBe('closed')
    expect(tabs.discard).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it('requests a retry if Chrome acknowledged removal but the window still contains the Picker', async () => {
  vi.useFakeTimers()
  try {
    const tab = { id: 2, url: pickerUri, discarded: true }
    const tabs = { get: vi.fn().mockResolvedValue(tab), remove: vi.fn().mockResolvedValue(undefined) }
    vi.stubGlobal('chrome', { tabs })
    const finished = closeCompletedPicker({ ...job })
    await vi.runAllTimersAsync()
    await expect(finished).resolves.toBe('retry')
  } finally {
    vi.useRealTimers()
  }
})

it('confirms the actual popup is gone and closes a leftover empty window only', async () => {
  const tabs = { get: vi.fn().mockRejectedValue(new Error('No tab with id')), query: vi.fn().mockResolvedValue([]) }
  const windows = { get: vi.fn().mockResolvedValueOnce({ type: 'popup', tabs: [] })
    .mockRejectedValueOnce(new Error('No window with id: 4.')), remove: vi.fn() }
  vi.stubGlobal('chrome', { tabs, windows })
  const popup = { ...job, pickerPresentation: 'popup-window' } as PickerJob
  await expect(closeCompletedPicker(popup)).resolves.toBe('closed')
  expect(windows.remove).toHaveBeenCalledExactlyOnceWith(4)
  windows.get.mockResolvedValueOnce({ type: 'popup', tabs: [{ id: 3, url: 'https://photos.google.com/albums' }] })
  await expect(closeCompletedPicker(popup)).resolves.toBe('detached')
  expect(windows.remove).toHaveBeenCalledTimes(1)
})

it('matches a redirected Photos document by the recorded window and tab even if the launch URL was opaque', () => {
  const entry = 'https://example.test/open/link'
  const real = 'https://photos.google.com/integration/picker/session/fixture-session'
  const owner = { ...job, pickerPresentation: 'dedicated-window', pickerUri: entry } as PickerJob
  const tab = { id: 2, windowId: 4, url: real } as chrome.tabs.Tab
  expect(matchesPickerDocument(real, entry, owner)).toBe(false)
  expect(rememberPickerDocument(owner, { ...tab, windowId: 35 })).toBe(false)
  expect(rememberPickerDocument(owner, tab)).toBe(true)
  expect(matchesPickerDocument(real, entry, owner)).toBe(true)
  expect(matchesPickerDocument(real + '-other', entry, owner)).toBe(false)
})

it('cleans up only its local finishing tab if the user opened another tab in the selection window', async () => {
  const owner = { ...job, id: 'job', pickerPresentation: 'dedicated-window' } as PickerJob
  const local = 'chrome-extension://test/picker-finished.html'
  const marker = { id: 9, windowId: 4, url: local + '#job' }
  const sibling = { id: 12, windowId: 4, url: 'https://photos.google.com/albums' }
  const windows = { get: vi.fn(async () => ({ type: 'normal', tabs: [marker, sibling] })), remove: vi.fn() }
  const tabs = { get: vi.fn().mockRejectedValue(Error('No tab with id')), query: vi.fn().mockResolvedValue([marker, sibling]), remove: vi.fn() }
  vi.stubGlobal('chrome', { tabs, windows, runtime: { getURL: () => local } })
  await expect(closeCompletedPicker(owner)).resolves.toBe('detached')
  expect(tabs.remove.mock.calls).toEqual([[9]])
  expect(windows.remove).not.toHaveBeenCalled()
})
