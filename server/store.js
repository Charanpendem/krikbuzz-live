import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { commonSchema, matchStore } from './match-store.js'
export { requireThat } from './match-store.js'
export function openStore(path) {
  mkdirSync(path, { recursive: true })
  const db = new DatabaseSync(resolve(path, 'live.sqlite'), { timeout: 1500 })
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS balls (seq INTEGER PRIMARY KEY, round INTEGER NOT NULL,
      createdAt INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS by_round ON balls(round,seq);
    ${commonSchema}
  `)
  const stmt = (sql) => db.prepare(sql)
  const one = (sql, ...args) => stmt(sql).get(...args)
  const all = (sql, ...args) => stmt(sql).all(...args)
  const run = (sql, ...args) => stmt(sql).run(...args)
  function atomic(fn, write = true) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  const tail = stmt('SELECT * FROM balls ORDER BY seq DESC LIMIT 1')
  const last = () => JSON.parse(tail.get()?.payload ?? 'null')
  const byRound = stmt('SELECT payload FROM balls WHERE round=? ORDER BY seq')
  const history = (round = tail.get()?.round ?? 1) =>
    byRound.all(round).map((r) => JSON.parse(r.payload))
  const page = stmt('SELECT seq,payload FROM balls WHERE seq>? AND seq<=? ORDER BY seq LIMIT ?')
  const insertBall = (b) =>
    run('INSERT INTO balls VALUES(?,?,?,?)', b.seq, b.round, b.createdAt, JSON.stringify(b))
  return {
    db,
    ...matchStore({ one, all, run, atomic, last, history, insertBall }),
    through(seq) {
      const row = one('SELECT round FROM balls WHERE seq=?', seq)
      return row ? history(row.round).filter((b) => b.seq <= seq) : []
    },
    head: () => tail.get()?.seq ?? 0,
    after: (since, end, size = 128) => page.all(since, end, size),
  }
}
