// Shared by the simulator and the replay UI. An over number is 1-based.
// The display "4.2" means four complete overs and two legal deliveries.
export const OVERS = 20
export const buckets = ['0-5', '6-10', '11+']
export const teams = [
  {
    id: 'IND',
    name: 'India',
    players: [
      'Yashasvi Jaiswal',
      'Shubman Gill',
      'Suryakumar Yadav',
      'Tilak Varma',
      'Sanju Samson',
      'Hardik Pandya',
      'Axar Patel',
      'Rinku Singh',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
    bowlers: [9, 10, 5, 8, 6],
  },
  {
    id: 'AUS',
    name: 'Australia',
    players: [
      'Travis Head',
      'Mitchell Marsh',
      'Josh Inglis',
      'Glenn Maxwell',
      'Tim David',
      'Marcus Stoinis',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [8, 10, 7, 9, 5],
  },
]
export const overs = (balls) => Math.floor(balls / 6) + '.' + (balls % 6)
export const batting = (innings) => teams[innings - 1]
export const bowling = (innings) => teams[2 - innings]
export const bowlerFor = (innings, over) => {
  const side = bowling(innings)
  return side.players[side.bowlers[(over - 1) % side.bowlers.length]]
}
export function points(bucket, runs) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2
  return [10, 3, 0][Math.abs(buckets.indexOf(bucket) - actual)]
}

export function card(innings, balls) {
  const batters = batting(innings).players.map((name) => ({
    name,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    out: false,
  }))
  const bowlers = {}
  let strike = 0,
    partner = 1,
    legal = 0,
    runs = 0,
    wickets = 0,
    extras = 0
  for (const b of balls) {
    if (b.innings !== innings) continue
    const bat = batters[strike]
    const bowl = (bowlers[b.bowler] ??= { name: b.bowler, runs: 0, balls: 0, wickets: 0 })
    runs += b.runs
    bowl.runs += b.runs
    if (b.legal) {
      legal++
      bat.balls++
      bowl.balls++
      bat.runs += b.runs
      if (b.runs === 4) bat.fours++
      if (b.runs === 6) bat.sixes++
      if (b.wicket) {
        bat.out = true
        bowl.wickets++
        strike = ++wickets + 1
      }
      if (b.runs % 2) [strike, partner] = [partner, strike]
      if (legal % 6 === 0) [strike, partner] = [partner, strike]
    } else extras += b.runs // Simulator extras are single wides only.
  }
  const score = {
    runs,
    wickets,
    legalBalls: legal,
    overs: overs(legal),
    runRate: legal ? +((runs * 6) / legal).toFixed(2) : 0,
  }
  return { innings, batters, bowlers, strike, partner, extras, score }
}

// This also covers the short gap after the sixth legal ball and innings changes.
export function nextPrediction(last) {
  if (!last) return { round: 1, innings: 1, over: 1 }
  const { round, innings, over } = last
  if (last.inningsEnd || over === OVERS) {
    return innings === 1
      ? { round, innings: 2, over: 1 }
      : { round: round + 1, innings: 1, over: 1 }
  }
  return { round, innings, over: over + 1 }
}
