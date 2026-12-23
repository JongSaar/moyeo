import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { pool } from './db/pool.mjs'
import { historyFor, memberId, personalRoom } from './meetings.mjs'
import { backgrounds, validAvatar } from './public/profile-options.js'
import { appDB } from './db/config.mjs'

const derive = promisify(scrypt)
const ttl = 7 * 86400
const digest = token => createHash('sha256').update(token).digest('hex')
const attempts = new Map()
let busy = 0

function limited(address) {
  const now = Date.now()
  let entry = attempts.get(address)
  if (!entry || now >= entry.until) {
    entry = { count: 0, until: now + 60000 }
    attempts.set(address, entry)
  }
  return ++entry.count > 20 || busy >= 4
}

setInterval(() => {
  for (const [key, entry] of attempts) if (entry.until <= Date.now()) attempts.delete(key)
}, 60000).unref()

async function passwordKey(password, salt) {
  return derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = await passwordKey(password, salt)
  return 'scrypt-v1:' + salt + ':' + key.toString('hex')
}

async function matchesPassword(password, hash) {
  const [version, salt, saved] = hash?.split(':') ?? []
  const key = await passwordKey(password, salt || randomBytes(16).toString('hex'))
  return version === 'scrypt-v1' && /^[a-f0-9]{128}$/.test(saved) &&
    timingSafeEqual(key, Buffer.from(saved, 'hex'))
}

export async function checkRoomPassword(password, hash, address) {
  if (typeof password !== 'string' || !password || password.length > 128) return 401
  if (limited('room:' + address)) return 429
  busy++
  try { return await matchesPassword(password, hash) ? 200 : 401 }
  finally { busy-- }
}

async function authenticate(email, password, displayName) {
  if (displayName) return { email, displayName, hash: await hashPassword(password) }
  const { rows: [user] } = await pool.query(
    'SELECT id, email, display_name AS "displayName", password_hash FROM users WHERE lower(email) = $1', [email])
  if (!await matchesPassword(password, user?.password_hash)) return null
  return { id: user.id, email: user.email, displayName: user.displayName }
}

async function issueSession(account, token, previous) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let id = account.id
    if (!id) {
      const result = await client.query(
        'INSERT INTO users(email, display_name, password_hash) VALUES ($1,$2,$3) RETURNING id',
        [account.email, account.displayName, account.hash])
      id = result.rows[0].id
      await client.query('INSERT INTO user_settings(user_id) VALUES ($1)', [id])
    }
    await client.query('DELETE FROM sessions WHERE token_hash = $1 OR expires_at <= now()', [previous])
    await client.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+$3*interval '1 second')",
      [digest(token), id, ttl])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

const profileColumns = `
  u.email, u.display_name AS "displayName", u.avatar_key AS avatar,
  u.created_at AS "createdAt", coalesce(s.background_key, '') AS background,
  coalesce(s.skin_smoothing, false) AS "skinSmoothing", coalesce(s.skin_strength, 35) AS "skinStrength"`

function loadProfile(hash) {
  return pool.query(`SELECT ${profileColumns}
    FROM sessions t JOIN users u ON u.id = t.user_id
    LEFT JOIN user_settings s ON s.user_id = u.id
    WHERE t.token_hash = $1 AND t.expires_at > now()`, [hash])
}

async function saveProfile(hash, data, fail, res, json) {
  if (!hash) return fail(401, '로그인 후 이용해 주세요.')
  const name = typeof data?.displayName === 'string' ? data.displayName.trim() : ''
  if (!name || name.length > 30 || /[\x00-\x1f]/.test(name)) return fail(400, '표시 이름은 1~30자로 입력해 주세요.')
  const { email, avatar, background, skinSmoothing, skinStrength } = data
  if (avatar !== null && !validAvatar(avatar)) return fail(400, '프로필 사진을 다시 선택해 주세요.')
  if (!backgrounds.includes(background) || typeof skinSmoothing !== 'boolean' ||
      !Number.isInteger(skinStrength) || skinStrength < 1 || skinStrength > 100) {
    return fail(400, '카메라 설정을 확인해 주세요.')
  }
  // Match the open form to the current session even if another tab switched accounts.
  const result = await pool.query(`
    WITH u AS (
      UPDATE users SET display_name = $2, avatar_key = $3
      FROM sessions t WHERE t.token_hash = $1 AND t.expires_at > now()
        AND users.id = t.user_id AND users.email = $7
      RETURNING users.id, users.display_name, users.avatar_key, users.email, users.created_at
    ), s AS (
      INSERT INTO user_settings(user_id, background_key, skin_smoothing, skin_strength)
      SELECT id, $4, $5, $6 FROM u
      ON CONFLICT (user_id) DO UPDATE SET background_key = excluded.background_key,
        skin_smoothing = excluded.skin_smoothing, skin_strength = excluded.skin_strength
      RETURNING user_id, background_key, skin_smoothing, skin_strength
    )
    SELECT ${profileColumns} FROM u JOIN s ON s.user_id = u.id`,
    [hash, name, avatar, background || null, skinSmoothing, skinStrength, email])
  if (!result.rowCount) return fail(401, '로그인 정보가 바뀌었어요. 다시 로그인해 주세요.')
  return json(res, 200, { user: result.rows[0] })
}

