import { nextPrediction, buckets, batting } from './cricket.js'
import {
  $,
  icon,
  esc,
  drawBoard,
  drawCard,
  drawChat,
  drawFeed,
  drawRanks,
  drawRecap,
  timeline,
} from './view.js'
import { dialogs } from './dialogs.js'

let balls = [],
  messages = [],
  ranks = [],
  picks = [],
  rewound = null,
  pushKey = null
let page = 'feed',
  filter = 'All',
  limit = 12,
  selection = null,
  windowId = '',
  pending = false
let token = localStorage.getItem('token'),
  user = null,
  connected = false,
  toastTimer
const match = '/api/matches/demo/'
function toast(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4200)
}
async function api(path, data, method = data ? 'POST' : 'GET') {
  let res
  try {
    res = await fetch(path.startsWith('/') ? path : match + path, {
      method,
      signal: AbortSignal.timeout(10000),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        'Content-Type': 'application/json',
      },
      body: data ? JSON.stringify(data) : undefined,
    })
  } catch {
    throw Error('Cannot reach the match. Check your connection.')
  }
  const result = await res.json()
  if (res.status === 401 && token) session(null)
  if (!res.ok) throw Error(result.error || 'Please try again.')
  return result
}
function session(data) {
  user = data?.user
  token = data?.token
  picks = []
  if (token) localStorage.setItem('token', token)
  else localStorage.removeItem('token')
  $('auth').textContent = user ? user.name.split(' ')[0] : 'Sign in'
  $('auth').title = user ? 'Account' : 'Sign in or create account'
  if (user) refreshPicks()
  drawPrediction()
  drawRanks(ranks, user, picks)
}
const { account, ask, alerts } = dialogs({ api, toast, session })
$('auth').onclick = () => account(user)
$('ask').onclick = () => ask(rewound?.balls[rewound.index])
$('atBall').onclick = () => $('ask').click()
$('alerts').onclick = () => alerts(pushKey)

const tabs = [
  ['feed', 'radio', 'Live match', 'Live'],
  ['scorecard', 'table', 'Scorecard', 'Scorecard'],
  ['predict', 'target', '', 'Predict'],
  ['chat', 'messages-square', '', 'Chat'],
  ['leaderboard', 'trophy', 'Leaderboard', 'Ranks'],
]
for (const key of ['desktop', 'mobile']) {
  $(key).innerHTML = tabs
    .map(([id, svg, label, small]) =>
      key === 'desktop' && !label
        ? ''
        : `<button data-page="${id}" class="${id === 'feed' ? 'active' : ''}">${icon(svg)}${key === 'desktop' ? label : small}</button>`
    )
    .join('')
  $(key).onclick = (e) => {
    const tab = e.target.closest('[data-page]')?.dataset.page
    if (!tab) return
    const side = ['predict', 'chat'].includes(tab)
    if (!side) page = tab
    if (side && rewound) jump()
    for (const id of ['feed', 'scorecard', 'leaderboard']) $(id).hidden = id !== page
    document
      .querySelectorAll('nav button')
      .forEach((b) => b.classList.toggle('active', b.dataset.page === tab))
    render()
    if (tab === 'feed') window.scrollTo({ top: 0, behavior: 'smooth' })
    else $(tab).scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (tab === 'chat') $('message').focus({ preventScroll: true })
  }
}
function render() {
  const visible = rewound ? rewound.balls.slice(0, rewound.index + 1) : balls
  if (visible.length) {
    drawBoard(visible, !!rewound)
    if (page === 'scorecard') drawCard(visible)
    if (page === 'feed') drawFeed(visible, filter, limit)
    if (rewound) timeline(rewound.balls, rewound.index)
  }
  if (page === 'leaderboard') drawRanks(ranks, user, picks)
  drawPrediction()
}
function status() {
  const el = $('connection')
  el.textContent = rewound
    ? 'Replay'
    : connected
      ? 'Live'
      : navigator.onLine
        ? 'Connecting'
        : 'Offline'
  el.classList.toggle('live', connected && !rewound)
  $('notice').hidden = connected
  $('notice').textContent = connected
    ? ''
    : balls.length
      ? 'Last saved score · ' +
        new Date(balls.at(-1).createdAt).toLocaleTimeString() +
        '. Reconnecting…'
      : 'Connecting to the match. Retrying automatically…'
  drawPrediction()
}
function rewind(index) {
  if (!balls.length) return
  if (!rewound) rewound = { balls: [...balls], index }
  rewound.index = Math.min(Math.max(0, index), rewound.balls.length - 1)
  $('timeline').hidden = false
  $('rewind').hidden = true
  status()
  render()
}
function jump() {
  rewound = null
  $('timeline').hidden = true
  $('jump').textContent = 'Back to live'
  $('rewind').hidden = false
  status()
  render()
}
$('rewind').onclick = () => rewind(balls.length - 1)
$('range').oninput = (e) => rewind(+e.target.value)
$('prev').onclick = () => rewind(rewound.index - 1)
$('next').onclick = () => rewind(rewound.index + 1)
$('jump').onclick = jump
$('feedList').onclick = (e) => {
  const seq = +e.target.closest('[data-seq]')?.dataset.seq
  if (seq) {
    rewind((rewound?.balls || balls).findIndex((b) => b.seq === seq))
    $('main').scrollIntoView({ behavior: 'smooth' })
    $('range').focus({ preventScroll: true })
  }
}

