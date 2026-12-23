import { spawnSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

const full = ['layout', 'overlap', 'visibility', 'wide-layout', 'picker-reopen', 'picker-consent', 'picker-consent:cold', 'picker-close', 'picker-idle:page-error', 'attachment', 'runtime', 'auth', 'auth-reuse', 'chrome-profile', 'download', 'developer', 'privacy', 'privacy:zh', 'picker-idle', 'picker-idle:reading']
const requested = process.argv.slice(2)
const directory = 'release/test-reports/browser'
mkdirSync(directory, { recursive: true })
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
function checkBundle(script) {
  if (script === 'developer') return { build:'debug', contentSha256:digest('.cache/dev/content.js') }
  const first = script === 'first'
  const channel = first ? 'first' : 'github'
  const pkg = JSON.parse(readFileSync('release/test-reports/'+channel+'-package.json','utf8'))
  const zip = 'release/'+(first ? 'chrome-web-store/' : 'github-release/')+pkg.filename
  if (digest(zip)!==pkg.sha256) throw Error('ZIP changed. Package again before QA.')
  if (!first) {
    const paths = new Set(['dist', process.env.GPFC_EXTENSION_PATH || 'dist'])
    for (const root of paths) {
      for (const [file, sha] of Object.entries(pkg.files)) {
        if (digest(resolve(root,file))!==sha) throw Error(file+' is stale. Rebuild and extract the current archive.')
      }
    }
  }
  return { build:channel, packageSha256:pkg.sha256 }
}
let failed = false
for (const name of requested.length ? requested : full) {
  if (!full.includes(name) && !['picker-idle:repeat', 'picker-idle:worker-only', 'runtime:upgrade', 'first'].includes(name)) throw Error('Unknown test')
  const [script, flag] = name.split(':')
  const file = 'scripts/browser-' + (script === 'developer' ? '' : script + '-') + 'smoke.mjs'
  if (!readFileSync(file, 'utf8').includes('--disable-features=AutofillAiWalletPrivatePasses')) throw Error('Missing Windows safety flag')
  const artifact = checkBundle(script)
  console.log('Running', name)
  const start = Date.now()
  const run = spawnSync(process.execPath, [file, ...(flag ? ['--' + flag] : [])], {
    encoding: 'utf8', timeout: script === 'picker-idle' ? 480000 : 150000,
    env: { ...process.env, ...(flag === 'upgrade' ? { GPFC_PREVIOUS_EXTENSION_PATH: resolve('.cache/previous/dist') } : {}) },
  })
  const output = (run.stdout + '\n' + run.stderr + (run.error?.message || '')).replaceAll(JSON.stringify(process.cwd()).slice(1,-1), '.').replaceAll(process.cwd(), '.').replaceAll(process.cwd().replaceAll('\\','/'),'.')
  const report = { name, ...artifact, started: new Date(start).toISOString(), durationMs: Date.now() - start, exit: run.status, output }
  writeFileSync(directory + '/' + name.replace(':','-') + '.json', JSON.stringify(report, null, 2)+'\n')
  console.log(name, run.status, report.durationMs, 'ms')
  if (run.status !== 0) {
    failed = true
    console.log(output.slice(-900))
    if (/launchPersistentContext:|password manager|login failure|browser closed unexpectedly/i.test(output)) break
  }
}
if (failed) process.exitCode = 1
