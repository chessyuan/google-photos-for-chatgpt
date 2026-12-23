/* global document, getComputedStyle */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'

const results = { started:new Date().toISOString(), simulatedOrigin:true, pages:[], externalRequests:[] }
const browser = await chromium.launchPersistentContext(resolve('.cache/yuanpick-site-profile'), {
  executablePath:process.env.GPFC_CHROME_PATH || resolve(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  headless:true, serviceWorkers:'block',
  args:['--disable-features=AutofillAiWalletPrivatePasses','--no-first-run','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  const page = await browser.newPage()
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://chessyuan.com' || !/^\/yuanpick\/(?:privacy\/|support\/|terms\/|site\.css|icon\.png)?$/.test(url.pathname)) {
      results.externalRequests.push(url.origin)
      await route.abort()
    } else await route.fulfill({path:'release/website'+url.pathname+(url.pathname.endsWith('/')?'index.html':'')})
  })
  for (const section of ['', 'privacy/', 'terms/', 'support/']) {
    for (const width of [360,1280]) {
      await page.setViewportSize({width,height:800})
      const colors = new Set()
      for (const colorScheme of ['light','dark']) {
        await page.emulateMedia({colorScheme})
        await page.goto('https://chessyuan.com/yuanpick/'+section)
        await page.locator('nav a[href="#zh"]').click()
        assert.ok(page.url().endsWith('#zh'))
        assert.ok(await page.locator('#zh').isVisible())
        await page.locator('nav a[href="#en"]').click()
        assert.ok(page.url().endsWith('#en'))
        const info = await page.evaluate(()=>({
          width:document.documentElement.scrollWidth,
          background:getComputedStyle(document.body).backgroundColor,
          icon:document.querySelector('nav img').naturalWidth,
        }))
        assert.ok(info.width<=width,section+' overflow at '+width)
        assert.equal(info.icon,512)
        colors.add(info.background)
        results.pages.push({section,width,colorScheme})
        if (!section && width===1280 && colorScheme==='light') {
          await page.evaluate(() => document.documentElement.scrollTop = 0)
          await page.screenshot({path:'.cache/site-preview.png'})
        }
      }
      assert.equal(colors.size,2)
    }
  }
  assert.deepEqual(results.externalRequests,[])
  results.passed = true
  console.log('Passed',results.pages.length,'offline website layouts. No third-party requests.')
} finally {
  await browser.close()
  await mkdir('release/test-reports',{recursive:true})
  await writeFile('release/test-reports/site.json',JSON.stringify(results,null,2)+'\n')
}
