/* global indexedDB, chrome, document */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { chromium } = process.env.GPFC_RUNTIME_NODE_MODULES
  ? require(resolve(process.env.GPFC_RUNTIME_NODE_MODULES, 'playwright'))
  : require('playwright')

const context = await chromium.launchPersistentContext(resolve('.cache/browser-chrome-profile-auth'), {
  executablePath: process.env.GPFC_CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'],
})

async function simulateGoogle(worker, previouslyGranted) {
  await worker.evaluate((previouslyGranted) => {
    const scope = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'
    const state = { granted: previouslyGranted, visible: 0, web: 0, created: 0, id: 'fixture-primary' }
    globalThis.profileFixture = state
    chrome.identity.getProfileUserInfo = async () => ({ id: state.id, email: 'primary@example.test' })
    chrome.identity.getAuthToken = async ({ interactive, account, scopes }) => {
      if (account?.id !== state.id || scopes.length !== 1 || scopes[0] !== scope) throw Error('Unexpected account or scopes')
      if (interactive) { state.visible++; state.granted = true }
      if (!state.granted) throw Error('OAuth2 not granted or revoked.')
      return { token: 'fixture-native-token', grantedScopes: [scope] }
    }
    chrome.identity.clearAllCachedAuthTokens = async () => { state.granted = false }
    chrome.identity.launchWebAuthFlow = async () => { state.web++; throw Error('Unexpected web sign-in') }
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input)
      if (url.origin !== 'https://photospicker.googleapis.com') throw Error('Unexpected network request')
      if (new Headers(init.headers).get('Authorization') !== 'Bearer fixture-native-token') throw Error('Unexpected account')
      if (init.method === 'DELETE') return new Response(null, { status: 204 })
      if (init.method !== 'POST' || url.pathname !== '/v1/sessions') throw Error('Unexpected Picker operation')
      const id = 'fixture-' + ++state.created
      return Response.json({ id, pickerUri: 'https://photos.google.com/picker/' + id,
        expireTime: new Date(Date.now() + 60_000).toISOString(), mediaItemsSet: false })
    }
  }, previouslyGranted)
}

try {
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const devMode = manager.locator('#devMode')
  if (!await devMode.evaluate((toggle) => toggle.checked)) await devMode.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  assert.equal(id, 'igacbcmbkglkglkindhcpmagafnboolj')
  const root = 'chrome-extension://' + id + '/'
  const workerUrl = root + 'background.js'
  async function reloadWorker(page) {
    const next = context.waitForEvent('serviceworker', { predicate: (w) => w.url() === workerUrl, timeout: 15_000 })
    await page.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
    return next
  }
  // Loading an unpacked update can retire a worker from a previous test run.
  // Start the fixture on a worker specifically observed after our reload.
  const setup = await context.newPage()
  await setup.goto(root + 'picker-finished.html')
  assert.equal((await setup.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_CONFIG' }))).ok, true)
  await setup.evaluate(async () => {
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.2' })
    await chrome.storage.session.clear()
  })
  const worker = await reloadWorker(setup)
  await simulateGoogle(worker, false)

  const popup = await context.newPage()
  await popup.goto(root + 'popup.html')
  await popup.locator('#open-options').click()
  const getOptions = () => context.pages().find((page) => page.url() === root + 'options.html')
  for (let i = 0; i < 50 && !getOptions(); i++) await delay(100)
  const options = getOptions()
  assert.ok(options, 'The popup should open the connection settings.')
  await options.locator('#use-chrome-account').click()
  await options.locator('#connection-dot.connected').waitFor()
  assert.match(await options.locator('#connection-detail').innerText(), /primary@example\.test/)
  assert.deepEqual(await worker.evaluate(() => [globalThis.profileFixture.visible, globalThis.profileFixture.web]), [1, 0])
  const binding = await options.evaluate(async () => (await chrome.storage.local.get('gpfcGoogleWebOAuth')).gpfcGoogleWebOAuth)
  assert.equal(binding.format, 'gcm-v1')
  assert.ok(!JSON.stringify(binding).includes('fixture-primary'))
  const decoded = await options.evaluate(async envelope => {
    const request = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const db = await request(indexedDB.open('yuanpick-local', 1))
    const key = await request(db.transaction('keys').objectStore('keys').get('binding'))
    db.close()
    if (key.extractable) throw Error('Unexpected exportable key')
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(envelope.iv) }, key, new Uint8Array(envelope.ciphertext))
    return JSON.parse(new TextDecoder().decode(data))
  }, binding)
  assert.deepEqual(decoded, { provider: 'chrome-profile', accountId: 'fixture-primary' })

  const fresh = await reloadWorker(options)
  await simulateGoogle(fresh, true)
  const restored = await context.newPage()
  await restored.goto(root + 'options.html')
  await restored.locator('#connection-dot.connected').waitFor()
  assert.match(await restored.locator('#connection-detail').innerText(), /primary@example\.test/)
  assert.equal(await restored.evaluate(async () => Boolean(await chrome.alarms.get('gpfcGoogleAuthorizationRenewal'))), false)

  await fresh.evaluate(() => { globalThis.profileFixture.id = 'fixture-other' })
  await restored.reload()
  await restored.locator('#connection-dot.disconnected').waitFor()
  await restored.locator('#disconnect').click()
  await restored.waitForFunction(() => document.querySelector('#disconnect').hidden)
  const stored = await restored.evaluate(async () => ({
    local: await chrome.storage.local.get(['gpfcGoogleAuthDisconnected', 'gpfcGoogleWebOAuth']),
    session: await chrome.storage.session.get('gpfcGoogleWebOAuth'),
  }))
  assert.deepEqual(stored, { local: { gpfcGoogleAuthDisconnected: true }, session: {} })
  assert.deepEqual(await fresh.evaluate(() => [globalThis.profileFixture.visible, globalThis.profileFixture.web]), [0, 0])
  console.log('Chrome options, profile consent, reload, profile change and disconnect passed with simulated Google Identity.')
} finally {
  await context.close()
}
