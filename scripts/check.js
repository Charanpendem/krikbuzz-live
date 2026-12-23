import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { measure } from './load.js'
import { createApp } from '../server/app.js'

const dir = await mkdtemp(join(tmpdir(), 'krikbuzz-load-'))
const apps = [],
  origins = []
try {
  for (let n = 0; n < (process.env.REDIS_URL ? 2 : 1); n++) {
    const app = await createApp({ dir })
    apps.push(app)
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    origins.push('http://127.0.0.1:' + app.server.address().port)
  }
  console.log('Local hubs:', apps.length)
  await measure(origins, 60, 10)
  if (apps.length === 2) {
    const statuses = apps.map((a) => a.live.status())
    console.log(statuses)
    assert.ok(
      statuses.every((s) => s.connected) && statuses.some((s) => s.relayed > 0),
      'Redis did not relay events'
    )
  }
} finally {
  await Promise.all(apps.map((a) => a.close()))
  await rm(dir, { recursive: true, force: true })
}
