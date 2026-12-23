/* global chrome, document */
import { chromium } from 'playwright'
import JSZip from 'jszip'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'
const { filename, sha256 } = JSON.parse(await readFile('release/test-reports/first-package.json','utf8'))
const data = await JSZip.loadAsync(await readFile('release/chrome-web-store/'+filename),{ checkCRC32:true })
assert.match(sha256,/^[0-9a-f]{64}$/)
const dir = resolve('.cache/first-inspection-'+sha256.slice(0,12))
for (const [name,file] of Object.entries(data.files)) {
  const path = resolve(dir,name)
  assert.ok(path.startsWith(dir+'/') || path.startsWith(dir+'\\'))
  await mkdir(dirname(path),{ recursive:true })
  await writeFile(path,await file.async('nodebuffer'))
}
const context = await chromium.launchPersistentContext(resolve('.cache/browser-first-upload'), {
  executablePath: process.env.GPFC_CHROME_PATH || resolve(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  headless:true,ignoreDefaultArgs:['--disable-extensions'],
  args:['--disable-features=AutofillAiWalletPrivatePasses','--enable-unsafe-extension-debugging',
    '--no-first-run','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND'],
})
context.setDefaultTimeout(10000)
try {
  const manager = await context.newPage()
  await manager.goto('chrome://extensions/')
  const toggle = manager.locator('#devMode')
  if (!await toggle.evaluate(el => el.checked)) await toggle.click()
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: dir })
  const worker = context.serviceWorkers().find(w=>w.url().includes(id)) || await context.waitForEvent('serviceworker')
  await worker.evaluate(() => {
    globalThis.requested = 0
    const blocked = async () => { globalThis.requested++; throw Error('Unconfigured access') }
    chrome.identity.getProfileUserInfo = chrome.identity.getAuthToken = chrome.identity.launchWebAuthFlow = globalThis.fetch = blocked
  })
  const page = await context.newPage()
  await page.goto('chrome-extension://' + id + '/options.html')
  const manifest = await page.evaluate(() => chrome.runtime.getManifest())
  assert.ok(!manifest.oauth2 && !manifest.key)
  assert.equal(manifest.name,'YuanPick')
  assert.equal(manifest.version,'1.4.2')
  await page.locator('#connect').click()
  await page.locator('#status.error').waitFor()
  assert.equal(await page.locator('#status').textContent(),await page.evaluate(()=>chrome.i18n.getMessage('developmentBuildNotConfigured')))
  await page.goto('chrome-extension://' + id + '/popup.html')
  await page.locator('#status.error').waitFor()
  assert.ok(await page.locator('#select-photos').isDisabled())
  assert.ok(await page.evaluate(()=>document.body.scrollWidth <= 364 || document.querySelector('main').offsetWidth === 364))
  assert.equal(await worker.evaluate(() => globalThis.requested),0)
  console.log('Extracted ID-only ZIP loaded in isolated Chrome. No OAuth metadata or key, unconfigured warning, no Google account or network attempts.')
} finally { await context.close() }
