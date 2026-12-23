import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { requireThat } from './match-store.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const derive = promisify(scrypt)
async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const key = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
  return salt + ':' + key.toString('hex')
}
export function clean(value, max) {
  requireThat(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= max &&
      !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value),
    400,
    'Please check your input.'
  )
  return value.trim()
}
export function limiter(count, windowMs) {
  const map = new Map()
  return (id) => {
    const now = Date.now()
    if (map.size > 5000) for (const [k, v] of map) if (v.until <= now) map.delete(k)
    let slot = map.get(id)
    if (!slot || slot.until <= now) map.set(id, (slot = { n: 0, until: now + windowMs }))
    requireThat(++slot.n <= count, 429, 'Too many requests. Try again shortly.')
  }
}
export async function auth(store, config = process.env) {
  const { one, run } = store
  const admin = config.ADMIN_EMAIL?.trim().toLowerCase()
  const pass = config.ADMIN_PASSWORD
  if (admin || pass) {
    requireThat(
      admin && pass?.length >= 16 && pass.length <= 128,
      500,
      'Set both admin variables with a 16–128 character password.'
    )
    const record = one('SELECT role,id,hash FROM users WHERE email=?', admin)
    requireThat(
      !record || record.role === 'admin',
      500,
      'Admin address belongs to an existing fan. Use a new address.'
    )
    if (!record || record.hash !== (await hashPassword(pass, record.hash.split(':')[0]))) {
      const hash = await hashPassword(pass)
      store.atomic(() => {
        if (record) run('DELETE FROM sessions WHERE userId=?', record.id)
        run(
          `INSERT INTO users(name,email,hash,role) VALUES('Match admin',?,?,'admin')
          ON CONFLICT(email) DO UPDATE SET hash=excluded.hash WHERE users.role='admin'`,
          admin,
          hash
        )
      })
    }
  }
  // Rotating or removing the bootstrap account must also invalidate its access.
  run(
    "DELETE FROM sessions WHERE userId IN (SELECT id FROM users WHERE role='admin' AND email<>?)",
    admin || ''
  )
  function user(req) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization || '')?.[1]
    const found =
      token &&
      one(
        `SELECT u.id,u.email,u.name,u.role FROM sessions s JOIN users u ON u.id=s.userId
      WHERE s.digest=? AND s.expires>?`,
        digest(token),
        Date.now()
      )
    requireThat(
      found && (found.role !== 'admin' || found.email === admin),
      401,
      'Sign in to continue.'
    )
    return found
  }
  let pending = 0
  async function login(data, signup) {
    const email = clean(data.email, 254).toLowerCase()
    const password = data.password
    requireThat(
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
        typeof password === 'string' &&
        password.length >= 8 &&
        password.length <= 128,
      400,
      'Enter a valid email and a password of 8–128 characters.'
    )
    requireThat(pending < 4, 429, 'Sign-in is busy. Try again shortly.')
    pending++
    try {
      if (signup) {
        const name = clean(data.name, 40)
        const hash = await hashPassword(password)
        requireThat(
          run('INSERT OR IGNORE INTO users(name,email,hash) VALUES(?,?,?)', name, email, hash)
            .changes,
          409,
          'This email is registered. Please sign in.'
        )
      }
      const account = one('SELECT * FROM users WHERE email=?', email)
      if (!signup) {
        const hash = await hashPassword(password, account?.hash.split(':')[0])
        requireThat(
          account &&
            (account.role !== 'admin' || account.email === admin) &&
            timingSafeEqual(Buffer.from(account.hash), Buffer.from(hash)),
          401,
          'Incorrect email or password.'
        )
      }
      const { id, name, role } = account
      const token = randomBytes(32).toString('base64url')
      run('INSERT INTO sessions VALUES(?,?,?)', digest(token), id, Date.now() + 7 * 86400000)
      return { token, user: { id, email, name, role } }
    } finally {
      pending--
    }
  }
  function logout(req) {
    user(req)
    run('DELETE FROM sessions WHERE digest=?', digest(req.headers.authorization.slice(7)))
    return { ok: true }
  }
  return { user, login, logout }
}