document.querySelector('.filters').onclick = (e) => {
  if (e.target.tagName !== 'BUTTON') return
  filter = e.target.textContent
  limit = 12
  document
    .querySelectorAll('.filters button')
    .forEach((b) => b.setAttribute('aria-pressed', b === e.target))
  render()
}
$('more').onclick = () => {
  limit += 12
  render()
}

async function refreshPicks() {
  if (!user) return
  const id = user.id
  try {
    const result = await api('predictions')
    if (user?.id !== id) return
    picks = result.predictions
    drawPrediction()
    if (page === 'leaderboard') drawRanks(ranks, user, picks)
  } catch (e) {
    toast(e.message)
  }
}
$('buckets').innerHTML = buckets
  .map((b) => `<button data-value="${b}" aria-pressed="false">${b.replace('-', '–')}</button>`)
  .join('')
function drawPrediction() {
  const next = nextPrediction(balls.at(-1))
  const key = JSON.stringify(next)
  if (key !== windowId) {
    selection = null
    windowId = key
  }
  const existing = picks.find(
    (p) => p.round === next.round && p.innings === next.innings && p.over === next.over
  )
  $('prompt').textContent = `${batting(next.innings).id} · How many runs in over ${next.over}?`
  for (const button of $('buckets').children) {
    button.disabled = !connected || !!existing || pending
    button.setAttribute('aria-pressed', button.dataset.value === (existing?.bucket || selection))
  }
  const lock = $('lock')
  lock.disabled = !connected || !!existing || pending || (!selection && !!user)
  lock.innerHTML = existing
    ? icon('check') + 'Prediction locked'
    : pending
      ? 'Saving…'
      : icon('lock') + 'Lock prediction'
  const result = picks.find((p) => p.points !== null)
  $('pickStatus').innerHTML = result
    ? `Over ${result.over} · ${result.actual} runs <b>+${result.points} pts</b>`
    : '10 pts for exact <span>·</span> 3 pts for adjacent'
}
$('buckets').onclick = (e) => {
  const option = e.target.dataset.value
  if (option) {
    selection = option
    drawPrediction()
  }
}
$('lock').onclick = async () => {
  if (!user) return account(user, true)
  if (!selection) return toast('Pick a runs bucket first.')
  pending = true
  drawPrediction()
  try {
    const pick = await api('predictions', { ...JSON.parse(windowId), bucket: selection })
    picks.unshift(pick)
    toast('Locked for over ' + pick.over + ' · ' + pick.bucket + ' runs')
  } catch (e) {
    toast(e.message)
    await refreshPicks()
  } finally {
    pending = false
    drawPrediction()
  }
}

function chatMessage(msg) {
  if (messages.some((m) => m.id === msg.id)) return
  messages = [...messages, msg].sort((a, b) => a.id - b.id).slice(-60)
  drawChat(messages)
}
$('chatForm').onsubmit = async (e) => {
  e.preventDefault()
  if (!user) return account(user, true)
  const field = $('message'),
    text = field.value.trim()
  if (!text || field.disabled) return
  field.disabled = true
  $('chatInfo').textContent = ''
  try {
    chatMessage(await api('chat', { text }))
    field.value = ''
  } catch (e) {
    $('chatInfo').textContent = e.message
  } finally {
    field.disabled = false
    field.focus({ preventScroll: true })
  }
}

let recovery = null
let ws,
  retry = 600,
  reconnectTimer,
  lastActivity = Date.now(),
  frame
