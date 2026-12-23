/* global chrome */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { chromium } = process.env.GPFC_RUNTIME_NODE_MODULES
  ? require(resolve(process.env.GPFC_RUNTIME_NODE_MODULES, 'playwright'))
  : require('playwright')

async function waitForState(description, check, timeout = 10_000) {
  const deadline = Date.now() + timeout
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for ' + description)
    await delay(250)
  }
}

const context = await chromium.launchPersistentContext(resolve('.cache/browser-auth-profile'), {
  executablePath: process.env.GPFC_CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [
    '--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
  ],
})

try {
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const developerMode = manager.locator('#devMode')
  if (!await developerMode.evaluate((toggle) => toggle.checked)) await developerMode.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  assert.equal(id, 'igacbcmbkglkglkindhcpmagafnboolj')
  const page = await context.newPage()
  const root = 'chrome-extension://' + id + '/'
  await page.goto(root + 'picker-finished.html')
  const service = await context.newCDPSession(page)
  let version
  service.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const v of versions) if (v.scriptURL === root + 'background.js') version = v
  })
  await service.send('ServiceWorker.enable')
  const expiry = await page.evaluate(async () => {
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.2' })
    const expiresAt = Date.now() + 3600_000
    await chrome.storage.session.set({ gpfcGoogleWebOAuth: {
      token: 'synthetic-before-reload', expiresAt, selectedAt: 123, loginHint: 'synthetic-account',
      grantedScopes: ['https://www.googleapis.com/auth/photospicker.mediaitems.readonly'],
    } })
    await chrome.alarms.clear('gpfcGoogleAuthorizationRenewal')
    return expiresAt
  })
  await waitForState('active worker', () => version?.runningStatus === 'running')
  await service.send('ServiceWorker.stopWorker', { versionId: version.versionId })
  await waitForState('worker stop', () => version?.runningStatus === 'stopped')
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_CONFIG' }))
  await waitForState('worker wake', () => version?.runningStatus === 'running')
  const worker = context.serviceWorkers().find(sw => sw.url() === root + 'background.js')
  const probe = await context.newPage()
  await probe.goto(root + 'picker-finished.html')
  await waitForState('alarm restoration', () => probe.evaluate(async (expiry) =>
    (await chrome.alarms.get('gpfcGoogleAuthorizationRenewal'))?.scheduledTime === expiry - 5 * 60_000,
  expiry))
  assert.equal(await probe.evaluate(async () => (await chrome.tabs.query({ url: 'https://chatgpt.com/*' })).length), 0)

  // Only Google is simulated. Timers, worker restart, extension UI and both
  // storage areas use Chrome. Exercise a missed expiry and one real retry.
  await worker.evaluate(async () => {
    const { gpfcGoogleWebOAuth: stored } = await chrome.storage.session.get('gpfcGoogleWebOAuth')
    await chrome.storage.session.set({ gpfcGoogleWebOAuth: { ...stored, expiresAt: Date.now() - 3600_000 } })
    const modes = []
    globalThis.gpfcTestModes = modes
    let audience
    chrome.identity.launchWebAuthFlow = async ({ url, interactive }) => {
      modes.push(interactive)
      if (interactive) throw new Error('Unexpected interactive OAuth in background')
      if (modes.length === 1) throw new Error('The page could not be loaded.')
      const params = new URL(url).searchParams
      audience = params.get('client_id')
      return chrome.identity.getRedirectURL() + '#' + new URLSearchParams({
        state: params.get('state'), scope: params.get('scope'),
        access_token: 'synthetic-after-retry', expires_in: '3600',
      })
    }
    globalThis.fetch = async (url) => {
      const { origin, pathname } = new URL(url)
      if (origin === 'https://oauth2.googleapis.com' && pathname === '/tokeninfo') {
        return Response.json({ aud: audience, sub: 'synthetic-account' })
      }
      if (origin === 'https://oauth2.googleapis.com' && pathname === '/revoke') return new Response(null)
      throw new Error('Unexpected test request')
    }
    await chrome.alarms.create('gpfcGoogleAuthorizationRenewal', { when: Date.now() + 100 })
  })
  await waitForState('retry scheduling', () => probe.evaluate(async () => {
    const { gpfcGoogleWebOAuth: account } = await chrome.storage.session.get('gpfcGoogleWebOAuth')
    const alarm = await chrome.alarms.get('gpfcGoogleAuthorizationRenewal')
    return account.renewalFailure?.code === 'unavailable' && alarm?.scheduledTime === account.renewalFailure.retryAt
  }))
  const options = await context.newPage()
  await options.goto(root + 'options.html')
  await options.locator('#disconnect').waitFor({ state: 'visible' })
  assert.equal(await options.locator('#reconnect').isVisible(), true)
  await waitForState('scheduled same-account recovery', () => probe.evaluate(async () => {
    const { gpfcGoogleWebOAuth: account } = await chrome.storage.session.get('gpfcGoogleWebOAuth')
    const alarm = await chrome.alarms.get('gpfcGoogleAuthorizationRenewal')
    if ((await chrome.storage.local.get('gpfcGoogleWebOAuth')).gpfcGoogleWebOAuth?.token) throw Error('Disk token')
    return account.token === 'synthetic-after-retry' && alarm?.scheduledTime === account.expiresAt - 5 * 60_000
  }), 90_000)
  assert.deepEqual(await worker.evaluate(() => globalThis.gpfcTestModes), [false, false])
  await options.locator('#disconnect').click()
  await waitForState('disconnect cleanup', () => probe.evaluate(async () => {
    const { gpfcGoogleWebOAuth, gpfcGoogleAuthDisconnected } = await chrome.storage.local.get([
      'gpfcGoogleWebOAuth', 'gpfcGoogleAuthDisconnected',
    ])
    return gpfcGoogleAuthDisconnected && !gpfcGoogleWebOAuth && !await chrome.alarms.get('gpfcGoogleAuthorizationRenewal')
  }))
  console.log('Passed: cold-start alarm recovery, no open ChatGPT tab, silent recovery after an offline expiry, two non-interactive attempts, and disconnect cleanup.')
} finally {
  await context.close()
}
