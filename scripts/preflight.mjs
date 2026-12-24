import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import sharp from 'sharp'

const reports = 'release/test-reports'
mkdirSync(reports, {recursive:true})
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const save = (file, object) => writeFileSync(join(reports,file), JSON.stringify(object,null,2)+'\n')
const version = json('package.json').version
const results = { version, started:new Date().toISOString(), node: process.version, steps:[], passed:false }
function step(label, args, env = process.env, rejection) {
  console.log(label)
  const run = spawnSync(process.execPath, args, {env:{...env,NO_COLOR:'1'}, encoding:'utf8', timeout:180000, maxBuffer:8*1024*1024})
  const output = (run.stdout || '') + (run.stderr || '')
  if (run.error) throw run.error
  if (rejection) {
    assert.notEqual(run.status,0)
    assert.match(output,rejection)
  } else if (run.status !== 0) {
    console.error(output.slice(-2500))
    throw Error(label+' failed')
  }
  results.steps.push({label, exit:run.status, ...(rejection ? {expectedRejection:true} : {})})
  return run.stdout
}

async function checkAssets() {
  const files = new Map([[ 'promo-1400x560.png',[1400,560]],['promo-440x280.png',[440,280]]])
  for (const size of [16,32,48,128,512]) files.set('yuanpick-'+size+'.png',[size,size])
  for (const locale of ['en','zh-CN']) {
    for (const img of ['01-settings','02-settings-dark','03-connection']) files.set(locale+'/'+img+'.png',[1280,800])
    const msg = json('dist/_locales/'+locale.replace('-','_')+'/messages.json')
    assert.equal(msg.extensionName.message,'YuanPick')
    assert.ok(msg.extensionDescription.message.length <= 132)
    assert.ok(read('release/store-listing/'+locale+'.md').includes(msg.extensionDescription.message))
  }
  for (const [name, dimensions] of files) {
    const image = await sharp('release/store-assets/'+name).metadata()
    assert.equal(image.format,'png')
    assert.deepEqual([image.width,image.height], dimensions)
    if (name.includes('/') || name.startsWith('promo')) assert.equal(image.hasAlpha,false,name)
  }
  results.pngFiles = files.size
}

function checkWebsite() {
  const base = 'release/website'
  let count = 0
  for (const section of ['', 'privacy/','terms/','support/']) {
    const pathname = '/yuanpick/'+section
    const doc = new JSDOM(read(base+pathname+'index.html'), {url:'https://chessyuan.com'+pathname}).window.document
    assert.equal(doc.querySelector('script,iframe,form,object,embed'), null)
    for (const id of ['en','zh']) assert.ok(doc.getElementById(id)?.textContent.length > 180)
    for (const el of doc.querySelectorAll('[href],[src]')) {
      const url = new URL(el.href || el.src)
      assert.equal(url.protocol,'https:')
      if (url.hostname !== 'chessyuan.com') {
        assert.equal(el.tagName,'A')
        continue
      }
      assert.ok(url.pathname.startsWith('/yuanpick/'))
      const file = base+url.pathname+(url.pathname.endsWith('/')?'index.html':'')
      assert.ok(existsSync(file),file)
      if (url.hash) assert.ok(read(file).includes('id="'+url.hash.slice(1)+'"'))
      count++
    }
  }
  const policy = html => [...new JSDOM(read(html)).window.document.querySelectorAll('article')].map(node=>node.textContent)
  assert.deepEqual(policy('dist/privacy/index.html'),policy(base+'/yuanpick/privacy/index.html'))
  results.website = { pages:4, localLinks:count, sameOfflinePolicy:true }
}

