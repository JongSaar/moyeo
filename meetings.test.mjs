import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import pg from 'pg'
import { adminDB } from './db/config.mjs'

test('고정 회의실 설정, 참여 기록, 입장 승인과 방장 권한', {
  skip: process.env.TEST_AUTH_DB !== '1', timeout: 30000,
}, async t => {
  const db = new pg.Client(adminDB)
  await db.connect()
  const emails = [randomUUID() + '@example.test', randomUUID() + '@example.test']
  let temporary
  t.after(async () => {
    try {
      await db.query('DELETE FROM rooms WHERE id=$1 OR owner_id IN (SELECT id FROM users WHERE email=ANY($2))', [temporary, emails])
      await db.query('DELETE FROM users WHERE email=ANY($1)', [emails])
    } finally { await db.end() }
  })
  const server = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, HOST: '127.0.0.1', PORT: '0' } })
  t.after(() => server.kill())
  const [line] = await once(server.stdout, 'data')
  const base = line.toString().trim().split(' ').pop() + '/api/auth/'
  async function post(path, cookie = '', data = {}, status = 200) {
    const response = await fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(data),
    })
    assert.equal(response.status, status)
    if (status === 204) return
    if (path === 'register') return response.headers.get('set-cookie').split(';')[0]
    return response.json()
  }
  const [a, b] = await Promise.all(emails.map(email => post('register', '', {
    email, displayName: '테스트', password: randomUUID(),
  }, 201)))
  await post('room', '', {}, 401)
  await post('history', '', {}, 401)
  const [{ room }, other] = await Promise.all([post('room', a), post('room', a)])
  assert.equal(room.id, other.room.id)
  assert.notEqual((await post('room', b)).room.id, room.id)
  await post('room', a, { name: ' ' }, 400)
  await post('room', b, { name: '다른 계정', email: emails[0] }, 401)
  await post('history', b, { email: emails[0] }, 401)
  const renamed = await post('room', a, { name: '월요 모임' })
  assert.deepEqual(renamed.room, { id: room.id, name: '월요 모임', protected: false, approval: false })
  const join = (cookie, name, id = room.id) => post('rooms/' + id, cookie, { type: 'join', name })
  const leave = ({ id, token }, roomId = room.id) => post('rooms/' + roomId, '', { type: 'leave', id, token }, 204)
  const guest = await join('', '손님')
  assert.equal(guest.recorded, false)
  assert.equal(guest.roomName, '월요 모임')
  const [first, second] = await Promise.all([join(a, '주인'), join(b, '친구')])
  assert.equal(first.recorded, true)
  assert.equal(second.recorded, true)
  assert.equal((await post('history', a)).items[0].active, true)
  await leave(first)
  await leave(second)
  const rounds = async () => (await db.query('SELECT ended_at FROM meetings WHERE room_id=$1', [room.id])).rows
  assert.deepEqual(await rounds(), [{ ended_at: null }])
  await leave(guest)
  await leave(await join(a, '주인'))
  const meetings = await rounds()
  assert.equal(meetings.length, 2)
  assert.ok(meetings.every(row => row.ended_at))
  const history = await post('history', b, { userId: first.id })
  assert.equal(history.items.length, 1)
  assert.equal(history.items[0].displayName, '친구')
  assert.ok(history.items[0].leftAt)
  assert.equal(history.items[0].active, false)
  const create = { type: 'join', name: '일반' }
  await post('rooms/' + randomUUID(), '', create, 404)
  await post('rooms/' + randomUUID(), a, create, 404)
  await post('rooms/new', '', { ...create, userId: first.id, host: true }, 401)
  const created = await post('rooms/new', a, create)
  temporary = created.roomId
  assert.ok(temporary)
  assert.equal(created.recorded, true)
  const invited = await join('', '초대 손님', temporary)
  assert.equal(invited.recorded, false)
  assert.equal(invited.host, false)
  assert.equal(invited.peers[0].id, created.id)
  await leave(created, temporary)
  await leave(invited, temporary)
  await post('rooms/' + temporary, '', create, 404)
  const mine = await post('history', a)
  assert.equal(mine.items.length, 3)
  assert.equal(mine.items[0].roomId, temporary)
  assert.equal(mine.items[0].personal, false)
  assert.equal((await post('history', a, { offset: 2 })).items.length, 1)
  const password = randomUUID()
  const path = 'rooms/' + room.id
  const access = (cookie, data, status) => post(path, cookie, { type: 'join', name: '손님', ...data }, status)
  const manage = (member, cookie, action, target, status = 204) =>
    post(path, cookie, { type: 'manage', id: member.id, token: member.token, action, target }, status)
  await post('room', a, { password: 'bad' }, 400)
  const locked = await post('room', a, { password, approval: true })
  assert.deepEqual(locked.room, { ...renamed.room, protected: true, approval: true })
  await access('', {}, 401)
  await access(b, { password: 'incorrect' }, 401)
  const owner = await join(a, '방장')
  assert.equal(owner.host, true)
  await manage(owner, b, 'end', null, 403)
  await manage(owner, '', 'list', null, 403)
  const pending = await access('', { password }, 202)
  assert.equal(pending.peers, undefined)
  const queue = await manage(owner, a, 'list', null, 200)
  assert.equal(queue.waiting.length, 1)
  assert.notEqual(queue.waiting[0].id, pending.ticket)
  await manage(owner, a, 'reject', queue.waiting[0].id)
  await access('', pending, 403)
  const next = await access(b, { password }, 202)
  const list = await manage(owner, a, 'list', null, 200)
  await manage(owner, a, 'approve', list.waiting[0].id)
  await access('', next, 410)
  const approved = await access(b, { ticket: next.ticket, name: '다른 이름' }, 200)
  assert.equal(approved.host, false)
  await access(b, next, 410)
  await manage(approved, b, 'end', null, 403)
  await manage(owner, a, 'kick', approved.id)
  await post(path, b, { type: 'poll', id: approved.id, token: approved.token }, 410)
  const cancelled = await access('', { password }, 202)
  await access('', { ticket: cancelled.ticket, cancel: true }, 200)
  assert.equal((await manage(owner, a, 'list', null, 200)).waiting.length, 0)
  await post('room', a, { approval: false })
  await access('', {}, 401)
  const last = await access('', { password }, 200)
  await post('room', a, { approval: true })
  const outstanding = await access('', { password }, 202)
  await manage(owner, a, 'end')
  await access('', outstanding, 410)
  await post(path, '', { type: 'poll', id: last.id, token: last.token }, 410)
  await post('room', a, { password: null, approval: true })
  const noPassword = await access('', {}, 202)
  await access('', { ticket: noPassword.ticket, cancel: true }, 200)
  await post('room', a, { approval: false })
  await leave(await join('', '다시 입장'))
})
