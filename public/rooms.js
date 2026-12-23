const $ = id => document.getElementById(id)
const link = id => new URL('/?room=' + id, location.origin).href
const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
const time = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'short' })

function historyRow(item) {
  const row = document.createElement('li')
  const title = document.createElement('a')
  title.href = link(item.roomId)
  title.textContent = (item.personal ? item.name : '화상회의 · ' + item.roomId.slice(0, 8)) + ' ↗'
  const duration = document.createElement('span')
  const start = new Date(item.joinedAt)
  if (item.leftAt) {
    const minutes = Math.floor((new Date(item.leftAt) - start) / 60000)
    duration.textContent = minutes ? (minutes >= 60 ? Math.floor(minutes / 60) + '시간 ' : '') +
      minutes % 60 + '분' : '1분 미만'
  } else {
    duration.textContent = item.active ? '참여 중' : '종료 시간 미확인'
  }
  const detail = document.createElement('small')
  const end = item.leftAt && new Date(item.leftAt)
  const format = end && start.toDateString() === end.toDateString() ? time : date
  detail.textContent = date.format(start) + (end ? ' – ' + format.format(end) : '') + ' · ' + item.displayName
  row.append(title, duration, detail)
  return row
}

export function setupRooms(api, notice) {
  const info = $('room-info')
  const form = $('room-form')
  const entry = $('room-enter')
  const list = $('history-list')
  const more = $('history-more')
  let room, email, version = 0, pageVersion = 0

  const secure = $('room-secure')
  const password = $('room-password')
  function passwordMode() {
    password.hidden = !secure.checked
    password.required = secure.checked && !room?.protected
    password.placeholder = room?.protected ? '변경할 때만 입력하세요' : '비밀번호 6~128자'
    if (!secure.checked) password.value = ''
  }
  secure.onchange = passwordMode

  function editing(on) {
    password.value = ''
    form.hidden = !on
    $('room-actions').hidden = $('room-edit').hidden = on || !room
    $('room-link').hidden = true
    const rules = [room?.protected && '비밀번호', room?.approval && '방장 승인'].filter(Boolean)
    info.textContent = on ? '' : (rules.length ? rules.join(' · ') + ' 필요' : '링크가 있으면 누구나 입장할 수 있어요.') +
      ' · 내 참여 기록은 마이페이지에 저장돼요.'
    if (on) {
      secure.checked = room.protected
      $('room-approval').checked = room.approval
      passwordMode()
      $('room-name').value = room.name
      $('room-name').select()
    }
  }

  async function loadRoom(data = {}) {
    const current = ++version
    $('room-retry').hidden = true
    info.textContent = '회의실을 준비하고 있어요…'
    for (const input of form.elements) input.disabled = true
    try {
      const result = await api('room', { ...data, email })
      if (current !== version) return
      room = result.room
      $('personal-title').textContent = room.name
      entry.dataset.room = room.id
      $('room-link').value = link(room.id)
      editing(false)
      if (data.name) notice('회의실 설정을 저장했어요.')
    } catch (err) {
      if (current !== version) return
      info.textContent = err.message
      $('room-retry').hidden = !!room
    } finally {
      if (current === version) for (const input of form.elements) input.disabled = false
    }
  }

  $('room-edit').onclick = () => editing(true)
  $('room-cancel').onclick = () => editing(false)
  $('room-retry').onclick = () => loadRoom()
  form.onsubmit = event => {
    event.preventDefault()
    loadRoom({ name: $('room-name').value, approval: $('room-approval').checked,
      password: secure.checked ? password.value || undefined : null })
  }
  $('room-copy').onclick = async () => {
    const input = $('room-link')
    try {
      await navigator.clipboard.writeText(input.value)
      notice('고정 회의실 링크를 복사했어요.')
    } catch {
      input.hidden = false
      input.select()
    }
  }

  async function loadHistory() {
    const current = ++pageVersion
    const status = $('history-status')
    more.hidden = true
    status.textContent = '기록을 불러오고 있어요…'
    try {
      const result = await api('history', { email, offset: list.childElementCount })
      if (current !== pageVersion) return
      list.append(...result.items.map(historyRow))
      more.textContent = '더 보기'
      more.hidden = !result.more
      status.textContent = list.childElementCount ? '' : '아직 참여한 회의가 없어요.'
    } catch (err) {
      if (current !== pageVersion) return
      status.textContent = err.message
      more.hidden = false
      more.textContent = '다시 불러오기'
    }
  }

  function tab(history) {
    pageVersion++
    $('profile-form').hidden = history
    $('history-panel').hidden = !history
    $('show-history').setAttribute('aria-pressed', history)
    $('show-settings').setAttribute('aria-pressed', !history)
    list.replaceChildren()
    if (history) loadHistory()
  }
  more.onclick = loadHistory
  $('show-settings').onclick = () => tab(false)
  $('show-history').onclick = () => tab(true)
  $('profile').addEventListener('close', () => tab(false))

  return {
    account(user) {
      email = user?.email
      version++
      room = null
      delete entry.dataset.room
      $('personal-title').textContent = '내 고정 회의실'
      $('room-link').value = $('room-name').value = ''
      $('personal-room').hidden = !user
      editing(false)
      if (user) loadRoom()
    },
  }
}
