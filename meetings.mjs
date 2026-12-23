import { randomUUID } from 'node:crypto'
import { appDB } from './db/config.mjs'
import { pool } from './db/pool.mjs'

export async function memberId(hash, email) {
  if (!hash) return null
  const { rows } = await pool.query(`SELECT user_id FROM sessions JOIN users ON users.id=sessions.user_id
    WHERE token_hash=$1 AND expires_at>now() AND ($2::text IS NULL OR email=$2)`, [hash, email])
  return rows[0]?.user_id
}

export async function joinContext(roomId, hash) {
  if (!appDB.password) return {}
  const { rows } = await pool.query(`SELECT
    (SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>now()) AS "userId",
    r.id IS NOT NULL AS known, r.personal,
    CASE WHEN r.personal THEN r.name END AS "roomName",
    CASE WHEN r.personal THEN r.owner_id END AS owner, r.password_hash AS "passwordHash",
    r.approval_required AS approval
    FROM (VALUES (1)) AS single(n) LEFT JOIN rooms r ON r.id=$2`, [hash, roomId])
  return rows[0]
}

const roomFields = 'id,name,password_hash IS NOT NULL AS protected,approval_required AS approval'

export async function personalRoom(userId, name, approval, passwordHash) {
  if (name === undefined && approval === undefined && passwordHash === undefined) {
    const existing = await pool.query(`SELECT ${roomFields} FROM rooms WHERE owner_id=$1 AND personal`, [userId])
    if (existing.rowCount) return existing.rows[0]
  }
  const { rows } = await pool.query(`
    INSERT INTO rooms(owner_id,personal,name,approval_required,password_hash)
    VALUES ($1,true,coalesce($2,'내 회의실'),coalesce($3,false),$4)
    ON CONFLICT (owner_id) WHERE personal DO UPDATE SET name=coalesce($2,rooms.name),
      approval_required=coalesce($3,rooms.approval_required),
      password_hash=CASE WHEN $5 THEN $4 ELSE rooms.password_hash END
    RETURNING ${roomFields}`, [userId, name, approval, passwordHash, passwordHash !== undefined])
  return rows[0]
}

// Serialize writes for the same link, including an immediate leave and rejoin.
const pending = new Map()
const rounds = new WeakMap()
const active = new Set()
function enqueue(roomId, operation) {
  const next = (pending.get(roomId) ?? Promise.resolve()).then(operation)
    .catch(err => { console.error('회의 기록 오류', err.code); return false })
    .finally(() => { if (pending.get(roomId) === next) pending.delete(roomId) })
  pending.set(roomId, next)
  return next
}

export function enter(roomId, room, member, userId) {
  let round = rounds.get(room)
  if (!round) {
    round = { id: randomUUID(), started: new Date() }
    rounds.set(room, round)
  }
  if (!userId) return
  round.tracked = true
  active.add(member.id)
  const joined = new Date()
  return enqueue(roomId, async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('INSERT INTO rooms(id) VALUES ($1) ON CONFLICT DO NOTHING', [roomId])
      // An open row from an earlier server process cannot represent this in-memory room.
      await client.query(`UPDATE meetings SET ended_at=greatest(started_at,$3)
        WHERE room_id=$1 AND id<>$2 AND ended_at IS NULL`, [roomId, round.id, round.started])
      await client.query(`INSERT INTO meetings(id,room_id,started_at) VALUES ($1,$2,$3)
        ON CONFLICT (id) DO NOTHING`, [round.id, roomId, round.started])
      await client.query(`INSERT INTO meeting_participants(id,meeting_id,user_id,display_name,joined_at)
        VALUES ($1,$2,$3,$4,$5)`, [member.id, round.id, userId, member.profile.name, joined])
      await client.query('COMMIT')
      return true
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  })
}

export function depart(roomId, room, id) {
  const round = rounds.get(room)
  const tracked = active.delete(id)
  const last = !room.size && round?.tracked
  if (!room.size) rounds.delete(room)
  if (!tracked && !last) return
  const left = new Date()
  return enqueue(roomId, () => pool.query(`
    WITH departed AS (
      UPDATE meeting_participants SET left_at=greatest(joined_at,$2)
      WHERE id=$1 AND left_at IS NULL
    )
    UPDATE meetings SET ended_at=greatest(started_at,$2) WHERE id=$3 AND $4 AND ended_at IS NULL`,
    [id, left, round.id, last]))
}

export async function historyFor(userId, offset) {
  const { rows } = await pool.query(`
    SELECT p.id, p.joined_at AS "joinedAt", p.left_at AS "leftAt", p.display_name AS "displayName",
      r.id AS "roomId", r.name, r.personal
    FROM meeting_participants p JOIN meetings m ON m.id=p.meeting_id JOIN rooms r ON r.id=m.room_id
    WHERE p.user_id=$1 ORDER BY p.joined_at DESC,p.id DESC LIMIT 11 OFFSET $2`, [userId, offset])
  return {
    items: rows.slice(0, 10).map(({ id, ...item }) => ({ ...item, active: active.has(id) })),
    more: rows.length > 10,
  }
}
