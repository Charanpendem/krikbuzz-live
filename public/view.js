import { card, overs, bowlerFor, batting, bowling, OVERS } from './cricket.js'
export const $ = (id) => document.getElementById(id)
export const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
export const icon = (name) =>
  `<svg class="i" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`
const bat = `<svg class="i bat" viewBox="0 0 24 24"><path d="M3 16 14 5l5 5L8 21 3 16zm13-9 5-5"/><circle cx="18" cy="18" r="3"/></svg>`
const ballIcon = `<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="M4 7q10 1 13 13M7 4q10 2 13 13"/></svg>`
const flag = (t) => `<img class="flag" alt="${t.name}" src="/${t.id.toLowerCase()}.svg">${t.id}`
const value = (b) => (b.wicket ? 'W' : !b.legal ? 'Wd' : b.runs)
const short = (name) => name.split(' ').at(-1)
const tag = (b) =>
  !b.legal
    ? 'Wide'
    : b.wicket
      ? 'Wicket'
      : b.runs === 6
        ? 'Six!'
        : b.runs === 4
          ? 'Four!'
          : b.runs === 0
            ? 'No run'
            : b.runs === 1
              ? '1 run'
              : b.runs + ' runs'
const stamp = (b) => `${b.over - 1}.${b.ball}`
const klass = (b) => 'o' + value(b)
const chip = (b) => `<span class="chip ${klass(b)}" title="${tag(b)}">${value(b)}</span>`
export function drawBoard(balls, paused) {
  const b = balls.at(-1)
  if (!b) return
  const { innings, score: s, target } = b
  const c = card(innings, balls)
  const players = [c.batters[c.strike], c.batters[c.partner]].filter(Boolean)
  const bowler = b.inningsEnd ? b.bowler : bowlerFor(innings, Math.floor(s.legalBalls / 6) + 1)
  const stats = c.bowlers[bowler] || { runs: 0, wickets: 0, balls: 0 }
  const part = balls.filter((d) => d.innings === innings && d.over === b.over)
  const left = OVERS * 6 - s.legalBalls
  const other = target ? card(1, balls).score : null
  let detail = `Projected <b>${Math.round(s.runRate * OVERS)}</b>`
  if (target) detail = `Need <b>${Math.max(0, target - s.runs)}</b> off <b>${left}</b>`
  if (b.inningsEnd)
    detail =
      innings === 1
        ? 'Innings complete'
        : s.runs >= target
          ? 'Australia win'
          : s.runs === target - 1
            ? 'Match tied'
            : 'India win'
  $('score').innerHTML = `<div class="total"><span class="team">${flag(batting(innings))}</span>
    <strong>${s.runs}/${s.wickets}</strong><span class="overs">(${s.overs} ov)</span></div>
    <div class="other"><span class="team">${flag(bowling(innings))}</span>${other ? `${other.runs}/${other.wickets} <small>(${other.overs} ov)</small>` : '<small>Yet to bat</small>'}</div>
    <div class="detail">CRR <b>${s.runRate.toFixed(2)}</b><i></i>${detail}${target && !b.matchEnd ? `<span class="rrr"><i></i>RRR <b>${(((target - s.runs) * 6) / left).toFixed(2)}</b></span>` : ''}</div>`
  $('figures').innerHTML = `<div><div class="eyebrow">${bat}Batting</div><div class="bats">
    ${players.map((p, i) => `<span>${p.name} <b>${p.runs}${i === 0 && !b.inningsEnd ? '<em>*</em>' : ''}</b> <small>(${p.balls})</small></span>`).join('')}</div></div>
    <div><div class="eyebrow">${ballIcon}Bowling</div><div><span class="bowler">${bowler}</span> <b>${stats.wickets}–${stats.runs}</b> <small>(${overs(stats.balls)})</small></div></div>
    <div class="thisOver"><div class="eyebrow">This over</div><div class="chips">${part.slice(-9).map(chip).join('')}${Array.from({ length: 6 - part.filter((d) => d.legal).length }, () => '<span class="chip future"></span>').join('')}</div></div>`
  $('rewind').disabled = false
  $('arc').innerHTML = paused ? trajectory(b) : ''
}
function trajectory(b) {
  if (b.wicket || !b.legal) return ''
  // Position the bat and the eight shot directions in the 3:1 stadium artwork.
  const [batX, batY] = [676, 238]
  const [endX, endY] = [
    [790, 267],
    [888, 257],
    [923, 238],
    [806, 202],
    [639, 198],
    [510, 201],
    [455, 236],
    [483, 265],
  ][b.zone]
  const distance = { 0: 0.22, 1: 0.45, 2: 0.69, 3: 0.82, 4: 1, 6: 1.16 }[b.runs]
  const x = batX + (endX - batX) * distance
  const y = batY + (endY - batY) * distance
  const apex = b.runs === 6 ? 25 : 162
  return `<svg viewBox="0 0 1000 333" preserveAspectRatio="none"><path d="M${batX} ${batY} Q${(x + batX) / 2} ${apex} ${x} ${y}" fill="none" stroke="#efff9c" stroke-width="3" stroke-dasharray="6 3"/><circle cx="${x}" cy="${y}" r="6" fill="white"/></svg>`
}
export function timeline(balls, index) {
  const b = balls[index]
  $('range').max = balls.length - 1
  $('range').value = index
  $('range').setAttribute('aria-valuetext', `${b.team}, ${stamp(b)}, ${tag(b)}`)
  $('prev').disabled = index === 0
  $('next').disabled = index === balls.length - 1
  $('moment').innerHTML =
    `${chip(b)}<div><b>${b.team} · ${stamp(b)} &nbsp; ${short(b.bowler)} to ${short(b.batter)}</b><br>${b.commentary}</div>`
  const canvas = $('histogram'),
    ctx = canvas.getContext('2d')
  canvas.width = canvas.clientWidth * 2
  const width = (canvas.width - 24) / Math.max(balls.length - 1, 1)
  balls.forEach((ball, i) => {
    ctx.globalAlpha = i > index ? 0.4 : 1
    ctx.fillStyle = ball.wicket
      ? '#ff7895'
      : ball.runs === 6
        ? '#c39aff'
        : ball.runs === 4
          ? '#5cd9e6'
          : '#928cab'
    const height = ball.wicket ? 60 : 10 + ball.runs * 8
    const w = Math.min(22, Math.max(2, width - 2))
    ctx.fillRect(12 + i * width - w / 2, 62 - height, w, height)
  })
}

