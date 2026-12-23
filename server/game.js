import { card, bowlerFor, OVERS, batting } from '../public/cricket.js'

const shots = [
  'fine leg',
  'square leg',
  'midwicket',
  'long on',
  'long off',
  'cover',
  'point',
  'third man',
]
const outcomes = [
  [0.045, 'wd'],
  [0.09, 'W'],
  [0.359, 0],
  [0.685, 1],
  [0.805, 2],
  [0.82, 3],
  [0.946, 4],
  [1, 6],
]

export function delivery(history, now = Date.now(), random = Math.random) {
  const last = history.at(-1)
  const round = (last?.round ?? 1) + Number(!!last?.matchEnd)
  if (last?.matchEnd) history = []
  const innings = history.at(-1)?.inningsEnd ? 2 : (history.at(-1)?.innings ?? 1)
  const before = card(innings, history)
  const over = Math.floor(before.score.legalBalls / 6) + 1
  const ball = (before.score.legalBalls % 6) + 1
  const chance = random()
  const outcome = outcomes.find(([p]) => chance < p)[1]
  const legal = outcome !== 'wd',
    wicket = outcome === 'W'
  const runs = wicket ? 0 : legal ? outcome : 1
  const zone = Math.floor(random() * shots.length)
  const b = {
    type: 'ball',
    matchId: 'demo',
    seq: (last?.seq ?? 0) + 1,
    round,
    innings,
    over,
    ball,
    team: batting(innings).id,
    batter: before.batters[before.strike].name,
    bowler: bowlerFor(innings, over),
    runs,
    legal,
    wicket,
    extra: legal ? null : 'wide',
    shot: wicket ? 'bowled' : !legal ? 'wide' : shots[zone],
    zone,
    createdAt: now,
  }
  b.score = card(innings, [...history, b]).score
  b.target =
    innings === 2 ? history.find((d) => d.innings === 1 && d.inningsEnd).score.runs + 1 : null
  b.overEnd = legal && ball === 6
  b.inningsEnd =
    b.score.wickets === 10 ||
    b.score.legalBalls >= OVERS * 6 ||
    (innings === 2 && b.score.runs >= b.target)
  b.matchEnd = innings === 2 && b.inningsEnd
  return b
}
