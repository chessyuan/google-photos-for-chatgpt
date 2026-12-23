/* global chrome, document */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { reviewPage } from './review-fixture.mjs'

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
  const setup = await context.newPage()
  await setup.goto(root + 'picker-finished.html')
  await setup.evaluate(async () => {
    await chrome.storage.local.clear()
    await chrome.storage.session.clear()
    await chrome.storage.local.set({ yuanpickNotice: 'obsolete', gpfcGoogleWebOAuth: { token: 'synthetic-legacy', loginHint: 'old' } })
  })
  const restart = context.waitForEvent('serviceworker', { predicate: w => w.url() === root + 'background.js' })
  await setup.evaluate(() => chrome.runtime.reload()).catch(() => undefined)
  const worker = await restart
  await worker.evaluate(() => {
    const stats = globalThis.stats = { profile: 0, native: 0, web: 0, requests: 0, bytes: 0, deletes: 0, picked: [], next: 0 }
    chrome.identity.getProfileUserInfo = async () => { stats.profile++; return { id: 'simulated-account', email: 'demo@example.test' } }
    chrome.identity.getAuthToken = async ({ interactive }) => {
      stats.native++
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
        if (url.pathname === '/v1/mediaItems') return Response.json({ mediaItems: ['snow', 'river'].map(id => ({
          id, type: 'PHOTO', mediaFile: { filename: id + '.png', mimeType: 'image/png', baseUrl: 'https://lh3.googleusercontent.com/' + id },
        })) })
      }
      if (url.hostname === 'lh3.googleusercontent.com') {
        stats.bytes++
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
  console.log('Legacy token removed before first use')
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
  await delay(250)
  await button.click()
  const notice = await reviewPage(context, '#notice')
  await capture(notice, '01-privacy', 'light')
  const policyOpened = context.waitForEvent('page')
  await notice.locator('nav a').first().click()
  const policy = await policyOpened
  await policy.locator('article#zh').waitFor()
  assert.ok(policy.url().startsWith(root + 'privacy/index.html'))
  assert.match(await policy.locator('article#en').innerText(), /Limited Use/)
  await policy.close()
  await notice.locator('#cancel').click()
  await options.bringToFront()
  await options.locator('#connect').click()
  const closed = await reviewPage(context, '#notice')
  await closed.close()
  await options.locator('#status.error').waitFor()
  assert.deepEqual(await snapshot(), { profile: 0, native: 0, web: 0, requests: 0, bytes: 0, deletes: 0, picked: [], next: 0 })
  console.log('Cold startup, obsolete notice, idle alarm, hover, two tabs, settings, cancel and window close caused zero account or API calls')
  await chat.bringToFront()
  await button.click()
  const consent = await reviewPage(context, '#notice')
  const pickerPromise = context.waitForEvent('page')
  await consent.locator('#allow').click()
  async function finish(next) {
    const picker = await next
    await picker.waitForURL('https://photos.google.com/**', { waitUntil: 'commit' })
    const selection = new URL(picker.url()).pathname.split('/')[2]
    await worker.evaluate(selection => { globalThis.stats.picked.push(selection) }, selection)
    return reviewPage(context)
  }
  const review = await finish(pickerPromise)
  assert.equal((await snapshot()).bytes, 0)
  assert.equal(await review.locator('#allow').isDisabled(), true)
  await capture(review, '02-review', 'dark')
  await review.locator('#cancel').click()
  await delay(350)
  assert.equal((await snapshot()).bytes, 0)
  assert.equal(await chat.locator('input').evaluate(el => el.files.length), 0)
  assert.ok((await snapshot()).deletes > 0)
  await chat.bringToFront()
  const pick = context.waitForEvent('page')
  await button.click()
  const allowed = await finish(pick)
  await allowed.locator('#protected').check()
  await allowed.locator('#allow').click()
  await chat.getByText('snow.png').waitFor()
  await chat.getByText('river.png').waitFor()
  assert.equal((await snapshot()).bytes, 2)
  assert.equal(await other.locator('input').evaluate(el => el.files.length), 0)
  assert.equal(await other.locator('textarea').inputValue(), 'different draft')
  assert.equal(await chat.locator('textarea').inputValue(), 'private draft')
  console.log('Rejected batch had zero downloads. Next batch transferred two files once to its original tab only. Both drafts intact.')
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
  assert.deepEqual(errors, [])
  console.log('Verified simulated native revoke, empty job/session/notice storage and screenshots for ' + lang)
} finally { await context.close() }
