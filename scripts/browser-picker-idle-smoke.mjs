import { watchForExtraNotice } from './review-fixture.mjs'
/* global chrome, document, window */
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
const reading = process.argv.includes('--reading')
const pageError = reading || process.argv.includes('--page-error')
const installedPackage = Boolean(process.env.GPFC_EXTENSION_PATH)
const profile = reading ? 'browser-picker-reading' : pageError ? 'browser-picker-page-error' : repeat ? 'browser-picker-idle-cycles' : workerOnly ? 'browser-picker-worker-wake'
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
        const { fixtureOpaqueLink } = await chrome.storage.session.get('fixtureOpaqueLink')
        const session = { id, pickerUri: 'https://photos.google.com' + (fixtureOpaqueLink ? '/open/' : '/integration/picker/session/') + id,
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

const assertNoExtraNotice = watchForExtraNotice(context)
try {
  await context.route('https://**/*', route => route.abort())
  const unusableLinks = new Set()
  let failAllPages = false
  let rejectNext = false
  const renderedErrors = new Set()
  await context.exposeBinding('recordRejectedPage', ({ page }) => { renderedErrors.add(page.url()) })
  await context.route('https://photos.google.com/**', route => {
    const path = new URL(route.request().url()).pathname
    const opaque = path.startsWith('/open/')
    const id = path.split('/')[opaque ? 2 : 4]
    if (rejectNext) { unusableLinks.add(id); rejectNext = false }
    const redirected = opaque ? '<script>setTimeout(()=>history.replaceState(null,"","/integration/picker/session/' + id + '?fixture"),250)</script>' : ''
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: redirected + ((unusableLinks.has(id) || failAllPages)
      ? '<main></main><script>setTimeout(()=>{document.querySelector("main").innerHTML="<div>无法打开 <span>Google 相册</span></div><p>返回到您开始操作的合作伙伴应用、网站、自助服务终端或其他设备，然后重新连接到 <span>Google 相册</span></p>";window.recordRejectedPage()},350)</script>'
      : '<div>无法打开 Google 相册</div><p hidden>重新连接到 Google 相册</p><button onclick="window.finishFixture()">完成</button>') })
  })
  await context.route('https://chatgpt.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<article style="height:9000px">Long conversation</article><form style="position:fixed;bottom:40px;left:10%;width:80%;height:80px;border:1px solid"><button type="button" data-testid="composer-plus-btn">+</button><textarea id="prompt-textarea"></textarea><input type="file" multiple accept="image/*"></form>' }))
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const dev = manager.locator('#devMode')
  if (!await dev.evaluate(el => el.checked)) await dev.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  const root = 'chrome-extension://' + id + '/'
  const setup = await context.newPage()
  await setup.goto(root + 'picker-finished.html')
  await setup.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: 'GET_CONFIG' })
    await chrome.storage.session.clear()
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ gpfcGoogleWebOAuth: { provider: 'chrome-profile', accountId: 'idle-fixture' } })
  })
  const ready = context.waitForEvent('serviceworker', { predicate: w => w.url() === root + 'background.js' })
  await setup.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  let worker = await ready
  const control = await context.newPage()
  await control.goto(root + 'picker-finished.html')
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
  await chat.evaluate(() => window.scrollTo(0, 2800))
  const readingPosition = await chat.evaluate(() => window.scrollY)
  assert.equal(readingPosition, 2800)
  let chatNavigations = 0
  chat.on('framenavigated', frame => { if (frame === chat.mainFrame()) chatNavigations++ })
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
  const modes = reading ? ['foreground-reading'] : pageError ? ['api-ok-page-error', 'persistent-page-error', 'already-selected', 'opaque-reconnect'] : repeat ? Array.from({ length: 10 }, () => cycle).flat()
    : workerOnly ? ['overnight-after-worker-stop'] : ['missing-at-provider', 'real-idle', 'overnight-after-worker-stop']
  for (const mode of modes) {
    // Await the actual storage result, then use the same snapshot in this cycle.
    const staleId = await control.evaluate(async mode => {
      const deadline = Date.now() + 10_000
      let standby
      while (!standby && Date.now() < deadline) {
        standby = (await chrome.storage.session.get('gpfcStandbyPickerSession')).gpfcStandbyPickerSession
        if (!standby) await new Promise(resolve => setTimeout(resolve, 30))
      }
      if (!standby?.sessionId || standby.used) throw Error('Expected an unused standby session')
      if (mode === 'opaque-reconnect') {
        const key = 'service-' + standby.sessionId
        const session = (await chrome.storage.session.get(key))[key]
        session.pickerUri = 'https://photos.google.com/open/' + session.id
        await chrome.storage.session.set({ [key]: session, fixtureOpaqueLink: true })
      }
      if (mode === 'missing-at-provider') await chrome.storage.session.remove('service-' + standby.sessionId)
      if (mode === 'api-ok-page-error' || mode === 'already-selected') {
        const key = 'service-' + standby.sessionId
        const session = (await chrome.storage.session.get(key))[key]
        session.pollingConfig.pollInterval = '45s'
        await chrome.storage.session.set({ [key]: session })
      }
      if (mode === 'overnight-after-worker-stop') {
        standby.createdAt -= 8 * 3600_000
        await chrome.storage.session.set({ gpfcStandbyPickerSession: standby })
      }
      return standby.sessionId
    }, mode)
    unusableLinks.add(staleId)
    failAllPages = mode === 'persistent-page-error'
    if (reading) {
      await chat.bringToFront()
      assert.equal(await chat.evaluate(() => document.visibilityState), 'visible')
      const start = Date.now()
      console.log('Reading the same visible conversation for 310 seconds at scrollY=2800.')
      await delay(idleMs)
      assert.ok(Date.now() - start >= idleMs)
      rejectNext = true
    }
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
      const reply = await control.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_CONFIG' }))
      assert.equal(reply.ok, true)
      worker = context.serviceWorkers().find(w => w.url() === root + 'background.js')
      assert.ok(worker)
      await instrument(worker)
    }
    const opened = context.waitForEvent('page')
    await button.click()
    const picker = await opened
    await picker.waitForURL('https://photos.google.com/**', { waitUntil: 'commit' })
    const entry = new URL(picker.url())
    let selected = entry.pathname.split('/')[mode === 'opaque-reconnect' ? 2 : 4]
    if (pageError && !reading) assert.equal(selected, staleId, 'Google API accepted the session and the browser opened its failed page')
    else assert.ok(selected && selected !== staleId, mode + ': first click navigated to the unusable Google Photos link')
    await picker.goto(entry.href)
    const closed = picker.waitForEvent('close')
    if (mode === 'already-selected') {
      await picker.evaluate(() => window.finishFixture())
    } else if (pageError) {
      await picker.waitForURL(url => url.hostname === 'photos.google.com' && url.pathname.startsWith('/integration/picker/session/') && url.pathname.split('/')[4] !== selected,
        { timeout: 10000, waitUntil: 'commit' })
      assert.ok([...renderedErrors].some(url => url.includes(selected)), 'The fixture rendered the actual reconnect screen')
      selected = new URL(picker.url()).pathname.split('/')[4]
      if (failAllPages) {
        await closed
        const problem = await control.evaluate(async () => Object.values((await chrome.storage.session.get('gpfcJobs')).gpfcJobs)
          .find(job => job.status === 'error'))
        assert.equal(problem?.pickerPageRetried, true)
        assert.match(problem.error, /fresh link|新链接/)
        assert.deepEqual(await chat.locator('[data-testid="attachment-preview"]').allTextContents(), attached)
        assert.equal(await chat.locator('textarea').inputValue(), 'unsent idle test draft')
        assert.equal(await chat.evaluate(() => window.scrollY), readingPosition)
        assert.equal(chatNavigations, 0)
        console.log('Persistent rejection stopped in the same window with an actionable error; draft and reading position preserved.')
        continue
      }
    }
    if (mode !== 'already-selected') {
      await picker.getByRole('button', { name: '完成' }).click()
    }

    attached.push(selected + '.png')
    await chat.getByText(selected + '.png', { exact: true }).waitFor()
    await closed
    assert.deepEqual(await chat.locator('[data-testid="attachment-preview"]').allTextContents(), attached)
    assert.equal(await chat.locator('textarea').inputValue(), 'unsent idle test draft')
    assert.equal(await chat.evaluate(() => window.scrollY), readingPosition)
    assert.equal(chatNavigations, 0)
    console.log(mode + ': first click delivered one attachment, preserved scroll and draft, and recorded zero chat navigations.')
  }
  assertNoExtraNotice()
} finally {
  await context.close()
}