function checkStore() {
  const env = {...process.env, YUANPICK_CHANNEL:'store'}
  const keys = ['YUANPICK_ITEM_ID','YUANPICK_CHROME_ID','YUANPICK_WEB_ID']
  for (const key of keys) delete env[key]
  const cmd = ['scripts/release.mjs','store']
  step('Reject missing Store ID',cmd,env,/Missing or malformed YUANPICK_ITEM_ID/)
  env.YUANPICK_ITEM_ID = 'igacbcmbkglkglkindhcpmagafnboolj'
  step('Reject unpacked ID',cmd,env,/Do not reuse the unpacked ID/)
  env.YUANPICK_ITEM_ID = 'abcdefghijklmnop'.repeat(2)
  env.YUANPICK_CHROME_ID = json('dist/manifest.json').oauth2.client_id
  step('Reject GitHub project',cmd,env,/independent production OAuth project/)
  env.YUANPICK_CHROME_ID = '00000000-syntheticnative.apps.googleusercontent.com'
  env.YUANPICK_WEB_ID = env.YUANPICK_CHROME_ID
  step('Reject identical client IDs',cmd,env,/not to be strictly equal|strictly unequal|notStrictEqual/)
  env.YUANPICK_WEB_ID = '00000001-syntheticweb.apps.googleusercontent.com'
  step('Reject mixed projects',cmd,env,/strictly equal|strictEqual/)
  env.YUANPICK_WEB_ID = env.YUANPICK_WEB_ID.replace('00000001','00000000')
  const test = '.cache/channel-test'
  step('Synthetic Store ZIP verified in memory only', [...cmd,'--check-only'],env)
  const manifest = json(test+'/manifest.json')
  assert.equal(manifest.version,version+'.1')
  assert.equal(manifest.version_name,version)
  assert.ok(!manifest.key)
  assert.equal(manifest.oauth2.client_id,env.YUANPICK_CHROME_ID)
  const bg = read(test+'/background.js')
  assert.ok(bg.includes(env.YUANPICK_WEB_ID) && bg.includes(env.YUANPICK_ITEM_ID))
  assert.ok(!bg.includes('43154637059-'))
  assert.ok(!existsSync(test+'/test.html'))
  results.liveBindingVerified = false
}

try {
  for (const name of readdirSync('scripts').filter(name=>name.startsWith('browser-'))) {
    const src = read('scripts/'+name)
    if (/launchPersistentContext|--user-data-dir|chromium\.launch/.test(src)) assert.ok(src.includes('--disable-features=AutofillAiWalletPrivatePasses'),name)
  }
  step('Icons and artwork',['--experimental-strip-types','scripts/brand.mjs'])
  step('TypeScript',['node_modules/typescript/bin/tsc','--noEmit'])
  step('ESLint',['node_modules/eslint/bin/eslint.js','.','--max-warnings=0'])
  const tests = step('Vitest',['scripts/run-vitest.mjs'])
  results.testSummary = tests.split(/\r?\n/).filter(line=>/Test Files|Tests\s+|Duration\s+/.test(line)).map(line=>line.trim())
  save('data-path.json',JSON.parse(step('Synthetic data path',['scripts/benchmark-data-path.mjs'])))
  for (const name of ['github','first']) {
    step('Production '+name+' build and ZIP audit',['scripts/release.mjs',name])
    results[name] = json(reports+'/'+name+'-package.json').sha256
  }
  checkStore()
  checkWebsite()
  await checkAssets()
  if (process.argv.includes('--browser')) {
    const names = readdirSync(reports+'/browser').filter(f=>f.endsWith('.json'))
    for (const name of names) {
      const entry = json(reports+'/browser/'+name)
      assert.equal(entry.exit,0,name)
      if (entry.build === 'debug') assert.equal(entry.name,'developer')
      else assert.equal(entry.packageSha256,entry.name==='first'?results.first:results.github,'Stale report '+name)
    }
    assert.equal(json(reports+'/site.json').passed,true)
    assert.equal(json(reports+'/store-binding.json').passed,true)
    assert.equal(json(reports+'/npm-audit.json').metadata.vulnerabilities.total,0)
    const expected = ['layout','overlap','visibility','wide-layout','picker-reopen','picker-consent','picker-consent-cold',
      'picker-close','picker-idle-page-error','attachment','runtime','auth','auth-reuse','chrome-profile','download','developer',
      'privacy','privacy-zh','picker-idle','picker-idle-reading','first','runtime-upgrade','picker-idle-repeat','picker-idle-worker-only']
    for (const file of expected) assert.ok(names.includes(file+'.json'),'Missing '+file)
    results.previousBrowserReportsChecked = names.length
  }
  results.passed = true
  console.log('Preflight passed. Live OAuth, policy and recipient review remain separate.')
} finally {
  results.finished = new Date().toISOString()
  save('preflight.json',results)
}
