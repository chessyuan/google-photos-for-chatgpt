import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function reviewPage(context, query = '#transfer') {
  const until = Date.now() + 15000
  while (Date.now() < until) {
    const page = context.pages().find(tab => tab.url().includes('/review.html?key='))
    if (page && await page.locator(query).isVisible()) return page
    await delay(45)
  }
  throw new Error('The isolated YuanPick review did not appear.')
}

export async function approveFixture(context) {
  const page = await reviewPage(context)
  assert.equal(await page.locator('#allow').isDisabled(), true)
  await page.locator('#protected').check()
  const closed = page.waitForEvent('close', { timeout: 4000 })
  await page.locator('#allow').click()
  await closed
}
