/* global chrome, document, history */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { watchForExtraNotice } from './review-fixture.mjs'

const zh = process.argv.includes('--zh')
const lang = zh ? 'zh-CN' : 'en'
const assets = 'release/store-assets/' + lang
await mkdir(assets, { recursive: true })
const context = await chromium.launchPersistentContext(resolve('.cache/yuanpick-' + lang), {
  executablePath: process.env.GPFC_CHROME_PATH || resolve(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  headless: true, ignoreDefaultArgs: ['--disable-extensions'], locale: lang,
  args: ['--disable-features=AutofillAiWalletPrivatePasses', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND', '--lang=' + lang],
})
context.setDefaultTimeout(10000)
const errors = []
context.on('weberror', e => errors.push(e.error().message))
async function capture(page, name, scheme) {
  await page.emulateMedia({ colorScheme: scheme })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(160)
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= 800 && document.documentElement.scrollWidth <= 1280), true, 'viewport fit ' + name)
  assert.equal(await page.locator('html').getAttribute('lang'), lang)
  const data = await page.screenshot()
  await sharp(data).removeAlpha().png().toFile(assets + '/' + name + '.png')
}
try {
  await context.route('https://**/*', route => route.abort())
  await context.route('https://photos.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Simulated selection</p>' }))
  await context.route('https://chatgpt.com/**', route => route.fulfill({
    contentType: 'text/html', body: `<form style="position:fixed;bottom:40px;left:10%;width:80%;height:90px">
    <button type="button" data-testid="composer-plus-btn">+</button>
    <textarea id="prompt-textarea"></textarea><input type="file" multiple></form>
    <script>document.querySelector('input').onchange=e=>{ for(const file of e.target.files){
      const span=document.createElement('span');span.dataset.testid='attachment-preview';span.textContent=file.name;document.querySelector('form').append(span)
    }}</script>`,
  }))
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const toggle = manager.locator('#devMode')
  if (!await toggle.evaluate(el => el.checked)) await toggle.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve(process.env.GPFC_EXTENSION_PATH || 'dist') })
  const root = 'chrome-extension://' + id + '/'
  const assertNoExtraNotice = watchForExtraNotice(context)
  const setup = await context.newPage()
  await setup.goto(root + 'picker-finished.html')
  await setup.evaluate(async fresh => {
    await chrome.runtime.sendMessage({ type: 'GET_CONFIG' })
    await chrome.storage.local.clear()
    await chrome.storage.session.clear()
    if (!fresh) {
      await chrome.storage.local.set({ yuanpickNotice: '2026-12-23.2', gpfcGoogleWebOAuth: { token: 'synthetic-legacy', loginHint: 'old' } })
    }
  }, zh)
  const restart = context.waitForEvent('serviceworker', { predicate: w => w.url() === root + 'background.js' })
  await setup.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  const worker = await restart
  await worker.evaluate(() => {
    const stats = globalThis.stats = { profile: 0, native: 0, web: 0, requests: 0, bytes: 0, deletes: 0, picked: [], next: 0 }
    chrome.identity.getProfileUserInfo = async () => { stats.profile++; return { id: 'simulated-account', email: 'demo@example.test' } }
    chrome.identity.getAuthToken = async ({ interactive }) => {
      stats.native++
      if (interactive && stats.decline) throw Error('The user did not approve access.')
      if (!interactive && !stats.granted) throw Error('OAuth2 not granted or revoked.')
      stats.granted = true
      return { token: 'synthetic-grant', grantedScopes: ['https://www.googleapis.com/auth/photospicker.mediaitems.readonly'] }
    }
    chrome.identity.launchWebAuthFlow = async () => { stats.web++; throw Error('Unexpected account chooser') }
    chrome.identity.clearAllCachedAuthTokens = async () => { stats.granted = false }
    const session = id => ({ id, pickerUri: 'https://photos.google.com/picker/' + id, mediaItemsSet: stats.picked.includes(id),
      expireTime: new Date(Date.now() + 300000).toISOString(), pollingConfig: { pollInterval: '0.35s', timeoutIn: '120s' } })
    globalThis.fetch = async (input, init = {}) => {
      stats.requests++
      const url = new URL(input)
      if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/revoke') { stats.revoked = true; return new Response(null) }
      if (url.hostname === 'photospicker.googleapis.com') {
        if (init.method === 'DELETE') { stats.deletes++; return new Response(null, { status: 204 }) }
        if (url.pathname === '/v1/sessions') return Response.json(session('selection-' + ++stats.next))
        if (url.pathname.startsWith('/v1/sessions/')) return Response.json(session(url.pathname.split('/').at(-1)))
        if (url.pathname === '/v1/mediaItems' && stats.video) return Response.json({ mediaItems: [{
          id: 'clip', type: 'VIDEO', mediaFile: {
            filename: 'clip.mp4', mimeType: 'video/mp4', baseUrl: 'https://lh3.googleusercontent.com/clip',
            mediaFileMetadata: { videoMetadata: { processingStatus: 'READY' } },
          },
        }] })
        if (url.pathname === '/v1/mediaItems') return Response.json({ mediaItems: ['snow', 'river'].map(id => ({
          id, type: 'PHOTO', mediaFile: { filename: id + '.png', mimeType: 'image/png', baseUrl: 'https://lh3.googleusercontent.com/' + id },
        })) })
      }
      if (url.hostname === 'lh3.googleusercontent.com') {
        stats.bytes++
        if (url.pathname.startsWith('/clip')) return new Response(Uint8Array.of(0,1,2,3), { headers: { 'content-type': 'video/mp4' } })
        return new Response(Uint8Array.of(137,80,78,71), { headers: { 'content-type': 'image/png' } })
      }
      throw Error('Unexpected network request')
    }
  })
  const snapshot = () => worker.evaluate(() => globalThis.stats)
  const options = await context.newPage()
  await options.goto(root + 'options.html')
  await options.locator('.connection-dot.disconnected').waitFor()
  assert.equal(await options.evaluate(async () => Boolean((await chrome.storage.local.get('gpfcGoogleWebOAuth')).gpfcGoogleWebOAuth)), false)
  assert.deepEqual(await options.evaluate(async () => Object.keys(await chrome.storage.local.get(null))), [])
  assert.equal(await options.locator('#notice, #allow, #protected, #transfer, input[type=checkbox], dialog').count(), 0)
  console.log(zh ? 'Fresh installation without approval state' : 'Legacy token and old approval flag removed')
  const chat = await context.newPage()
  await chat.goto('https://chatgpt.com/')
  const other = await context.newPage()
  await other.goto('https://chatgpt.com/')
  await other.locator('textarea').fill('different draft')
  await chat.bringToFront()
  const button = chat.locator('#gpfc-google-photos-button')
  await chat.locator('textarea').fill('private draft')
  await button.hover()
  await options.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: 'WARM_PICKER' })
    await chrome.alarms.create('gpfcGoogleAuthorizationRenewal', { when: Date.now() + 50 })
  })
  await button.evaluate(el => el.click())
  await delay(250)
  await capture(options, '01-settings', 'light')
  await capture(options, '02-settings-dark', 'dark')
  const policyOpened = context.waitForEvent('page')
  await options.locator('a[data-i18n="privacyPolicy"]').click()
  const policy = await policyOpened
  await policy.locator('article#zh').waitFor()
  assert.equal(policy.url(), root + 'privacy/index.html' + (zh ? '#zh' : ''))
  assert.match(await policy.locator('article#en').innerText(), /Limited Use/)
  await policy.close()
  assert.deepEqual(await snapshot(), { profile: 0, native: 0, web: 0, requests: 0, bytes: 0, deletes: 0, picked: [], next: 0 })
  assertNoExtraNotice()
  console.log('Startup, idle alarm, hover, synthetic click, two tabs and settings caused zero account or API calls.')
  await chat.bringToFront()
  async function openPicker(trigger) {
    const next = context.waitForEvent('page')
    await trigger.click()
    const picker = await next
    await picker.waitForURL('https://photos.google.com/**', { waitUntil: 'commit' })
    return picker
  }
  async function finish(picker) {
    const selection = new URL(picker.url()).pathname.split('/')[2]
    const closed = picker.waitForEvent('close')
    await worker.evaluate(selection => { globalThis.stats.picked.push(selection) }, selection)
    await closed
  }
  const firstPicker = await openPicker(button)
  assertNoExtraNotice()
  assert.equal((await snapshot()).web, 0)
  assert.ok((await snapshot()).native > 0)
  assert.deepEqual(await options.evaluate(async () => Object.keys(await chrome.storage.local.get('yuanpickNotice'))), [])
  console.log('First trusted click opened the Picker directly without an extension prompt.')
  assert.equal((await snapshot()).bytes, 0)
  const cancelled = await options.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://chatgpt.com/*' }).then(tabs => tabs.filter(t => t.active))
    const { job } = await chrome.runtime.sendMessage({ type: 'GET_JOB', targetTabId: tab.id })
    const response = await chrome.runtime.sendMessage({ type: 'CANCEL_JOB', jobId: job.id })
    return response.job.status
  })
  assert.equal(cancelled, 'cancelled')
  await delay(350)
  assert.equal(firstPicker.isClosed(), true)
  assert.equal((await snapshot()).bytes, 0)
  assert.equal(await chat.locator('input').evaluate(el => el.files.length), 0)
  assert.ok((await snapshot()).deletes > 0)
  await chat.bringToFront()
  const movedPicker = await openPicker(button)
  await chat.evaluate(() => history.pushState({}, '', '/c/different'))
  await finish(movedPicker)
  await delay(350)
  assert.equal((await snapshot()).bytes, 0)
  assert.equal(await chat.locator('input').evaluate(el => el.files.length), 0)
  await chat.evaluate(() => history.pushState({}, '', '/'))
  for (const batch of [1, 2]) {
    await chat.bringToFront()
    const picker = await openPicker(button)
    assert.equal((await snapshot()).bytes, 2 * (batch - 1))
    await finish(picker)
    await chat.getByText('snow.png', { exact: true }).nth(batch - 1).waitFor()
    await chat.getByText('river.png', { exact: true }).nth(batch - 1).waitFor()
    assert.equal((await snapshot()).bytes, 2 * batch)
    assert.equal(await chat.locator('[data-testid="attachment-preview"]').count(), 2 * batch)
    assert.equal(await other.locator('input').evaluate(el => el.files.length), 0)
    assert.equal(await other.locator('textarea').inputValue(), 'different draft')
    assert.equal(await chat.locator('textarea').inputValue(), 'private draft')
    assertNoExtraNotice()
  }
  console.log('Cancel and switching chats prevented downloads. Two consecutive selections attached once each with zero extra prompts. Both drafts intact.')
  await worker.evaluate(() => { globalThis.stats.video = true })
  await chat.bringToFront()
  await finish(await openPicker(button))
  await chat.getByText('clip.mp4', { exact: true }).waitFor()
  assert.equal(await chat.locator('[data-testid="attachment-preview"]').count(), 5)
  assert.equal(await chat.locator('input').evaluate(el => el.files[0].type), 'video/mp4')
  assert.equal((await snapshot()).bytes, 5)
  assert.equal(await chat.locator('textarea').inputValue(), 'private draft')
  assert.equal(await other.locator('input').evaluate(el => el.files.length), 0)
  assertNoExtraNotice()
  console.log('A ready video also attached directly, without sending the message.')
  await options.reload()
  await options.locator('.connection-dot.connected').waitFor()
  await capture(options, '03-connection', 'light')
  await options.locator('#disconnect').click()
  await options.locator('.connection-dot.disconnected').waitFor()
  const after = await options.evaluate(async () => {
    const local = await chrome.storage.local.get(null)
    const session = await chrome.storage.session.get(null)
    return { local: Object.keys(local), session: Object.keys(session) }
  })
  assert.deepEqual(after, { local: ['gpfcGoogleAuthDisconnected'], session: [] })
  assert.equal((await snapshot()).revoked, true)
  // Refusing the provider's own grant must still stop all Picker activity.
  await worker.evaluate(() => { globalThis.stats.decline = true })
  const beforeDecline = await snapshot()
  await options.locator('#connect').click()
  await options.locator('#status.error').waitFor()
  assert.equal((await snapshot()).requests, beforeDecline.requests)
  assert.equal((await snapshot()).bytes, beforeDecline.bytes)
  assert.equal((await snapshot()).web, 0)
  assertNoExtraNotice()
  await worker.evaluate(() => { globalThis.stats.decline = false })
  await options.locator('#connect').click()
  await options.locator('.connection-dot.connected').waitFor()
  assertNoExtraNotice()
  await options.locator('#disconnect').click()
  await options.locator('.connection-dot.disconnected').waitFor()
  await chat.bringToFront()
  await finish(await openPicker(button))
  await chat.getByText('clip.mp4', { exact: true }).nth(1).waitFor()
  assert.equal((await snapshot()).bytes, 6)
  assert.equal(await chat.locator('textarea').inputValue(), 'private draft')
  assertNoExtraNotice()
  await options.reload()
  await options.locator('.connection-dot.connected').waitFor()
  await options.locator('#disconnect').click()
  await options.locator('.connection-dot.disconnected').waitFor()
  assert.deepEqual(await options.evaluate(async () => Object.keys(await chrome.storage.local.get(null))), ['gpfcGoogleAuthDisconnected'])
  assert.deepEqual(await options.evaluate(async () => Object.keys(await chrome.storage.session.get(null))), [])
  assertNoExtraNotice()
  assert.deepEqual(errors, [])
  console.log('Provider refusal stopped the operation. Settings and composer reconnect worked without extra clicks.')
  console.log('Verified simulated native revoke, empty job/session/notice storage and screenshots for ' + lang)
} finally { await context.close() }