export function sessionHash(req) {
  const token = /(?:^|;\s*)moyeo_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
  return token ? digest(token) : null
}

export async function serveAuth(req, res, action, readJson, json) {
  const fail = (code, error) => json(res, code, { error })
  const previous = sessionHash(req)
  const secure = req.socket.encrypted || req.headers.origin?.startsWith('https://')
  function cookie(value) {
    res.setHeader('Set-Cookie', 'moyeo_session=' + value + '; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=' +
      (value ? ttl : 0) + (secure ? '; Secure' : ''))
  }
  try {
    if (action === 'me' && req.method === 'GET') {
      if (!previous) return json(res, 200, { user: null })
      const result = await loadProfile(previous)
      if (!result.rowCount) cookie('')
      return json(res, 200, { user: result.rows[0] ?? null })
    }
    if (!['login', 'register', 'logout', 'profile', 'room', 'history'].includes(action)) return fail(404, '잘못된 요청입니다.')
    if (req.method !== 'POST') return fail(405, 'POST 요청이 필요합니다.')
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      return fail(403, '같은 사이트에서 요청해 주세요.')
    }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return fail(415, 'JSON 요청이 필요합니다.')
    if (action === 'logout') {
      if (previous) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [previous])
      cookie('')
      return json(res, 200, { user: null })
    }
    const data = await readJson(req).catch(() => null)
    if (action === 'room' || action === 'history') {
      const userId = await memberId(previous, data?.email)
      if (!userId) return fail(401, '로그인 후 이용해 주세요.')
      if (!data || typeof data !== 'object') return fail(400, '잘못된 요청입니다.')
      if (action === 'history') {
        const offset = data.offset ?? 0
        if (!Number.isSafeInteger(offset) || offset < 0) return fail(400, '잘못된 페이지입니다.')
        return json(res, 200, await historyFor(userId, offset))
      }
      if (data.name !== undefined && (typeof data.name !== 'string' || !data.name.trim() ||
          data.name.trim().length > 40 || /[\x00-\x1f]/.test(data.name))) {
        return fail(400, '회의실 이름은 1~40자로 입력해 주세요.')
      }
      if (data.approval !== undefined && typeof data.approval !== 'boolean') return fail(400, '승인 설정을 확인해 주세요.')
      let hash
      if (data.password === null) hash = null
      else if (data.password !== undefined) {
        if (typeof data.password !== 'string' || data.password.trim().length < 6 || data.password.length > 128) {
          return fail(400, '회의실 비밀번호는 6~128자로 입력해 주세요.')
        }
        if (limited('room:' + req.socket.remoteAddress)) return fail(429, '잠시 후 다시 시도해 주세요.')
        busy++
        try { hash = await hashPassword(data.password) } finally { busy-- }
      }
      return json(res, 200, { room: await personalRoom(userId, data.name?.trim(), data.approval, hash) })
    }
    if (action === 'profile') return await saveProfile(previous, data, fail, res, json)
    const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : ''
    const password = data?.password
    const displayName = action === 'register' && typeof data?.displayName === 'string' ? data.displayName.trim() : ''
    if (action === 'register' && (!displayName || displayName.length > 30 || displayName.includes('\0'))) {
      return fail(400, '표시 이름은 1~30자로 입력해 주세요.')
    }
    if (email.length > 254 || !/^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/.test(email)) return fail(400, '이메일 주소를 확인해 주세요.')
    if (typeof password !== 'string' || Array.from(password).length < 10 || password.length > 128) {
      return fail(400, '비밀번호는 10~128자로 입력해 주세요.')
    }
    if (!appDB.password) return fail(503, '회원 기능 설정이 필요합니다.')
    if (limited(req.socket.remoteAddress)) return fail(429, '요청이 많아요. 잠시 후 다시 시도해 주세요.')
    busy++
    try {
      const account = await authenticate(email, password, displayName)
      if (!account) return fail(401, '이메일 또는 비밀번호가 일치하지 않아요.')
      const next = randomBytes(32).toString('hex')
      await issueSession(account, next, previous)
      const profile = await loadProfile(digest(next))
      cookie(next)
      return json(res, displayName ? 201 : 200, { user: profile.rows[0] })
    } finally {
      busy--
    }
  } catch (err) {
    if (err.constraint === 'users_email_idx') return fail(409, '이미 가입한 이메일이에요. 로그인해 주세요.')
    console.error('인증 처리 오류', err.code)
    return fail(503, '회원 서비스에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.')
  }
}
