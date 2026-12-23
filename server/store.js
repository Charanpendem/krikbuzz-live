import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { delivery } from './game.js'
import { lines, highlights } from './ai.js'
import { nextPrediction, points, buckets } from '../public/cricket.js'

export function requireThat(ok, status, message) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
export function openStore(path) {
  mkdirSync(path, { recursive: true })
  const db = new DatabaseSync(resolve(path, 'live.sqlite'), { timeout: 1500 })
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
      hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan','admin'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS balls (seq INTEGER PRIMARY KEY, round INTEGER NOT NULL,
      createdAt INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS by_round ON balls(round,seq);
    CREATE TABLE IF NOT EXISTS picks (
      round INTEGER, innings INTEGER, over INTEGER, userId INTEGER REFERENCES users(id),
      bucket TEXT NOT NULL, points INTEGER, actual INTEGER, PRIMARY KEY(round,innings,over,userId)
    );
    CREATE INDEX IF NOT EXISTS per_fan ON picks(userId,round);
    CREATE TABLE IF NOT EXISTS ranks (
      userId INTEGER PRIMARY KEY REFERENCES users(id), points INTEGER DEFAULT 0,
      played INTEGER DEFAULT 0, exact INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS chat (
      id INTEGER PRIMARY KEY, userId INTEGER REFERENCES users(id), text TEXT NOT NULL,
      createdAt INTEGER NOT NULL, source TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attempts (fan INTEGER, at INTEGER);
    CREATE INDEX IF NOT EXISTS attempt_time ON attempts(at);
    CREATE TABLE IF NOT EXISTS summaries (round INTEGER, innings INTEGER, payload TEXT, PRIMARY KEY(round,innings));
    CREATE TABLE IF NOT EXISTS push (endpoint TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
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
  const top = () =>
    all(`SELECT r.userId,u.name,r.points,r.played,r.exact FROM ranks r JOIN users u ON u.id=r.userId
    ORDER BY points DESC, exact DESC, played ASC, userId LIMIT 100`)
  const myPicks = (id) =>
    all(
      'SELECT * FROM picks WHERE userId=? ORDER BY round DESC,innings DESC,over DESC LIMIT 12',
      id
    )
  const chats = () =>
    all(
      'SELECT c.id,c.userId,u.name,c.text,c.createdAt,c.source FROM chat c JOIN users u ON u.id=c.userId ORDER BY c.id DESC LIMIT 60'
    ).reverse()
  const summaries = () =>
    all('SELECT payload FROM summaries ORDER BY round DESC,innings DESC LIMIT 2').map((r) =>
      JSON.parse(r.payload)
    )
  function snapshot() {
    return atomic(
      () => ({ balls: history(), chat: chats(), leaderboard: top(), summaries: summaries() }),
      false
    )
  }
  function predict(userId, { round, innings, over, bucket }) {
    requireThat(
      buckets.includes(bucket) &&
        [1, 2].includes(innings) &&
        Number.isInteger(over) &&
        over >= 1 &&
        over <= 20,
      400,
      'Invalid innings, over or bucket.'
    )
    return atomic(() => {
      const next = nextPrediction(last())
      requireThat(
        innings === next.innings &&
          over === next.over &&
          (round === undefined || round === next.round),
        409,
        'This over is locked. Choose the next open over.'
      )
      const result = run(
        'INSERT OR IGNORE INTO picks(round,innings,over,userId,bucket) VALUES(?,?,?,?,?)',
        next.round,
        innings,
        over,
        userId,
        bucket
      )
      requireThat(result.changes, 409, 'You already predicted this over.')
      run('INSERT OR IGNORE INTO ranks(userId) VALUES(?)', userId)
      return { ...next, bucket, userId, points: null }
    })
  }
  function settle(b, balls) {
    const runs = balls
      .filter((d) => d.innings === b.innings && d.over === b.over)
      .reduce((n, d) => n + d.runs, 0)
    const params = [b.round, b.innings, b.over]
    const winners = all(
      'SELECT userId,bucket FROM picks WHERE round=? AND innings=? AND over=? AND points IS NULL',
      ...params
    )
    for (const { userId, bucket } of winners) {
      const score = points(bucket, runs)
      run(
        'UPDATE picks SET points=?,actual=? WHERE round=? AND innings=? AND over=? AND userId=?',
        score,
        runs,
        ...params,
        userId
      )
      run(
        'UPDATE ranks SET points=points+?,played=played+1,exact=exact+? WHERE userId=?',
        score,
        Number(score === 10),
        userId
      )
    }
    // A chase or all-out can make a future over impossible. Void those picks.
    if (b.inningsEnd)
      run('DELETE FROM picks WHERE round=? AND innings=? AND points IS NULL', b.round, b.innings)
  }
  function saveSummary({ alternative, ...stats }) {
    run(
      'INSERT OR REPLACE INTO summaries VALUES(?,?,?)',
      stats.round,
      stats.innings,
      JSON.stringify(stats)
    )
    return stats
  }
  function tick(interval, force = false, random = Math.random) {
    const due = () => Date.now() - (tail.get()?.createdAt ?? 0) >= interval
    if (!force && !due()) return
    return atomic(() => {
      if (!force && !due()) return
      const past = history()
      const b = delivery(past, Date.now(), random)
      b.commentary = lines(b)[b.seq % 3]
      b.source = 'local'
      run('INSERT INTO balls VALUES(?,?,?,?)', b.seq, b.round, b.createdAt, JSON.stringify(b))
      const balls = past.at(-1)?.matchEnd ? [b] : [...past, b]
      if (b.overEnd || b.inningsEnd) settle(b, balls)
      let summary
      if (b.inningsEnd) {
        summary = highlights(balls)
        saveSummary(summary)
      }
      if (b.seq % 1500 === 0) run('DELETE FROM sessions WHERE expires<?', Date.now())
      return { b, summary }
    })
  }
  function reserveChat(id) {
    return atomic(() => {
      const now = Date.now()
      run('DELETE FROM attempts WHERE at<=?', now - 10000)
      requireThat(
        one('SELECT COUNT(*) AS n FROM attempts WHERE fan=?', id).n < 5,
        429,
        'Five messages per 10 seconds. Please wait.'
      )
      const row = run('INSERT INTO attempts VALUES(?,?)', id, now)
      return () =>
        run('DELETE FROM attempts WHERE rowid=? AND fan=? AND at=?', row.lastInsertRowid, id, now)
    })
  }
  return {
    db,
    one,
    all,
    run,
    atomic,
    last,
    history,
    top,
    myPicks,
    chats,
    summaries,
    snapshot,
    predict,
    tick,
    saveSummary,
    reserveChat,
    head: () => tail.get()?.seq ?? 0,
    after: (since, end, size = 128) => page.all(since, end, size),
  }
}
