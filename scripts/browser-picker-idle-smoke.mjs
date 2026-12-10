/* global chrome, document */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.GPFC_RUNTIME_NODE_MODULES
  ? resolve(process.env.GPFC_RUNTIME_NODE_MODULES, 'playwright') : 'playwright')
const idleMs = 310_000
const workerOnly = process.argv.includes('--worker-only')
const repeat = process.argv.includes('--repeat')
const installedPackage = Boolean(process.env.GPFC_EXTENSION_PATH)
const profile = repeat ? 'browser-picker-idle-cycles' : workerOnly ? 'browser-picker-worker-wake'
  : installedPackage ? 'browser-picker-idle-package' : 'browser-picker-idle'
const context = await chromium.launchPersistentContext(resolve('.cache', profile), {
  executablePath: process.env.GPFC_CHROME_PATH || resolve(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  headless: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
context.setDefaultTimeout(10_000)

// The simulated service retains its session IDs across real worker restarts.
// Expiring a launch link separately from API access models a stale browser URL.
async function instrument(worker) {
  await worker.evaluate(() => {
    if (globalThis.idleFixtureInstalled) throw Error('Expected a fresh worker global')
    globalThis.idleFixtureInstalled = true
    const open = chrome.windows.create.bind(chrome.windows)
    chrome.windows.create = async options => {
      await chrome.storage.session.set({ fixtureOpening: options.url })
      return open(options)
    }
    chrome.identity.getProfileUserInfo = async () => ({ id: 'idle-fixture' })
    chrome.identity.getAuthToken = async ({ interactive }) => {
      if (interactive) throw Error('Unexpected interactive sign-in')
      return { token: 'idle-fixture', grantedScopes: ['https://www.googleapis.com/auth/photospicker.mediaitems.readonly'] }
    }
    globalThis.fetch = async (value, init = {}) => {
      const url = new URL(value)
      if (url.hostname === 'lh3.googleusercontent.com') return new Response(Uint8Array.of(137,80,78,71),
        { headers: { 'Content-Type': 'image/png' } })
      if (url.hostname !== 'photospicker.googleapis.com') throw Error('Unexpected fixture request')
      if (url.pathname === '/v1/sessions' && init.method === 'POST') {
        const id = crypto.randomUUID()
        const session = { id, pickerUri: 'https://photos.google.com/integration/picker/session/' + id,
          expireTime: new Date(Date.now() + 3600_000).toISOString(), pollingConfig: { pollInterval: '0.3s', timeoutIn: '120s' } }
        await chrome.storage.session.set({ ['service-' + id]: session })
        return Response.json(session)
      }
      if (url.pathname === '/v1/mediaItems') {
        const id = url.searchParams.get('sessionId')
        return Response.json({ mediaItems: [{ id, type: 'PHOTO', mediaFile: {
          filename: id + '.png', mimeType: 'image/png', baseUrl: 'https://lh3.googleusercontent.com/image',
        } }] })
      }
      const key = 'service-' + url.pathname.split('/').pop()
      if (init.method === 'DELETE') {
        await chrome.storage.session.remove(key)
        return new Response(null, { status: 204 })
      }
      const session = (await chrome.storage.session.get(key))[key]
      if (!session) await new Promise(resolve => setTimeout(resolve, 600))
      return session ? Response.json(session) : Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 })
    }
  })
}

try {
  await context.route('https://**/*', route => route.abort())
  const unusableLinks = new Set()
  await context.route('https://photos.google.com/**', route => {
    const id = new URL(route.request().url()).pathname.split('/')[4]
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: unusableLinks.has(id)
      ? '<h1>无法打开 Google 相册</h1>' : '<button onclick="window.finishFixture()">完成</button>' })
  })
  await context.route('https://chatgpt.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<form style="position:fixed;bottom:40px;left:10%;width:80%;height:80px;border:1px solid"><button type="button" data-testid="composer-plus-btn">+</button><textarea id="prompt-textarea"></textarea><input type="file" multiple accept="image/*"></form>' }))
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const dev = manager.locator('#devMode')
  if (!await dev.evaluate(el => el.checked)) await dev.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  const root = 'chrome-extension://' + id + '/'
  const setup = await context.newPage()
  await setup.goto(root + 'test.html')
  await setup.evaluate(async () => {
    await chrome.storage.session.clear()
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ gpfcGoogleWebOAuth: { provider: 'chrome-profile', accountId: 'idle-fixture' } })
  })
  const ready = context.waitForEvent('serviceworker', { predicate: w => w.url() === root + 'background.js' })
  await setup.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  let worker = await ready
  const control = await context.newPage()
  await control.goto(root + 'test.html')
  const service = await context.newCDPSession(control)
  let runningVersion
  service.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) {
      if (version.scriptURL === root + 'background.js') runningVersion = version
    }
  })
  await service.send('ServiceWorker.enable')
  await instrument(worker)
  await context.exposeBinding('finishFixture', async ({ page }) => {
    const key = 'service-' + new URL(page.url()).pathname.split('/')[4]
    await control.evaluate(async key => {
      const session = (await chrome.storage.session.get(key))[key]
      if (!session) throw Error('Clicked a deleted session')
      await chrome.storage.session.set({ [key]: { ...session, mediaItemsSet: true } })
    }, key)
  })
  const chat = await context.newPage()
  await chat.goto('https://chatgpt.com/')
  await chat.locator('textarea').fill('unsent idle test draft')
  await chat.evaluate(() => document.querySelector('input').addEventListener('change', event => {
    const preview = document.createElement('span')
    preview.dataset.testid = 'attachment-preview'
    preview.textContent = event.target.files[0].name
    document.querySelector('form').append(preview)
  }))
  const button = chat.locator('#gpfc-google-photos-button')
  await button.waitFor()
  const attached = []
  const cycle = ['missing-at-provider', 'overnight-after-worker-stop']
  const modes = repeat ? Array.from({ length: 10 }, () => cycle).flat()
    : workerOnly ? ['overnight-after-worker-stop'] : ['missing-at-provider', 'real-idle', 'overnight-after-worker-stop']
  for (const mode of modes) {
    await control.waitForFunction(async () => Boolean((await chrome.storage.session.get('gpfcStandbyPickerSession')).gpfcStandbyPickerSession))
    const staleId = await control.evaluate(async mode => {
      const { gpfcStandbyPickerSession: standby } = await chrome.storage.session.get('gpfcStandbyPickerSession')
      if (mode === 'missing-at-provider') await chrome.storage.session.remove('service-' + standby.sessionId)
      if (mode === 'overnight-after-worker-stop') {
        standby.createdAt -= 8 * 3600_000
        await chrome.storage.session.set({ gpfcStandbyPickerSession: standby })
      }
      return standby.sessionId
    }, mode)
    unusableLinks.add(staleId)
    if (mode === 'real-idle') {
      await manager.bringToFront()
      const start = Date.now()
      console.log('Waiting ' + idleMs + ' ms with the same chat open.')
      await delay(idleMs)
      assert.ok(Date.now() - start >= idleMs)
      await chat.bringToFront()
    }
    if (mode === 'overnight-after-worker-stop') {
      assert.equal(runningVersion?.runningStatus, 'running')
      await service.send('ServiceWorker.stopWorker', { versionId: runningVersion.versionId })
      const until = Date.now() + 8000
      while (runningVersion.runningStatus !== 'stopped' && Date.now() < until) await delay(50)
      assert.equal(runningVersion.runningStatus, 'stopped')
      // Chrome can restart the same DevTools target with a new JS global.
      // Playwright need not emit a second target-created event in that case.
      const reply = await control.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_JOB' }))
      assert.equal(reply.ok, true)
      worker = context.serviceWorkers().find(w => w.url() === root + 'background.js')
      assert.ok(worker)
      await instrument(worker)
    }
    const opened = context.waitForEvent('page')
    await button.click()
    const picker = await opened
    const entry = new URL(await control.evaluate(async () => (await chrome.storage.session.get('fixtureOpening')).fixtureOpening))
    const selected = entry.pathname.split('/')[4]
    assert.ok(selected && selected !== staleId, mode + ': first click navigated to the unusable Google Photos link')
    await picker.waitForURL(url => url.href === entry.href, { waitUntil: 'commit' })
    await picker.goto(entry.href)
    const closed = picker.waitForEvent('close')
    await picker.getByRole('button', { name: '完成' }).click()
    attached.push(selected + '.png')
    await chat.getByText(selected + '.png', { exact: true }).waitFor()
    await closed
    assert.deepEqual(await chat.locator('[data-testid="attachment-preview"]').allTextContents(), attached)
    assert.equal(await chat.locator('textarea').inputValue(), 'unsent idle test draft')
    console.log(mode + ': fresh window on first click, one new attachment, original draft intact.')
  }
} finally {
  await context.close()
}
