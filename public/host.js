const $ = id => document.getElementById(id)

export function setupHost(current, request, leave) {
  const panel = $('host-panel')
  const toggle = $('host-toggle')
  const gate = $('gate')
  const input = $('gate-password')
  let count = 0, revision = 0

  function prompt(message, waiting = false) {
    $('gate-title').textContent = waiting ? '방장 승인 대기 중' : '회의실 입장'
    $('gate-info').textContent = message
    input.value = ''
    $('gate-submit').disabled = false
    input.disabled = input.hidden = $('gate-submit').hidden = waiting
    if (!gate.open) gate.showModal()
    if (!waiting) input.focus()
  }
  $('gate-form').onsubmit = event => {
    event.preventDefault()
    const session = current()
    if (!session?.retry) return
    $('gate-submit').disabled = true
    session.password = input.value
    input.value = ''
    session.retry()
  }
  $('gate-cancel').onclick = () => gate.close()
  gate.onclose = () => {
    input.value = ''
    if (current() && !current().token) leave()
  }

  function password(session, message) {
    prompt(message)
    return new Promise(resolve => { session.retry = () => { session.retry = null; resolve() } })
  }

  async function manage(action, target) {
    const session = current()
    const response = await request(session, { type: 'manage', action, target })
    if (!response.ok) throw new Error((await response.json()).error)
    return response.status === 204 ? null : response.json()
  }
  async function act(action, target) {
    const session = current()
    $('host-error').textContent = ''
    try {
      await manage(action, target)
      if (session !== current()) return
      if (action === 'end') leave()
      else refresh()
    } catch (err) {
      if (session === current()) $('host-error').textContent = err.message
    }
  }

  function row(person, pending) {
    const line = document.createElement('div')
    const label = document.createElement('span')
    label.textContent = person.name + (person.host ? ' · 방장' : '')
    line.append(label)
    for (const [action, text] of pending ? [['approve','승인'],['reject','거절']] : person.host ? [] : [['kick','내보내기']]) {
      const button = document.createElement('button')
      button.textContent = text
      if (action === 'approve') button.className = 'primary'
      button.onclick = () => {
        if (action === 'kick' && !confirm(person.name + ' 님을 내보낼까요? 다시 입장을 요청할 수 있어요.')) return
        act(action, person.id)
      }
      line.append(button)
    }
    return line
  }
  async function refresh(next = count) {
    const session = current()
    toggle.hidden = !session?.host
    if (!session?.host) return
    count = next
    toggle.textContent = count ? '입장 대기 ' + count + '명' : '방장 관리'
    toggle.classList.toggle('primary', count > 0)
    if (!panel.open) return
    $('host-members').replaceChildren(...[...session.gamePlayers.values()].map(person => row(person, false)))
    const stamp = ++revision
    try {
      const { waiting } = await manage('list')
      if (revision !== stamp) return
      $('host-waiting').replaceChildren(...waiting.map(person => row(person, true)))
      if (!waiting.length) $('host-waiting').textContent = '대기 중인 사람이 없어요.'
    } catch (err) {
      if (revision === stamp) $('host-error').textContent = err.message
    }
  }
  toggle.onclick = () => {
    $('host-error').textContent = ''
    $('host-waiting').textContent = '불러오는 중…'
    panel.showModal()
    refresh()
  }
  $('host-close').onclick = () => panel.close()
  $('host-end').onclick = () => {
    if (confirm('모든 참가자의 연결을 끊고 대기 요청도 취소할까요?')) act('end')
  }
  return {
    password, refresh,
    waiting: () => prompt('승인되면 자동으로 입장해요. 최대 5분 동안 기다릴 수 있어요.', true),
    admitted() { gate.close() },
    reset(session) {
      session.retry?.()
      if (session.ticket) request(session, { type: 'join', ticket: session.ticket, cancel: true }, true).catch(() => {})
      revision++
      count = 0
      panel.close()
      gate.close()
      toggle.hidden = true
      $('host-members').replaceChildren()
      $('host-waiting').replaceChildren()
    },
  }
}