function save() {
  try {
    localStorage.setItem('score', JSON.stringify(balls))
  } catch {}
}
function onEvent(m) {
  if (m.type === 'ball') {
    const last = balls.at(-1)
    if (last && m.seq <= last.seq) return
    if (last && m.seq !== last.seq + 1) {
      ws.close()
      return
    }
    if (last?.round !== m.round) balls = []
    balls.push(m)
    if (recovery && m.seq <= recovery.to) {
      recovery.runs += m.runs
      recovery.wickets += Number(m.wicket)
      if (m.seq === recovery.to) {
        toast(
          'Caught up · ' +
            recovery.count +
            ' deliveries · ' +
            recovery.runs +
            ' runs · ' +
            recovery.wickets +
            ' wickets'
        )
        recovery = null
      }
    }
    if ((m.overEnd || m.inningsEnd) && Date.now() - m.createdAt < 6000) refreshPicks()
    if (
      m.wicket &&
      localStorage.getItem('foreground') &&
      Notification.permission === 'granted' &&
      Date.now() - m.createdAt < 5000
    ) {
      navigator.serviceWorker?.ready
        .then((r) =>
          r.showNotification('Wicket! ' + m.team + ' ' + m.score.runs + '/' + m.score.wickets, {
            body: m.bowler + ' bowls ' + m.batter,
            icon: '/icon-192.png',
          })
        )
        .catch(() => {})
    }
  } else if (m.type === 'commentary') {
    const b = balls.find((d) => d.seq === m.seq)
    if (!b) return
    b.source = m.source
    b.commentary = m.commentary
  } else if (m.type === 'chat') return chatMessage(m)
  else if (m.type === 'leaderboard') {
    ranks = m.leaderboard
    drawRanks(ranks, user, picks)
    return
  } else if (m.type === 'summary') return drawRecap(m.summaries)
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = null
      save()
      if (!rewound) render()
      else {
        $('jump').textContent = 'Back to live · +' + (balls.at(-1).seq - rewound.balls.at(-1).seq)
        drawPrediction()
      }
    })
}
function schedule() {
  connected = false
  status()
  clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(connect, retry + Math.random() * 250)
  retry = Math.min(8000, retry * 1.6)
}
async function connect() {
  clearTimeout(reconnectTimer)
  if (ws && ws.readyState <= 1) return
  try {
    const s = await api('state')
    if (ws && ws.readyState <= 1) return
    // A fresh page starts at a consistent snapshot. Reconnects resume from
    // the last rendered game's cursor, even if newer balls exist on the server.
    if (!ws || !balls.length || s.balls.at(-1)?.seq < balls.at(-1).seq) balls = s.balls
    else {
      const latest = new Map(s.balls.map((b) => [b.seq, b]))
      balls = balls.map((b) => latest.get(b.seq) || b)
    }
    messages = s.chat
    ranks = s.leaderboard
    pushKey = s.pushKey
    $('engine').textContent = s.ai.configured ? 'AI with local fallback' : 'Local commentary'
    drawChat(messages)
    drawRecap(s.summaries)
    render()
    save()
    const to = s.balls.at(-1)?.seq ?? 0
    const count = to - (balls.at(-1)?.seq ?? 0)
    recovery = count > 0 ? { to, count, runs: 0, wickets: 0 } : null
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(
      `${protocol}//${location.host}/ws?matchId=demo&since=${balls.at(-1)?.seq || 0}`
    )
    ws = socket
    socket.onopen = () => {
      connected = true
      retry = 600
      lastActivity = Date.now()
      status()
      refreshPicks()
      api('leaderboard')
        .then((data) => {
          ranks = data.leaderboard
          drawRanks(ranks, user, picks)
        })
        .catch(() => {})
      api('chat')
        .then((s) => s.chat.forEach(chatMessage))
        .catch(() => {})
    }
    socket.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.type === 'ball') lastActivity = Date.now()
      onEvent(m)
    }
    socket.onclose = () => {
      if (ws === socket) schedule()
    }
    socket.onerror = () => socket.close()
  } catch {
    schedule()
  }
}
window.addEventListener('online', connect)
window.addEventListener('offline', () => {
  ws?.close()
  schedule()
})
setInterval(() => {
  if (connected && Date.now() - lastActivity > 8500) ws.close()
}, 3000)
try {
  balls = JSON.parse(localStorage.getItem('score')) || []
  render()
} catch {
  balls = []
}
if (token)
  api('/api/auth/me')
    .then((data) => session({ ...data, token }))
    .catch(() => {})
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
if (localStorage.getItem('foreground') || localStorage.getItem('push'))
  $('alerts').innerHTML = icon('bell-ring')
connect()
