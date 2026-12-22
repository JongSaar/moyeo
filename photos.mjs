import { randomUUID } from 'node:crypto'

const booths = new WeakMap()
const timers = new WeakMap()

export function invitation(room) {
  const booth = booths.get(room)
  return booth?.start ? null : booth ?? null
}

function publish(room, booth, broadcast, result) {
  clearTimeout(timers.get(room))
  if (booth) {
    booths.set(room, booth)
    const delay = booth.start ? 14500 : 120000
    const timer = setTimeout(() => {
      publish(room, null, broadcast, booth.start ? 'done' : 'expired')
    }, delay).unref()
    timers.set(room, timer)
  } else {
    timers.delete(room)
    booths.delete(room)
  }
  broadcast(room, { type: 'photo', booth, result })
}

export function withdraw(room, id, broadcast) {
  const booth = booths.get(room)
  if (!booth?.ids.includes(id)) return
  if (booth.host === id || booth.start) {
    publish(room, null, broadcast, 'cancelled')
  } else {
    publish(room, { ...booth, ids: booth.ids.filter(other => other !== id) }, broadcast)
  }
}

export function updatePhoto(room, { id, profile }, { action, round }, broadcast) {
  const booth = booths.get(room)
  if ((booth?.round ?? null) !== round) return '촬영 상태가 바뀌었습니다. 다시 확인해 주세요.'
  if (action === 'withdraw') {
    withdraw(room, id, broadcast)
    return
  }
  if (!profile.video || profile.sharing) return '화면 공유를 중지하고 카메라를 켜 주세요.'
  if (booth?.start) return '이미 촬영 중입니다.'
  if (action === 'join') {
    if (!booth) publish(room, { round: randomUUID(), host: id, ids: [id] }, broadcast)
    else if (!booth.ids.includes(id)) publish(room, { ...booth, ids: [...booth.ids, id] }, broadcast)
  } else if (action === 'start' && booth?.host === id) {
    publish(room, { ...booth, start: Date.now() + 1200 }, broadcast)
  } else return '촬영을 시작한 사람만 진행할 수 있습니다.'
}
