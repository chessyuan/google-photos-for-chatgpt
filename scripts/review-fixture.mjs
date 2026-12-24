import assert from 'node:assert/strict'

// Observe only. No test helper may approve an attachment on behalf of the user.
export function watchForExtraNotice(context) {
  let count = 0
  context.on('page', page => {
    const inspect = () => {
      if (/^chrome-extension:\/\/[^/]+\/(review|notice|consent|confirm)\.html/.test(page.url())) count++
    }
    inspect()
    page.on('framenavigated', inspect)
  })
  return () => assert.equal(count, 0, 'YuanPick must not open confirmation pages, even on first use')
}
