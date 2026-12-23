import { watchForExtraNotice } from './review-fixture.mjs'
/* global chrome, document */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.GPFC_RUNTIME_NODE_MODULES
  ? resolve(process.env.GPFC_RUNTIME_NODE_MODULES, 'playwright') : 'playwright')
const context = await chromium.launchPersistentContext(resolve('.cache/browser-picker-finish-window'), {
  executablePath: process.env.GPFC_CHROME_PATH || resolve(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  headless: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
context.setDefaultTimeout(8000)
const assertNoExtraNotice = watchForExtraNotice(context)
try {
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const toggle = manager.locator('#devMode')
  if (!await toggle.evaluate(el => el.checked)) await toggle.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  assert.equal(id, 'igacbcmbkglkglkindhcpmagafnboolj')
  const root = 'chrome-extension://' + id + '/'
  const setup = await context.newPage()
  await setup.goto(root + 'picker-finished.html')
  await setup.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: 'GET_CONFIG' })
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.2' })
    await chrome.storage.session.clear()
    await chrome.storage.local.set({ gpfcGoogleWebOAuth: { provider: 'chrome-profile', accountId: 'fixture' } })
  })
  const next = context.waitForEvent('serviceworker', { predicate: w => w.url() === root + 'background.js', timeout: 15000 })
  await setup.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  const worker = await next
  await worker.evaluate(() => {
    const state = { next: 0, chosen: {}, closed: [], opened: [] }
    globalThis.closeFixture = state
    const filter = { windowTypes: ['normal', 'popup', 'app'] }
    chrome.windows.onRemoved.addListener(id => state.closed.push(id), filter)
    chrome.windows.onCreated.addListener(w => state.opened.push(w.id), filter)
    const discard = chrome.tabs.discard.bind(chrome.tabs)
    chrome.tabs.discard = async id => {
      const tab = await chrome.tabs.get(id)
      if (state.refuseActive && tab.active) throw new Error('The active tab cannot be discarded.')
      return discard(id)
    }
    chrome.identity.getProfileUserInfo = async () => ({ id: 'fixture' })
    chrome.identity.getAuthToken = async () => ({ token: 'fixture', grantedScopes: ['https://www.googleapis.com/auth/photospicker.mediaitems.readonly'] })
    const session = n => ({
      id: 'api-' + n, pickerUri: 'https://photos.google.com/' + (n === 4 ? 'open/' : 'picker/p/') + 'link-' + n,
      expireTime: new Date(Date.now() + 300000).toISOString(),
      mediaItemsSet: Boolean(state.chosen[n]), pollingConfig: { pollInterval: '0.5s', timeoutIn: '120s' },
    })
    globalThis.fetch = async (value, init = {}) => {
      const url = new URL(value)
      if (url.hostname === 'lh3.googleusercontent.com') return new Response(Uint8Array.of(137,80,78,71), { headers: { 'Content-Type': 'image/png' } })
      if (url.hostname !== 'photospicker.googleapis.com') throw Error('Unexpected fixture service')
      if (init.method === 'DELETE') return new Response(null, { status: 204 })
      if (url.pathname === '/v1/sessions') return Response.json(session(++state.next))
      if (url.pathname.includes('/sessions/api-')) return Response.json(session(Number(url.pathname.split('api-').pop())))
      if (url.pathname.endsWith('/mediaItems')) return Response.json({ mediaItems: [{ id: 'image', type: 'PHOTO',
        mediaFile: { filename: 'fixture.png', mimeType: 'image/png', baseUrl: 'https://lh3.googleusercontent.com/image' } }] })
      throw Error('Unexpected fixture request')
    }
  })
  await context.exposeBinding('finishCloseFixture', (_source, n) => worker.evaluate(n => { globalThis.closeFixture.chosen[n] = true }, n))
  await context.route('https://photos.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Picker fixture</title>' }))
  await context.route('https://chatgpt.com/**', route => route.fulfill({ contentType: 'text/html', body:
    '<form id="composer" style="position:fixed;bottom:30px;left:10%;width:80%;height:80px;border:1px solid"><button type="button" data-testid="composer-plus-btn">+</button><textarea id="prompt-textarea"></textarea><input id="upload" type="file" multiple accept="image/*"></form>' }))
  for (const mode of ['completed-page', 'google-autoclose', 'active-picker', 'opaque-redirect']) {
    await worker.evaluate(mode => {
      globalThis.closeFixture.refuseActive = mode === 'active-picker'
    }, mode)
    const chat = await context.newPage()
    await chat.goto('https://chatgpt.com/')
    await chat.locator('textarea').fill('unsent draft')
    await chat.evaluate(() => document.querySelector('#upload').addEventListener('change', event => {
      const preview = document.createElement('span')
      preview.dataset.testid = 'attachment-preview'
      preview.textContent = event.target.files[0].name
      document.querySelector('form').append(preview)
    }))
    const nextPopup = context.waitForEvent('page')
    await chat.locator('#gpfc-google-photos-button').click()
    const picker = await nextPopup
    await picker.waitForURL('https://photos.google.com/**', { waitUntil: 'commit' })
    const original = new URL(picker.url())
    if (mode === 'opaque-redirect') assert.match(original.pathname, /^\/open\//)
    const n = Number(original.pathname.match(/link-(\d+)/)?.[1])
    assert.ok(n)
    const autoclose = original.pathname.endsWith('/autoclose')
    await chat.waitForFunction(() => !document.querySelector('#gpfc-google-photos-button').disabled)
    const winId = await worker.evaluate(() => globalThis.closeFixture.opened.at(-1))
    assert.ok(Number.isInteger(winId))
    assert.equal(await worker.evaluate(async id => (await chrome.windows.get(id)).type, winId), 'popup')
    // The official entry link and the browser's final integration route can use different identifiers.
    const finalPath = '/integration/picker/session/00000000-0000-4000-8000-' + String(n).padStart(12, '0')
    await picker.route('https://photos.google.com/**', route => route.fulfill({ contentType: 'text/html', body:
      '<button id="done">Done</button><script>history.replaceState(null,"",' + JSON.stringify(finalPath + '?obfsgid=fixture') + ');' +
      'const guard=e=>{e.preventDefault();e.returnValue=""};addEventListener("beforeunload",guard);' +
      'document.querySelector("#done").onclick=async()=>{await window.finishCloseFixture(' + n + ');' +
      (mode === 'google-autoclose' && autoclose ? 'removeEventListener("beforeunload",guard);window.close();' : 'document.body.textContent="完成！";') + '}</script>' }))
    await picker.goto(original.href)
    await picker.waitForURL(url => url.pathname === finalPath)
    const dialogs = []
    picker.on('dialog', d => { dialogs.push(d.type()); void d.dismiss().catch(() => {}) })
    await picker.locator('#done').click()

    await chat.locator('[data-testid="attachment-preview"]').waitFor()
    const until = Date.now() + 6500
    while (Date.now() < until && !await worker.evaluate(id => globalThis.closeFixture.closed.includes(id), winId)) await delay(50)
    const removed = await worker.evaluate(async id => ({
      event: globalThis.closeFixture.closed.includes(id), exists: Boolean(await chrome.windows.get(id).catch(() => null)),
    }), winId)
    assert.deepEqual(removed, { event: true, exists: false }, mode + ': Chrome must remove the actual window')
    assert.deepEqual(dialogs, [])
    assert.equal(autoclose, true)
    assert.equal(await chat.locator('textarea').inputValue(), 'unsent draft')
    assert.deepEqual(await chat.locator('[data-testid="attachment-preview"]').allTextContents(), ['fixture.png'])
    console.log(mode + ': window removal event observed, window no longer exists, one attachment, intact draft, zero leave dialogs.')
    await chat.close()
  }
  assertNoExtraNotice()
} finally {
  await context.close()
}
