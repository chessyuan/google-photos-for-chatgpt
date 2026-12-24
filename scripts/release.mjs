import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { resolve, posix } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import sharp from 'sharp'
import { loadEnv } from 'vite'
import { expectedOAuthClient, expectedWebOAuthClient } from './github-config.mjs'

const channel = process.argv[2]
assert.ok(['github', 'first', 'store'].includes(channel), 'Select github, first or store')
const meta = JSON.parse(await readFile('package.json', 'utf8'))
const beta = channel === 'first'
const github = channel === 'github'
const version = meta.version + (channel === 'store' ? '.1' : '')
const env = { ...process.env, YUANPICK_CHANNEL: channel }
if (github) {
  // Keep a clean checkout reproducible. A supplied override is validated by verify-dist.
  const custom = loadEnv('production', process.cwd(), 'GPFC_')
  env.GPFC_GOOGLE_CLIENT_ID = custom.GPFC_GOOGLE_CLIENT_ID || expectedOAuthClient
  env.GPFC_GOOGLE_WEB_CLIENT_ID = custom.GPFC_GOOGLE_WEB_CLIENT_ID || expectedWebOAuthClient
}
const githubProject = '43154637059-'
if (channel === 'store') {
  const { YUANPICK_CHROME_ID: native, YUANPICK_WEB_ID: web, YUANPICK_ITEM_ID: id } = env
  assert.match(id || '', /^[a-p]{32}$/, 'Missing or malformed YUANPICK_ITEM_ID')
  assert.notEqual(id, 'igacbcmbkglkglkindhcpmagafnboolj', 'Do not reuse the unpacked ID')
  for (const client of [native, web]) {
    assert.match(client || '', /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/, 'Set both production OAuth client IDs')
    assert.ok(!client.startsWith(githubProject), 'Use an independent production OAuth project')
  }
  assert.notEqual(native, web)
  assert.equal(native.split('-')[0], web.split('-')[0])
  console.log('Check Chrome item and Web redirect against Cloud Console:', id, 'https://' + id + '.chromiumapp.org/')
}

