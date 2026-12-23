import { watchForExtraNotice } from './review-fixture.mjs'
/* global chrome, document, window */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.GPFC_RUNTIME_NODE_MODULES
  ? resolve(process.env.GPFC_RUNTIME_NODE_MODULES, 'playwright') : 'playwright')
const cold = process.argv.includes('--cold')
const mode = cold ? 'cold' : 'warm'
const context = await chromium.launchPersistentContext(resolve('.cache/browser-picker-click-consent-' + mode), {
  executablePath: process.env.GPFC_CHROME_PATH || resolve(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  headless: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'],
})

async function waitForPage(matches) {
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const page = context.pages().find(page => matches(page.url()))
    if (page) return page
    await delay(40)
  }
  throw Error('Expected fixture page did not open in ' + mode + ' mode')
}

const assertNoExtraNotice = watchForExtraNotice(context)
try {
  await context.route('https://**/*', route => route.abort())
  await context.route('https://photos.google.com/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<button id="done" onclick="window.finishPickerFixture()">Done</button><script>addEventListener("beforeunload",e=>{e.preventDefault();e.returnValue=""})</script>',
  }))
  await context.route('https://chatgpt.com/**', route => route.fulfill({
    contentType: 'text/html',
    body: `<form id="composer" style="position:fixed;left:15%;bottom:40px;width:70%;height:90px;border:1px solid">
      <button type="button" id="composer-plus-btn" data-testid="composer-plus-btn">+</button>
      <textarea id="prompt-textarea"></textarea><input type="file" id="upload" multiple accept="image/*"></form>`,
  }))
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const devMode = manager.locator('#devMode')
  if (!await devMode.evaluate(toggle => toggle.checked)) await devMode.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  assert.equal(id, 'igacbcmbkglkglkindhcpmagafnboolj')
  const root = 'chrome-extension://' + id + '/'
  const setup = await context.newPage()
  await setup.goto(root + 'picker-finished.html')
  await setup.evaluate(async () => {
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.2' })
    await chrome.storage.session.clear()
    await chrome.storage.local.set({ gpfcGoogleWebOAuth: { provider: 'chrome-profile', accountId: 'fixture' } })
  })
  const restarted = context.waitForEvent('serviceworker', { predicate: worker => worker.url() === root + 'background.js' })
  await setup.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  const worker = await restarted
  await worker.evaluate(cold => {
    const state = { sessions: 0, warmAttempted: false, rejected: false, approved: false, needsConsent: false, dialogs: 0, done: 0, lists: 0 }
    globalThis.fixture = state
    const scope = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'
    chrome.identity.getProfileUserInfo = async () => ({ id: 'fixture' })
    chrome.identity.removeCachedAuthToken = async () => { state.needsConsent = true }
    chrome.identity.getAuthToken = async details => {
      if (state.needsConsent && !state.approved) {
        if (!details.interactive) throw Error('OAuth2 not granted or revoked.')
        state.dialogs++
        const decision = new Promise(resolve => { state.approve = resolve })
        const tab = await chrome.tabs.create({ url: chrome.runtime.getURL('picker-finished.html') + '#fixture-consent' })
        await decision
        state.approved = true
        await chrome.tabs.remove(tab.id)
      }
      return { token: state.approved ? 'fixture-renewed' : 'fixture-cached', grantedScopes: [scope] }
    }
    const session = id => ({
      id, pickerUri: 'https://photos.google.com/picker/' + id,
      mediaItemsSet: Boolean(state.done), expireTime: new Date(Date.now() + 300_000).toISOString(),
      pollingConfig: { pollInterval: '0.4s', timeoutIn: '180s' },
    })
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input)
      if (url.hostname === 'photospicker.googleapis.com') {
        if (init.method === 'DELETE') return new Response(null, { status: 204 })
        if (url.pathname === '/v1/sessions') {
          state.warmAttempted = true
          if (cold && !state.approved) {
            const { gpfcJobs } = await chrome.storage.session.get('gpfcJobs')
            if (!Object.values(gpfcJobs ?? {}).some(job => job.status === 'creating_session')) {
              return new Response(null, { status: 503 })
            }
            state.rejected = true
            return new Response(null, { status: 401 })
          }
          return Response.json(session('fixture-' + ++state.sessions))
        }
        if (url.pathname.startsWith('/v1/sessions/')) {
          if (!state.approved) { state.rejected = true; return new Response(null, { status: 401 }) }
          return Response.json(session(url.pathname.split('/').pop()))
        }
        if (url.pathname === '/v1/mediaItems') {
          state.lists++
          return Response.json({ mediaItems: [{ id: 'image', type: 'PHOTO', mediaFile: {
            filename: 'fixture.png', mimeType: 'image/png', baseUrl: 'https://lh3.googleusercontent.com/fixture',
          } }] })
        }
      }
      if (url.hostname === 'lh3.googleusercontent.com') return new Response(Uint8Array.of(137,80,78,71),
        { headers: { 'content-type': 'image/png' } })
      throw Error('Unexpected fixture request')
    }
  }, cold)
  await context.exposeBinding('finishPickerFixture', () => worker.evaluate(() => { globalThis.fixture.done++ }))
  await context.exposeBinding('approvePickerFixture', () => worker.evaluate(() => globalThis.fixture.approve()))
  const chat = await context.newPage()
  await chat.goto('https://chatgpt.com/')
  await chat.locator('#prompt-textarea').fill('unsent fixture draft')
  await chat.evaluate(() => {
    document.querySelector('#upload').addEventListener('change', event => {
      const item = document.createElement('span')
      item.dataset.testid = 'attachment-preview'
      item.textContent = event.target.files[0].name
      document.querySelector('form').append(item)
    })
  })
  const button = chat.locator('#gpfc-google-photos-button')
  await button.waitFor()
  await worker.evaluate(async cold => {
    const until = Date.now() + 8000
    while (!(cold ? globalThis.fixture.warmAttempted : (await chrome.storage.session.get('gpfcStandbyPickerSession')).gpfcStandbyPickerSession)) {
      if (Date.now() > until) throw Error('Prewarm did not finish')
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    if (globalThis.fixture.dialogs) throw Error('Unexpected passive consent')
  }, cold)
  await button.click()
  const consentUrl = root + 'picker-finished.html#fixture-consent'
  const consent = await waitForPage(url => url === consentUrl)
  if (cold) assert.equal(context.pages().some(page => page.url().startsWith('https://photos.google.com/picker/')), false)
  await consent.evaluate(() => {
    const button = document.createElement('button')
    button.textContent = 'Approve test grant'
    button.onclick = () => window.approvePickerFixture()
    document.body.append(button)
  })
  await delay(12_500)
  await consent.getByRole('button', { name: 'Approve test grant' }).click()
  const picker = await waitForPage(url => url.startsWith('https://photos.google.com/picker/'))
  assert.equal(new URL(picker.url()).pathname.endsWith('/autoclose'), true)
  // Extension windows can commit before interception attaches.
  await picker.goto(picker.url())
  const dialogs = []
  picker.on('dialog', dialog => dialogs.push(dialog.type()))
  const popupId = await worker.evaluate(async () => Object.values((await chrome.storage.session.get('gpfcJobs')).gpfcJobs)
    .find(job => job.status === 'picking').pickerWindowId)
  await picker.locator('#done').click()

  await chat.locator('[data-testid="attachment-preview"]').waitFor({ timeout: 8000 })
  const closedAt = Date.now() + 5000
  while (await worker.evaluate(id => chrome.tabs.query({ windowId: id }).then(tabs => tabs.length, () => 0), popupId)) {
    if (Date.now() > closedAt) throw Error('The completed Picker still owns a Chrome tab; dialogs=' + JSON.stringify(dialogs))
    await delay(40)
  }
  assert.deepEqual(dialogs, [])
  assert.equal(await chat.locator('#prompt-textarea').inputValue(), 'unsent fixture draft')
  assert.deepEqual(await chat.locator('[data-testid="attachment-preview"]').allTextContents(), ['fixture.png'])
  assert.deepEqual(await worker.evaluate(() => {
    const { rejected, dialogs, done, lists } = globalThis.fixture
    return { rejected, dialogs, done, lists }
  }), { rejected: true, dialogs: 1, done: 1, lists: 1 })
  console.log('Passed in Chrome: ' + mode + ' 401, one click to consent, 12.5 s decision, one Done, zero beforeunload dialogs, popup gone, one attachment and an intact draft.')
  assertNoExtraNotice()
} finally {
  await context.close()
}
