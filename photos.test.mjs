import test from 'node:test'
import assert from 'node:assert/strict'
import { invitation, updatePhoto, withdraw } from './photos.mjs'

function setup() {
  const room = new Map()
  const events = []
  const broadcast = (_, event) => events.push(event)
  const send = (id, action, round = null, profile = { video: true }) =>
    updatePhoto(room, { id, profile }, { action, round }, broadcast)
  return { events, send, current: () => invitation(room), leave: id => withdraw(room, id, broadcast) }
}

test('카메라가 꺼져 있거나 화면을 공유하면 참여할 수 없다', () => {
  const { send, current } = setup()
  assert.ok(send('a', 'join', null, { video: false }))
  assert.ok(send('a', 'join', null, { video: true, sharing: true }))
  assert.equal(current(), null)
})

test('동의한 참가자만 포함하고 개설자만 촬영을 시작한다', () => {
  const { send, events, current, leave } = setup()
  send('a', 'join')
  const { round } = current()
  send('b', 'join', round)
  send('b', 'join', round)
  assert.ok(send('b', 'start', round))
  assert.equal(send('a', 'start', round), undefined)
  assert.deepEqual(events.at(-1).booth.ids, ['a', 'b'])
  assert.ok(send('c', 'join', round))
  leave('c')
  assert.ok(events.at(-1).booth.start)
  leave('b')
  assert.equal(events.at(-1).result, 'cancelled')
})

test('대기 중 동의 철회 및 지난 촬영의 요청을 처리한다', () => {
  const { send, current, leave } = setup()
  send('a', 'join')
  const { round } = current()
  send('b', 'join', round)
  send('b', 'withdraw', round)
  assert.deepEqual(current().ids, ['a'])
  leave('a')
  send('a', 'join')
  assert.ok(send('b', 'join', round))
  assert.ok(send('a', 'start', round))
  assert.deepEqual(current().ids, ['a'])
  leave('a')
})
