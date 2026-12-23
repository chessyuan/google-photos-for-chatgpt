import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

if (!process.env.npm_execpath) throw Error('Use npm run audit:deps')
const result = spawnSync(process.execPath, [process.env.npm_execpath, 'audit', '--json', '--fetch-retries=1'],
  { encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024 })
if (result.error) throw result.error
const data = JSON.parse(result.stdout)
if (!data.metadata?.vulnerabilities) throw Error('No audit result. Check the registry connection.')
const report = { runUtc:new Date().toISOString(), exit:result.status, metadata:data.metadata }
mkdirSync('release/test-reports',{recursive:true})
writeFileSync('release/test-reports/npm-audit.json',JSON.stringify(report,null,2)+'\n')
console.log(report.metadata.vulnerabilities)
if (result.status !== 0) {
  console.error('Review',Object.keys(data.vulnerabilities || {}))
  process.exitCode = 1
}
