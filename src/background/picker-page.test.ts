import { afterEach, expect, it, vi } from 'vitest'
import type { PickerJob } from '../shared/types'
import { actOnRejectedDocument, rejectedPickerDocument } from './picker-page'

const path = '/integration/picker/session/fixture'
const url = 'https://photos.google.com' + path
const job = { status: 'picking', pickerPresentation: 'dedicated-window', pickerWindowId: 3,
  pickerTabId: 2, targetTabId: 1, pickerUri: url } as PickerJob

afterEach(() => vi.unstubAllGlobals())

it('only checks the owned session tab and strips Google query parameters from its result', async () => {
  const get = vi.fn().mockResolvedValue({ url: url + '?authuser=0', windowId: 3 })
  const executeScript = vi.fn().mockResolvedValue([{ result: true, documentId: 'first-document' }])
  vi.stubGlobal('chrome', { tabs: { get }, scripting: { executeScript } })
  await expect(rejectedPickerDocument(job)).resolves.toEqual({ path, documentId: 'first-document' })
  expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 2, frameIds: [0] }, args: [path, true] }))

  for (const changed of [{ pickerTabId: 1 }, { status: 'complete' }, { pickerWindowClosedAt: 1 }]) {
    await expect(rejectedPickerDocument({ ...job, ...changed } as PickerJob)).resolves.toBeUndefined()
  }
  for (const tab of [{ url, windowId: 4 }, { url: url + '-other', windowId: 3 },
    { url, windowId: 3, pendingUrl: 'https://photos.google.com/albums' }]) {
    get.mockResolvedValue(tab)
    await expect(rejectedPickerDocument(job)).resolves.toBeUndefined()
  }
  expect(executeScript).toHaveBeenCalledTimes(1)
})

it('drops a recovery request if the original error document has navigated away', async () => {
  const executeScript = vi.fn().mockRejectedValue(new Error('No document with this ID'))
  vi.stubGlobal('chrome', { scripting: { executeScript } })
  const next = 'https://photos.google.com/open/new'
  await expect(actOnRejectedDocument(2, 'original', path, next)).resolves.toBe(false)
  expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({
    target: { tabId: 2, documentIds: ['original'] }, args: [path, false, next],
  }))
})
