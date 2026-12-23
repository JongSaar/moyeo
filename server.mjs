import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createTranscript, serveTranscript } from './transcripts.mjs'
import { gameSnapshot, removeGamePlayer, removeLadderPlayer, updateGame } from './games.mjs'
import { validAvatar } from './public/profile-options.js'
import { admission, waiting, decide, clearWaiting, expireWaiting } from './admission.mjs'
import { enter, depart, joinContext } from './meetings.mjs'
import { serveAuth, sessionHash } from './auth.mjs'
import { invitation, updatePhoto, withdraw } from './photos.mjs'

const files = new Map(await Promise.all([
  ['/', 'index.html', 'text/html'],
  ['/profile-options.js', 'profile-options.js', 'text/javascript'],
  ['/host.js', 'host.js', 'text/javascript'],
  ['/rooms.js', 'rooms.js', 'text/javascript'],
  ['/profile.js', 'profile.js', 'text/javascript'],
  ['/auth.js', 'auth.js', 'text/javascript'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/recording.js', 'recording.js', 'text/javascript'],
  ['/photos.js', 'photos.js', 'text/javascript'],
  ['/games.js', 'games.js', 'text/javascript'],
  ['/background.js', 'background.js', 'text/javascript'],
  ['/face-worker.js', 'face-worker.js', 'text/javascript'],
  ...['studio', 'forest', 'loft'].map(name => ['/backgrounds/' + name + '.jpg', 'backgrounds/' + name + '.jpg', 'image/jpeg']),
  ['/style.css', 'style.css', 'text/css'],
].map(async ([path, name, type]) => [
  path, [await readFile(new URL('./public/' + name, import.meta.url)), type],
])))
const rooms = new Map()
const roomGames = new WeakMap()
const roomLimit = 30
const iceServers = JSON.parse(process.env.ICE_SERVERS || '[{"urls":"stun:stun.l.google.com:19302"}]')

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

function send(member, value) {
  if (member.queue.length >= 256) {
    member.overflow = true
    return
  }
  member.queue.push(value)
}

function broadcast(room, value, exclude) {
  for (const member of room.values()) {
    if (member.id !== exclude) send(member, value)
  }
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 65536) throw new Error('Body too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

function notifyHosts(roomId) {
  const room = rooms.get(roomId)
  if (!room) return
  const count = waiting(roomId).length
  for (const member of room.values()) {
    if (member.profile.host) send(member, { type: 'waiting', count })
  }
}

const dismissed = new Map()
function dismiss(roomId, room, member, reason) {
  dismissed.set(member.token, { reason, until: Date.now() + 60000 })
  return removeMember(roomId, room, member.id)
}

function removeMember(roomId, room, id) {
  const recording = room.get(id)?.profile.recording
  withdraw(room, id, broadcast)
  room.delete(id)
  const games = roomGames.get(room)
  const ladderChanged = removeLadderPlayer(games?.ladder, id)
  const yutChanged = games?.yut?.winner === null && games.yut.sides.some(side => side.members.includes(id))
  if (yutChanged) {
    games.yut = removeGamePlayer(games.yut, id)
  }
  if (ladderChanged || yutChanged) {
    broadcast(room, { type: 'games', games: gameSnapshot(games) })
  }
  if (recording) broadcast(room, { type: 'recording', recorder: null })
  broadcast(room, { type: 'leave', id })
  if (!room.size) rooms.delete(roomId)
  return depart(roomId, room, id)
}

setInterval(() => {
  expireWaiting(notifyHosts)
  for (const [token, item] of dismissed) if (Date.now() > item.until) dismissed.delete(token)
  const cutoff = Date.now() - 30000
  for (const [roomId, room] of rooms) {
    for (const member of room.values()) {
      if (member.seen < cutoff || member.overflow) removeMember(roomId, room, member.id)
    }
  }
}, 5000).unref()

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    const file = files.get(url.pathname)
    if (req.method === 'GET' && file) {
      res.writeHead(200, { 'Content-Type': file[1].startsWith('image/') ? file[1] : file[1] + '; charset=utf-8' })
      return res.end(file[0])
    }

    if (url.pathname.startsWith('/api/auth/') && !url.pathname.startsWith('/api/auth/rooms/')) {
      return await serveAuth(req, res, url.pathname.slice('/api/auth/'.length), readJson, json)
    }
    if (url.pathname === '/api/transcripts') return await serveTranscript(req, res, json)
    const creating = url.pathname === '/api/auth/rooms/new'
    const roomId = creating ? randomUUID() : /^\/api\/(?:auth\/)?rooms\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(url.pathname)?.[1]
    if (!roomId) return json(res, 404, { error: '페이지를 찾을 수 없습니다.' })

    if (req.method !== 'POST') return json(res, 405, { error: '지원하지 않는 요청입니다.' })
    const data = await readJson(req)
    if (creating && (data?.type !== 'join' || data.ticket)) return json(res, 400, { error: '잘못된 개설 요청입니다.' })
    if (data?.type === 'join') {
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
        return json(res, 403, { error: '같은 사이트에서 입장해 주세요.' })
      }
      const access = await admission(req, roomId, data, notifyHosts).catch(err => {
        console.error('회의실 설정 조회 실패', err.code)
        return { status: 503, error: '회의실 설정을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.' }
      })
      if (access.status) return json(res, access.status, access)
      const { context, name, host } = access
      if (creating && !context.userId) {
        return json(res, 401, { code: 'login_required', error: '새 회의를 시작하려면 로그인해 주세요.' })
      }
      // Only a server-issued creation request can open a new temporary room.
      // A personal room already exists even when its owner is offline.
      const existing = rooms.get(roomId)
      if (!creating && !existing && !context.personal && !(context.userId && context.known)) {
        return json(res, 404, { error: '종료된 회의이거나 유효하지 않은 초대 링크예요.' })
      }
      const room = existing || new Map()
      const previous = room.get(data.previous?.id)
      if (previous && previous.token === data.previous.token) {
        removeMember(roomId, room, previous.id)
      }
      if (room.size >= roomLimit) return json(res, 409, { error: '회의가 가득 찼습니다.' })
      const id = randomUUID()
      const token = randomUUID()
      const profile = { id, name, host, video: false, audio: false, sharing: false }
      const avatar = validAvatar(access.avatar) ? access.avatar : null
      const peers = [...room.values()].map(member => ({ ...member.profile, avatar: member.avatar }))
      rooms.set(roomId, room)
      const member = { id, token, profile, avatar, queue: [], seen: Date.now() }
      room.set(id, member)
      broadcast(room, { type: 'join', profile: { ...profile, avatar } }, id)
      const recorded = await enter(roomId, room, member, context.userId)
      return json(res, 200, { type: 'welcome', id, token, roomId, roomName: context.roomName,
        host, waiting: host ? waiting(roomId).length : undefined, recorded: !!recorded, iceServers, peers, booth: invitation(room), games: gameSnapshot(roomGames.get(room) ?? {}) })
    }

    const room = rooms.get(roomId)
    const member = room?.get(data?.id)
    if (!member || member.token !== data.token || member.overflow) {
      const removed = dismissed.get(data?.token)
      if (removed) return json(res, 410, { error: removed.reason })
      return json(res, 403, { error: '연결이 만료됐어요. 다시 입장해 주세요.' })
    }
    member.seen = Date.now()
    const { id, profile } = member
    switch (data.type) {
      case 'manage': {
        const forbidden = () => json(res, 403, { error: '회의실 소유자로 로그인해 주세요.' })
        if (!profile.host || !sessionHash(req)) return forbidden()
        const context = await joinContext(roomId, sessionHash(req)).catch(() => null)
        if (!context?.owner || context.userId !== context.owner || room.get(id) !== member) return forbidden()
        switch (data.action) {
          case 'list':
            return json(res, 200, { waiting: waiting(roomId) })
          case 'approve':
          case 'reject':
            if (!decide(roomId, data.target, data.action)) return json(res, 409, { error: '이미 처리된 요청이에요.' })
            notifyHosts(roomId)
            break
          case 'kick': {
            const target = room.get(data.target)
            if (!target || target.profile.host) return json(res, 409, { error: '내보낼 수 없는 참가자예요.' })
            await dismiss(roomId, room, target, '방장이 회원님을 내보냈어요.')
            break
          }
          case 'end':
            clearWaiting(roomId)
            await Promise.all([...room.values()].map(peer => dismiss(roomId, room, peer, '방장이 회의를 종료했어요.')))
            break
          default:
            return json(res, 400, { error: '지원하지 않는 방장 요청입니다.' })
        }
        break
      }
      case 'photo': {
        const error = updatePhoto(room, member, data, broadcast)
        if (error) return json(res, 409, { error })
        break
      }
      case 'poll':
        res.setHeader('X-Room-Time', Date.now())
        return json(res, 200, member.queue.splice(0))
      case 'leave':
        await removeMember(roomId, room, id)
        break
      case 'game': {
        const games = roomGames.get(room) ?? {}
        const error = updateGame(room, games, member, data)
        if (error) return json(res, 409, { error })
        roomGames.set(room, games)
        broadcast(room, { type: 'games', games: gameSnapshot(games) })
        break
      }
      case 'recording': {
        if (data.active === true) {
          if ([...room.values()].some(peer => peer.profile.recording)) {
            return json(res, 409, { error: '이미 참가자가 녹음 중입니다.' })
          }
          profile.recording = true
          broadcast(room, { type: 'recording', recorder: profile })
          return json(res, 200, { transcriptToken: createTranscript() })
        }
        if (profile.recording) {
          profile.recording = false
          broadcast(room, { type: 'recording', recorder: null })
        }
        break
      }
      case 'signal': {
        const target = room.get(data.to)
        if (target && target !== member) {
          send(target, { type: 'signal', from: id, description: data.description, candidate: data.candidate })
        }
        break
      }
      case 'chat': {
        const message = typeof data.text === 'string' && data.text.trim().slice(0, 1000)
        if (message) broadcast(room, { type: 'chat', id, name: profile.name, text: message, time: Date.now() })
        break
      }
      case 'state':
        for (const key of ['video', 'audio', 'sharing']) profile[key] = data[key] === true
        if (!profile.video || profile.sharing) withdraw(room, id, broadcast)
        broadcast(room, { type: 'state', profile }, id)
        break
      default:
        return json(res, 400, { error: '지원하지 않는 메시지입니다.' })
    }
    res.writeHead(204).end()
  } catch {
    if (!res.headersSent) json(res, 400, { error: '요청을 처리하지 못했습니다.' })
    else res.end()
  }
})

const host = process.env.HOST || '127.0.0.1'
server.listen(Number(process.env.PORT || 8787), host, () => {
  console.log('모여 · http://' + host + ':' + server.address().port)
})