export function drawFeed(balls, filter, limit) {
  const list = balls
    .filter((d) => filter === 'All' || (filter === 'Wickets' ? d.wicket : d.runs >= 4))
    .reverse()
  const focus = document.activeElement?.dataset.seq
  $('feedList').innerHTML =
    list
      .slice(0, limit)
      .map(
        (b) => `
    <button data-seq="${b.seq}" class="delivery" title="Replay this delivery">
      <span class="stamp">${stamp(b)}</span>${chip(b)}
      <span class="line"><strong>${short(b.bowler)} to ${short(b.batter)}<span class="outcome ${klass(b)}">, ${tag(b)}</span></strong>
      <span>${b.commentary}</span></span>${icon('history')}
    </button>`
      )
      .join('') ||
    `<p class="empty">${filter === 'All' ? 'Waiting for the first ball.' : 'No ' + filter.toLowerCase() + ' yet.'}</p>`
  if (focus) document.querySelector(`[data-seq="${focus}"]`)?.focus({ preventScroll: true })
  $('more').hidden = limit >= list.length
}

export function drawCard(balls) {
  const last = balls.at(-1)
  if (!last) return
  $('scorecard').innerHTML =
    `<h1>${icon('table')}Scorecard</h1>` +
    [last.innings, ...(last.innings === 2 ? [1] : [])]
      .map((innings) => {
        const c = card(innings, balls),
          s = c.score
        const end = balls.findLast((d) => d.innings === innings)?.inningsEnd
        return `<h3>${flag(batting(innings))} &nbsp; ${s.runs}/${s.wickets} (${s.overs})</h3>
      <table><thead><tr><th>Batting</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
      <tbody>${c.batters
        .filter((p, i) => p.out || p.balls || (!end && [c.strike, c.partner].includes(i)))
        .map(
          (p) =>
            `<tr><td>${p.name}${p.out ? '' : !end && c.batters[c.strike] === p ? ' *' : ' <small>not out</small>'}</td><td>${p.runs}</td><td>${p.balls}</td><td>${p.fours}</td><td>${p.sixes}</td><td>${p.balls ? ((p.runs * 100) / p.balls).toFixed(1) : '–'}</td></tr>`
        )
        .join('')}</tbody></table>
      <p class="secondary">Extras ${c.extras} (wides) · Run rate ${s.runRate.toFixed(2)}</p>
      <table><thead><tr><th>Bowling</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr></thead><tbody>
      ${Object.values(c.bowlers)
        .map(
          (p) =>
            `<tr><td>${p.name}</td><td>${overs(p.balls)}</td><td>${p.runs}</td><td>${p.wickets}</td><td>${p.balls ? ((p.runs * 6) / p.balls).toFixed(2) : '–'}</td></tr>`
        )
        .join('')}</tbody></table>`
      })
      .join('')
}
export function drawRanks(ranks, user, picks) {
  $('leaderboard').innerHTML =
    `<h1>${icon('trophy')}Leaderboard</h1><p>All demo matches · 10 points for an exact call, 3 for a neighbouring bucket.</p>
    ${
      ranks.length
        ? `<table><thead><tr><th>Rank &amp; fan</th><th>Played</th><th>Exact</th><th>Points</th></tr></thead><tbody>
      ${ranks.map((r, i) => `<tr><td><b>${i + 1}</b> &nbsp; ${esc(r.name)}${r.userId === user?.id ? ' (you)' : ''}</td><td>${r.played}</td><td>${r.exact}</td><td><b>${r.points}</b></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Make the first prediction to take the top spot.</p>'
    }
    ${user && picks.length ? `<h3>My recent predictions</h3>${picks.map((p) => `<p>Game ${p.round} · ${batting(p.innings).id} · Over ${p.over} · ${p.bucket} &nbsp; <b>${p.points === null ? 'Pending' : p.actual + ' runs · +' + p.points + ' pts'}</b></p>`).join('')}` : ''}`
}
export function drawRecap(summaries) {
  const s = summaries[0]
  $('summary').hidden = !s
  if (!s) return
  $('summary').innerHTML =
    `<h2>${icon('notebook-text')}Innings recap</h2><small>Game ${s.round} · ${s.source === 'model' ? 'AI highlights' : 'Match highlights'}</small><p><b>${s.title}</b></p><ul>${s.highlights.map((h) => '<li>' + h + '</li>').join('')}</ul>`
}

export function drawChat(messages) {
  const el = $('messages')
  const scroll = !el.children.length || el.scrollHeight - el.scrollTop - el.clientHeight < 60
  el.innerHTML =
    messages
      .map(
        (
          m
        ) => `<div class="chatLine"><span class="avatar a${m.userId % 4}">${esc(Array.from(m.name)[0].toUpperCase())}</span>
    <div><b>${esc(m.name)}</b> <time>${new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><div>${esc(m.text)}</div></div></div>`
      )
      .join('') || '<div class="empty">Start the conversation.<br>Who’s your player to watch?</div>'
  if (scroll) el.scrollTop = el.scrollHeight
}
