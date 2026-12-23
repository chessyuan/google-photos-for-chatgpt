/* global chrome, document */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.GPFC_RUNTIME_NODE_MODULES
  ? resolve(process.env.GPFC_RUNTIME_NODE_MODULES, 'playwright') : 'playwright')
const context = await chromium.launchPersistentContext(resolve('.cache/browser-auth-reuse-check'), {
  executablePath: process.env.GPFC_CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging', '--no-first-run'],
})

context.setDefaultTimeout(9000)
try {
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const toggle = manager.locator('#devMode')
  if (!await toggle.evaluate(el => el.checked)) await toggle.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  assert.equal(id, 'igacbcmbkglkglkindhcpmagafnboolj')
  const root = 'chrome-extension://' + id + '/'
  const page = await context.newPage()
  await page.goto(root + 'picker-finished.html')
  assert.equal(await page.evaluate(async () => Boolean((await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' })).id)), false,
    'This diagnostic requires its own signed-out test profile.')
  await page.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: 'GET_CONFIG' })
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.1' })
    await chrome.storage.session.clear()
    await chrome.storage.local.set({ gpfcGoogleWebOAuth: { provider: 'chrome-profile', accountId: 'fixture-primary' } })
  })
  const next = context.waitForEvent('serviceworker', { timeout: 12000, predicate: sw => sw.url() === root + 'background.js' })
  await page.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  const worker = await next
  const options = await context.newPage()
  await options.goto(root + 'options.html')
  const button = options.locator('#check-auth-reuse')
  await button.click()
  await options.locator('#status.error').waitFor()
  assert.equal(context.pages().some(p => p.url().startsWith('https://accounts.google.com/')), false)
  if (process.argv.includes('--google-network')) {
    const result = await options.evaluate(async () => {
      const statuses = []
      for (const url of ['https://openidconnect.googleapis.com/v1/userinfo', 'https://photospicker.googleapis.com/v1/sessions/gpfc-unsigned-smoke']) {
        const response = await fetch(url, {
          headers: { Authorization: 'Bearer invalid-test-placeholder' }, credentials: 'omit',
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
        })
        statuses.push(response.status)
      }
      return statuses
    })
    assert.deepEqual(result, [401, 401])
    console.log('Live Google endpoints from the extension origin: UserInfo 401, Picker 401 (unsigned).')
  }
  await worker.evaluate(async () => {
    const state = { evictions: 0, prompts: 0, verified: [], deleted: [] }
    globalThis.gpfcReuseTest = state
    chrome.identity.getProfileUserInfo = async () => ({ id: 'fixture-primary' })
    chrome.identity.getAuthToken = async ({ interactive, account }) => {
      if (interactive) state.prompts++
      if (account?.id !== 'fixture-primary') throw Error('Unexpected account')
      return { token: 'fixture-' + state.evictions }
    }
    chrome.identity.removeCachedAuthToken = async ({ token }) => {
      if (token !== 'fixture-' + state.evictions) throw Error('Unexpected cache eviction')
      state.evictions++
    }
    chrome.identity.launchWebAuthFlow = async () => { state.prompts++; throw Error('Unexpected web authorization') }
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input)
      if (url.origin !== 'https://photospicker.googleapis.com') throw Error('Unexpected fixture service')
      const auth = new Headers(init.headers).get('Authorization')
      if (init.method === 'POST') {
        const probe = JSON.parse(init.body).pickingConfig.maxItemCount === '1'
        const id = probe ? 'check-' + state.evictions : 'standby'
        return Response.json({ id, pickerUri: 'https://photos.google.com/picker/' + id,
          expireTime: new Date(Date.now() + 3600000).toISOString(), mediaItemsSet: false })
      }
      const id = url.pathname.split('/').pop()
      if (init.method === 'DELETE') {
        state.deleted.push(id)
        return new Response(null, { status: 204 })
      }
      if (!id.startsWith('check-') || auth !== 'Bearer fixture-' + (Number(id.slice(6)) + 1)) throw Error('Expected refreshed token')
      state.verified.push(id)
      return Response.json({ id })
    }
  })
  await options.reload()
  await options.locator('#connection-dot.connected').waitFor()
  for (const attempt of [1, 2]) {
    await button.click()
    await options.waitForFunction(() => document.querySelector('#status').textContent.includes(chrome.i18n.getMessage('verifiedChromeReuse')))
    assert.equal(await worker.evaluate(() => globalThis.gpfcReuseTest.evictions), attempt)
  }
  assert.deepEqual(await worker.evaluate(() => globalThis.gpfcReuseTest), {
    evictions: 2, prompts: 0, verified: ['check-0', 'check-1'], deleted: ['check-0', 'check-1'],
  })
  console.log('Real Chrome UI, simulated account: two cache misses, two same-session reads, two deletes, zero interactive requests.')
  if (process.argv.includes('--google-network')) {
    await options.evaluate(async () => {
      await chrome.storage.local.clear()
    await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.1' })
      await chrome.storage.session.clear()
    })
    const restarted = context.waitForEvent('serviceworker', { predicate: sw => sw.url() === root + 'background.js', timeout: 15_000 })
    await options.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
    await restarted
    const signedOut = await context.newPage()
    await signedOut.goto(root + 'options.html')
    await signedOut.locator('#connection-dot.disconnected').waitFor()
    const before = new Set((await cdp.send('Target.getTargets')).targetInfos.map(target => target.targetId))
    await signedOut.locator('#connect').click()
    let reachedSignIn = false
    for (const until = Date.now() + 20_000; Date.now() < until && !reachedSignIn;) {
      const { targetInfos } = await cdp.send('Target.getTargets')
      reachedSignIn = targetInfos.some(target => {
        if (before.has(target.targetId) || !target.url.startsWith('https://accounts.google.com/')) return false
        const { pathname } = new URL(target.url)
        if (/error|rejected/i.test(pathname)) throw Error('Google rejected the configured web OAuth request')
        return /signin|ServiceLogin|AccountChooser/i.test(pathname)
      })
      if (!reachedSignIn) await delay(150)
    }
    assert.ok(reachedSignIn, 'Ordinary Connect should reach an actual Google sign-in screen')
    console.log('Signed-out test profile: ordinary Connect opened the real Google sign-in screen.')
  }
} finally {
  await context.close()
}
