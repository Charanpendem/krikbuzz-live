// Public API only. No login, chat text, tokens or secrets are printed.
import { setTimeout as wait } from 'node:timers/promises'
const origin = new URL(process.argv[2] || 'https://krikbuzz-live.charanpendem.workers.dev').origin

async function api(path, body) {
  const response = await fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('HTTP ' + response.status + ' from ' + path)
  return response.json()
}

// Deployment can finish before an already-running match picks up new code.
async function ready() {
  const end = Date.now() + 330000
  let announced = false
  while (true) {
    const status = await api('status')
    if (status.ai?.askTimeoutMs === 8000 && status.ai?.askFirstAttemptMs === 4000) {
      if (!status.ai.configured) throw Error('Workers AI binding is missing.')
      return status
    }
    if (Date.now() >= end)
      throw Error('Previous code still active. Check Wrangler deployment status.')
    if (!announced) {
      console.log(
        'Waiting for the active match to switch versions. This can take about five minutes...'
      )
      announced = true
    }
    await wait(10000)
  }
}

try {
  const { seq: start } = await ready()
  console.log('Updated match is ready. Watching commentary for 12 seconds...')
  await wait(12000)
  const { balls } = await api('matches/demo/balls?since=' + start)
  const atSeq = balls.at(-1)?.seq ?? start
  if (!balls.length) throw Error('No deliveries arrived in the sample.')
  const started = Date.now()
  const result = await api('matches/demo/ask', { question: 'What is the score?', atSeq })
  const answerMs = Date.now() - started
  // Commentary arrives after the ball. Re-read the same window once the
  // last ball has had its full four seconds, even on a fast Ask response.
  await wait(Math.max(0, 4300 - answerMs))
  const settled = (await api('matches/demo/balls?since=' + start)).balls.filter(
    (b) => b.seq <= atSeq
  )
  if (settled.length !== balls.length || settled.some((b, i) => b.seq !== start + i + 1))
    throw Error('Incomplete history for the sampled deliveries.')
  const { ai, seq } = await api('status')
  const modelLines = settled.filter((b) => b.source === 'model').length
  const score = balls.at(-1)?.score
  const grounded =
    !!score &&
    result.seq === atSeq &&
    result.answer?.includes(score.runs + '/' + score.wickets + ' after ' + score.overs + ' overs')
  console.log(
    JSON.stringify(
      {
        start,
        seq,
        observedBalls: balls.length,
        modelLines,
        answerMs,
        answerSeq: result.seq,
        answerSource: result.source ?? 'unknown',
        scoreMatchesStoredBall: !!grounded,
        lastSuccess: ai.lastSuccess ? new Date(ai.lastSuccess).toISOString() : null,
        lastModel: ai.lastModel ?? null,
        coolingDown: ai.coolingDown,
        errors:
          ai.models?.filter((m) => m.lastError).map((m) => ({ model: m.id, ...m.lastError })) ?? [],
      },
      null,
      2
    )
  )
  if (!grounded || !modelLines || result.source !== 'model') {
    console.log('One or more live AI checks are unconfirmed. Review the fields above.')
    process.exitCode = 1
  } else console.log('Model-selected commentary and grounded score answer verified in this sample.')
} catch (error) {
  console.error('Live check could not finish.', error.message)
  process.exitCode = 1
}
