import { randomUUID } from 'node:crypto'
import { checkRoomPassword, sessionHash } from './auth.mjs'
import { joinContext } from './meetings.mjs'

const requests = new Map()
const lifetime = 5 * 60_000

export function waiting(roomId) {
  return [...requests.values()].filter(item => item.roomId === roomId && !item.decision)
    .map(({ id, name }) => ({ id, name }))
}

export function decide(roomId, target, decision) {
  for (const item of requests.values()) {
    if (item.roomId === roomId && item.id === target && !item.decision) {
      item.decision = decision
      return true
    }
  }
  return false
}

export function clearWaiting(roomId) {
  for (const [ticket, item] of requests) if (item.roomId === roomId) requests.delete(ticket)
}

export function expireWaiting(notify) {
  const changed = new Set()
  for (const [ticket, item] of requests) {
    if (Date.now() - item.seen > 30000 || Date.now() >= item.expires) {
      requests.delete(ticket)
      changed.add(item.roomId)
    }
  }
  for (const roomId of changed) notify(roomId)
}

const denied = (status, error) => ({ status, error })
const expired = () => denied(410, '대기 요청이 만료됐어요. 다시 입장해 주세요.')

// The ticket belongs only to the waiting browser. Hosts receive a separate public id.
export async function admission(req, roomId, data, notify) {
  const hash = sessionHash(req)
  const ticket = data.ticket
  if (ticket) {
    const item = requests.get(ticket)
    if (!item || item.roomId !== roomId || item.hash !== hash || Date.now() >= item.expires) return expired()
    if (data.cancel || item.decision) {
      if (data.cancel || item.decision !== 'approve') {
        requests.delete(ticket)
        notify(roomId)
        if (data.cancel) return { status: 200, cancelled: true }
        return denied(403, '방장이 입장 요청을 거절했어요.')
      }
      const context = await joinContext(roomId, hash)
      // A concurrent cancellation, end or second poll must not admit the same ticket.
      if (!requests.delete(ticket) || context.userId !== item.userId ||
          context.passwordHash !== item.passwordHash || Date.now() >= item.expires) return expired()
      return { context, name: item.name, avatar: item.avatar, host: false }
    }
    item.seen = Date.now()
    return { status: 202, ticket }
  }

  const name = typeof data.name === 'string' && data.name.trim().slice(0, 30)
  if (!name) return denied(400, '이름을 입력해 주세요.')
  const context = await joinContext(roomId, hash)
  const host = !!context.owner && context.owner === context.userId
  if (!host && context.passwordHash) {
    const status = await checkRoomPassword(data.password, context.passwordHash, req.socket.remoteAddress)
    if (status === 429) return denied(429, '시도 횟수가 많아요. 1분 후 다시 시도해 주세요.')
    if (status !== 200) return denied(401, data.password ? '비밀번호가 맞지 않아요.' : '회의실 비밀번호를 입력해 주세요.')
    const latest = await joinContext(roomId, hash)
    if (latest.passwordHash !== context.passwordHash || latest.approval !== context.approval) return expired()
  }
  if (!host && context.approval) {
    if (requests.size >= 500 || waiting(roomId).length >= 30) return denied(429, '대기 인원이 많아요. 잠시 후 다시 시도해 주세요.')
    const ticket = randomUUID()
    requests.set(ticket, {
      id: randomUUID(), roomId, name, avatar: data.avatar, hash, userId: context.userId,
      passwordHash: context.passwordHash, seen: Date.now(), expires: Date.now() + lifetime,
    })
    notify(roomId)
    return { status: 202, ticket }
  }
  return { context, name, avatar: data.avatar, host }
}
