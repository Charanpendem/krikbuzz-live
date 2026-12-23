// Keep a private copy outside the Git checkout. Only Wrangler sees the secrets file.
// Public clients are never given the admin username, password or VAPID private key.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const dryRun = process.argv.includes('--dry-run')
const dir = join(homedir(), '.krikbuzz-live')
const file = join(dir, 'cloudflare-admin.json')
const args = ['deploy']
if (dryRun) args.push('--dry-run')
else {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!existsSync(file)) {
    const identity = {
      ADMIN_EMAIL: 'admin-' + randomBytes(8).toString('hex') + '@example.invalid',
      ADMIN_PASSWORD: randomBytes(32).toString('base64url'),
    }
    writeFileSync(file, JSON.stringify(identity, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const keys = Object.keys(data).sort().join(',')
  if (
    keys !== 'ADMIN_EMAIL,ADMIN_PASSWORD' ||
    !data.ADMIN_EMAIL?.includes('@') ||
    typeof data.ADMIN_PASSWORD !== 'string' ||
    data.ADMIN_PASSWORD.length < 16 ||
    data.ADMIN_PASSWORD.length > 128
  )
    throw Error('Check your private admin file before deploying.')
  console.log('Keep the admin file private. Its location is', file)
  args.push('--secrets-file', file)
}
const cli = fileURLToPath(new URL('./node_modules/wrangler/bin/wrangler.js', import.meta.url))
const result = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
