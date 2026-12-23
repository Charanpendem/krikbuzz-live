import { commonSchema, matchStore } from '../server/match-store.js'

// Keep one compact row per T20, keyed by its first delivery. No per-ball secondary
// index or ever-growing table scan. The order of v1 fields is a storage contract.
const fields = [
  'seq',
  'round',
  'innings',
  'over',
  'ball',
  'team',
  'batter',
  'bowler',
  'runs',
  'legal',
  'wicket',
  'extra',
  'shot',
  'zone',
  'createdAt',
  'score',
  'target',
  'overEnd',
  'inningsEnd',
  'matchEnd',
  'commentary',
  'source',
]
const pack = (b) => fields.map((field) => b[field])
const expand = (row) => {
  const b = { type: 'ball', matchId: 'demo' }
  fields.forEach((key, i) => {
    b[key] = row[i]
  })
  return b
}
export function openEdge(storage, cachedLine) {
  const sql = storage.sql
  sql.exec(
    commonSchema +
      'CREATE TABLE IF NOT EXISTS rounds_v1 (first INTEGER PRIMARY KEY, events TEXT NOT NULL);'
  )
  const all = (query, ...args) => sql.exec(query, ...args).toArray()
  const one = (...args) => all(...args)[0]
  function run(query, ...args) {
    sql.exec(query, ...args)
    return one('SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid')
  }
  const atomic = (fn) => storage.transactionSync(fn)
  const headRow = () => one('SELECT * FROM rounds_v1 ORDER BY first DESC LIMIT 1')
  const pageAt = (seq) =>
    one('SELECT * FROM rounds_v1 WHERE first<=? ORDER BY first DESC LIMIT 1', seq)
  const history = (seq) => {
    const row = seq === undefined ? headRow() : pageAt(seq)
    return row ? JSON.parse(row.events).map(expand) : []
  }
  const last = () => {
    const row = headRow()
    return row ? expand(JSON.parse(row.events).at(-1)) : null
  }
  function insertBall(b, past) {
    Object.assign(b, cachedLine(b))
    if (!past.length || past.at(-1).matchEnd) {
      sql.exec('INSERT INTO rounds_v1 VALUES(?,?)', b.seq, JSON.stringify([pack(b)]))
    } else {
      sql.exec(
        "UPDATE rounds_v1 SET events=json_insert(events,'$[#]',json(?)) WHERE first=?",
        JSON.stringify(pack(b)),
        past[0].seq
      )
    }
  }
  function editLine(b, update) {
    const row = pageAt(b.seq)
    const events = JSON.parse(row.events)
    events[b.seq - row.first] = pack({ ...b, ...update })
    sql.exec('UPDATE rounds_v1 SET events=? WHERE first=?', JSON.stringify(events), row.first)
  }
  function after(since, end) {
    if (since >= end) return []
    const rows = history(since + 1)
    const page = rows.slice(since + 1 - rows[0].seq, end + 1 - rows[0].seq)
    if (!page.length || page[0].seq !== since + 1) throw Error('Missing history')
    return page
  }
  return {
    ...matchStore({ one, all, run, last, atomic, history, insertBall }),
    through: (seq) => history(seq).filter((b) => b.seq <= seq),
    editLine,
    after,
    head: () => last()?.seq ?? 0,
  }
}