function run(file, ...args) {
  const child = spawnSync(process.execPath, [file, ...args], { env, stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) throw Error(file + ' failed')
}
run('scripts/website.mjs')
const dryRun = process.argv.includes('--check-only')
if (dryRun) assert.equal(channel,'store')
const testOutput = dryRun ? ['--outDir','.cache/channel-test'] : []
run('node_modules/vite/bin/vite.js', 'build', ...testOutput)
run('node_modules/vite/bin/vite.js', 'build', '--config', 'vite.content.config.ts', ...testOutput)
if (github) run('scripts/verify-dist.mjs')
const dir = dryRun ? '.cache/channel-test' : github ? 'dist' : '.cache/' + channel
const names = (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter(entry => !entry.isDirectory()).map(entry => {
    assert.ok(entry.isFile(), 'Reject symlinks or special files')
    return resolve(entry.parentPath,entry.name).slice(resolve(dir).length+1).replaceAll('\\','/')
  }).sort()
const assets = new Map()
const zip = new JSZip()
const sha = data => createHash('sha256').update(data).digest('hex')
for (const file of names) {
  assert.match(file, /^(?:manifest\.json|(?:background|content|options|popup)\.js|(?:picker-finished|options|popup)\.html|privacy\/(?:index\.html|site\.css)|icons\/(?:16|32|48|128|512)\.png|assets\/ui-[\w-]+\.css|chunks\/[\w-]+\.js|_locales\/(?:en|zh_CN)\/messages\.json)$/, 'Unexpected file ' + file)
  const bytes = await readFile(resolve(dir,file))
  if (file.endsWith('.png')) {
    const { width, height, format } = await sharp(bytes).metadata()
    assert.equal(format, 'png')
    assert.equal(width, Number(posix.basename(file,'.png')))
    assert.equal(height, width)
  } else {
    const text = bytes.toString('utf8')
    assert.doesNotMatch(text, /READ_REVIEW|DECIDE_REVIEW|review\.html|noticeAccept|Agree and continue|同意并继续|连接前请阅读|REVIEW_TRANSFER|protectedDestination|reviewCheck|reviewAction|id="transfer"|id="protected"/)
    assert.doesNotMatch(text, /RUN_PHASE2|gpfc-phase2|Phase [12]|test\.html|Developer tests|console\.(?:log|debug|info|error|warn)\(|sourceMappingURL|BEGIN [\w ]*PRIVATE KEY|client_secret|GOCSPX-|ya29\.[\w-]{10,}|AIza[\w-]{32,}/i)
    if (file.endsWith('.js')) {
      assert.doesNotMatch(text, /\beval\s*\(|new Function\s*\(|importScripts\s*\(|import\s*\(\s*['"`]https?:|https:\/\/apis\.google\.com\/js/)
      if (!github) assert.ok(!text.includes(githubProject), 'Do not reuse the GitHub clients')
    }
    if (file.endsWith('.html')) {
      assert.doesNotMatch(text, /<script(?![^>]*\bsrc=)|\son\w+=|<iframe|javascript:|<script[^>]+https?:/i)
      for (const [,asset] of text.matchAll(/(?:src|href)="([^"#]+)"/g)) {
        if (asset.startsWith('https://')) continue
        const target = posix.normalize(posix.join(posix.dirname(file),asset.split('#')[0]))
        assert.ok(names.includes(target), file + ' references missing asset ' + target)
      }
    }
  }
  assets.set(file,bytes)
  zip.file(file,bytes,{ date:new Date('2026-01-01T00:00:00Z'),createFolders:false })
}
for (const file of ['manifest.json','background.js','content.js','options.html','popup.html','picker-finished.html','privacy/index.html','privacy/site.css','icons/512.png']) assert.ok(assets.has(file),file)
const manifest = JSON.parse(assets.get('manifest.json'))
assert.equal(manifest.manifest_version,3)
assert.equal(manifest.version, version)
assert.equal(manifest.name,'__MSG_extensionName__')
assert.equal(manifest.description,'__MSG_extensionDescription__')
assert.equal(manifest.default_locale,'en')
assert.equal(manifest.background.service_worker,'background.js')
assert.deepEqual(manifest.content_scripts,[{matches:['https://chatgpt.com/*'],js:['content.js'],run_at:'document_end'}])
assert.deepEqual(manifest.permissions,['identity','identity.email','storage','scripting','alarms'])
assert.deepEqual(manifest.host_permissions,['chatgpt.com','photos.google.com','photospicker.googleapis.com','oauth2.googleapis.com','lh3.googleusercontent.com','*.googlevideo.com'].map(host => 'https://'+host+'/*'))
for (const field of ['externally_connectable','web_accessible_resources','update_url','optional_permissions','optional_host_permissions']) assert.ok(!(field in manifest))
assert.equal(manifest.content_security_policy.extension_pages,"default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; connect-src https://photospicker.googleapis.com https://oauth2.googleapis.com https://openidconnect.googleapis.com https://lh3.googleusercontent.com https://*.googlevideo.com")
assert.equal(Boolean(manifest.key),github)
for (const size of [16,32,48,128]) {
  assert.equal(manifest.icons[size], 'icons/'+size+'.png')
  assert.equal(manifest.action.default_icon[size], manifest.icons[size])
  assert.ok(assets.has(manifest.icons[size]))
}
for (const lang of ['en','zh_CN']) {
  const msgs = JSON.parse(assets.get('_locales/'+lang+'/messages.json'))
  assert.equal(msgs.extensionName.message,'YuanPick')
  assert.ok(msgs.extensionDescription.message.length <= 132)
  for (const key of ['privacyPolicy','privacySummary','privacyHelp','connectGooglePhotos','selectFromGooglePhotos','disconnect','beforeConnect','requestExpired']) assert.ok(msgs[key].message)
}
const bg = assets.get('background.js').toString()
if (beta) {
  assert.ok(!manifest.oauth2 && !/\d+-[a-z\d]+\.apps\.googleusercontent\.com/.test(bg))
} else {
  assert.deepEqual(manifest.oauth2.scopes,['https://www.googleapis.com/auth/photospicker.mediaitems.readonly'])
  if (!github) {
    assert.equal(manifest.oauth2.client_id,env.YUANPICK_CHROME_ID)
    assert.ok(bg.includes(env.YUANPICK_ITEM_ID) && bg.includes(env.YUANPICK_WEB_ID))
    assert.equal(manifest.version_name, meta.version)
  }
}
const bytes = await zip.generateAsync({ type:'nodebuffer', compression:'DEFLATE',compressionOptions:{level:9} })
const reopened = await JSZip.loadAsync(bytes, { checkCRC32:true })
assert.deepEqual(Object.keys(reopened.files).sort(),names)
for (const file of names) assert.ok((await reopened.file(file).async('nodebuffer')).equals(assets.get(file)),file)
if (dryRun) {
  console.log('Store ZIP verified in memory. No distributable archive or live binding proof.')
  process.exit(0)
}
const output = github ? 'release/github-release' : 'release/chrome-web-store'
const filename = 'YuanPick-'+version+'-'+(beta ? 'FIRST-UPLOAD-ID-ONLY' : channel)+'.zip'
await mkdir(output,{ recursive:true })
await mkdir('release/test-reports',{ recursive:true })
await writeFile(output+'/'+filename,bytes)
assert.equal(sha(await readFile(output+'/'+filename)),sha(bytes))
await writeFile(output+'/'+filename+'.sha256',sha(bytes)+'  '+filename+'\n')
const report = { channel, filename, version, bytes:bytes.length, sha256:sha(bytes), rootManifest:true, crc32:true,
  oauthConfigured:!beta, consoleBindingChecked:false, files:Object.fromEntries(names.map(name=>[name,sha(assets.get(name))])) }
await writeFile('release/test-reports/'+channel+'-package.json',JSON.stringify(report,null,2)+'\n')
console.log(filename,names.length+' files',sha(bytes))
if (beta) console.log('ID reservation draft only. No OAuth clients. Do not submit for review.')
