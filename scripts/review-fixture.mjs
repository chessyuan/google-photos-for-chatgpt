import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function reviewPage(context, query = '#notice') {
  const until = Date.now() + 15000
  while (Date.now() < until) {
    const page = context.pages().find(tab => tab.url().includes('/review.html?key='))
    if (page && await page.locator(query).isVisible()) return page
    await delay(45)
  }
  throw new Error('The isolated YuanPick review did not appear.')
}

// Observe only. No test helper may approve an attachment on behalf of the user.
export function watchForExtraNotice(context) {
  let count = 0
  context.on('page', page => {
    const inspect = () => {
      if (page.url().includes('/review.html?key=')) count++
    }
    inspect()
    page.on('framenavigated', inspect)
  })
  return () => assert.equal(count, 0, 'Picker Done must attach without a second extension window')
}
