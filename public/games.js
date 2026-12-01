const $ = id => document.getElementById(id)
const colors = ['#dbff79', '#c4b3ff', '#ffb88f', '#88e0f5']
const rolls = ['', '도', '개', '걸', '윷', '모']
const board = [
  [90, 90], [90, 74], [90, 58], [90, 42], [90, 26], [90, 10],
  [74, 10], [58, 10], [42, 10], [26, 10], [10, 10],
  [10, 26], [10, 42], [10, 58], [10, 74], [10, 90],
  [26, 90], [42, 90], [58, 90], [74, 90],
  [77, 23], [64, 36], [50, 50], [36, 64], [23, 77],
  [23, 23], [36, 36], [64, 64], [77, 77],
]

function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

function button(text, click, enabled = true) {
  const node = element('button', text)
  node.type = 'button'
  node.disabled = !enabled
  node.addEventListener('click', click)
  return node
}

function canvas(width, height, label) {
  const node = document.createElement('canvas')
  node.width = width
  node.height = height
  node.setAttribute('role', 'img')
  node.setAttribute('aria-label', label)
  return node
}

function line(context, points, color, width) {
  context.strokeStyle = color
  context.lineWidth = width
  context.beginPath()
  context.moveTo(...points[0])
  for (const point of points.slice(1)) context.lineTo(...point)
  context.stroke()
}

function drawLadder(count, rows, diagram, selected) {
  const context = diagram.getContext('2d')
  const x = column => 60 + column * 120
  const y = row => 4 + row * 16
  context.clearRect(0, 0, diagram.width, diagram.height)
  for (let column = 0; column < count; column++) {
    line(context, [[x(column), y(0)], [x(column), y(12)]], '#343846', 2.5)
  }
  rows.forEach((bridges, row) => {
    for (const column of bridges) {
      const height = y(row) + 8
      line(context, [[x(column), height], [x(column + 1), height]], '#343846', 2.5)
    }
  })
  if (selected === undefined) return
  let column = selected
  const points = [[x(column), y(0)]]
  rows.forEach((bridges, row) => {
    const height = y(row) + 8
    points.push([x(column), height])
    if (bridges.includes(column)) column++
    else if (bridges.includes(column - 1)) column--
    points.push([x(column), height])
  })
  points.push([x(column), y(12)])
  line(context, points, '#6d37bd', 5)
}

function ladderView(game, root, editor, playerId, submit, refresh) {
  const finished = game && !game.draft
  const entries = game?.draft ? game.entries : null
  const count = finished ? game.players.length : entries?.length ?? editor.names.length
  const scroll = document.createElement('div')
  scroll.className = 'ladder-scroll'
  const paper = document.createElement('div')
  paper.className = 'ladder-paper'
  paper.style.setProperty('--columns', count)
  const names = document.createElement('div')
  const results = document.createElement('div')
  names.className = results.className = 'ladder-slots'
  const diagram = canvas(Math.max(1, count) * 120, 200, '사다리 경로')
  const outcome = element('p', finished ? '이름을 눌러 결과 확인' : '위에는 이름, 아래에는 결과를 입력하세요.')
  outcome.className = 'ladder-outcome'
  outcome.setAttribute('role', 'status')
  const draw = index => drawLadder(count, game?.rows ?? [], diagram, index)
  const gameRef = game?.draft ? { gameId: game.id, version: game.version } : {}
  const action = (action, payload) => submit({ action, ...gameRef, ...payload })
  function slot(value, max, caption, key, update) {
    const input = document.createElement('input')
    input.value = value ?? ''
    input.maxLength = max
    input.placeholder = caption
    input.setAttribute('aria-label', caption)
    input.dataset.ladderField = key
    input.addEventListener('input', () => update(input.value))
    return input
  }
  const nameAt = index => entries
    ? editor.labels.get(entries[index].id) ?? entries[index].name
    : editor.names[index]
  for (let index = 0; index < count; index++) {
    if (finished) {
      names.append(button(game.players[index], () => {
        const destination = game.destinations[index]
        draw(index)
        outcome.textContent = game.players[index] + ' → ' + game.results[destination]
        for (const [i, node] of [...names.children].entries()) node.setAttribute('aria-pressed', String(i === index))
        for (const [i, node] of [...results.children].entries()) node.classList.toggle('ladder-match', i === destination)
      }))
      names.lastChild.setAttribute('aria-pressed', 'false')
      results.append(element('span', game.results[index]))
    } else {
      const id = entries?.[index].id
      names.append(slot(nameAt(index), 30, `이름 ${index + 1}`, 'name-' + (id ?? index), value => {
        if (id) editor.labels.set(id, value)
        else editor.names[index] = value
      }))
      results.append(slot(editor.results[index], 60, `결과 ${index + 1}`, 'result-' + index,
        value => { editor.results[index] = value }))
    }
  }
  draw()
  paper.append(names, diagram, results)
  scroll.append(paper)
  const controls = document.createElement('div')
  controls.className = 'game-actions ladder-actions'
  root.append(scroll, outcome, controls)
  if (finished) {
    controls.append(button('새 사다리', () => {
      editor.newGame = true
      editor.names = Array(count).fill('')
      editor.results = []
      editor.labels.clear()
      refresh()
    }))
    return
  }
  controls.append(button('회의 참가자 모두 채우기', () => action('populate')))
  if (!entries) {
    const resize = length => {
      editor.names = Array.from({ length }, (_, index) => editor.names[index] ?? '')
      editor.results.length = Math.min(editor.results.length, length)
      refresh()
    }
    controls.append(button('칸 추가', () => resize(count + 1), count < 30),
      button('마지막 칸 삭제', () => resize(count - 1), count > 2))
  }
  controls.append(button('사다리 시작', () => action('start', {
    names: Array.from({ length: count }, (_, index) => nameAt(index)),
    results: Array.from({ length: count }, (_, index) => editor.results[index] ?? ''),
  }), count >= 2 && !game?.swaps?.length))
  if (!entries?.some(({ id }) => id === playerId)) return
  const swap = game.swaps.find(({ from, to }) => from === playerId || to === playerId)
  const namesById = new Map(entries.map(({ id, name }) => [id, name]))
  const swaps = document.createElement('div')
  swaps.className = 'game-actions ladder-actions'
  root.append(swaps)
  if (swap) {
    const answer = response => action('swap-' + response, { swapId: swap.id })
    if (swap.to === playerId) {
      swaps.append(element('span', namesById.get(swap.from) + '님의 자리 교환 요청'),
        button('수락', () => answer('accept')), button('거절', () => answer('decline')))
    } else {
      swaps.append(element('span', namesById.get(swap.to) + '님의 응답을 기다리는 중'),
        button('요청 취소', () => answer('cancel')))
    }
    return
  }
  const select = document.createElement('select')
  const label = element('label', '자리 교환 대상 ')
  const waiting = new Set(game.swaps.flatMap(({ from, to }) => [from, to]))
  entries.forEach(({ id, name }, index) => {
    if (id === playerId || waiting.has(id)) return
    const option = element('option', `${index + 1}번 · ${name}`)
    option.value = id
    select.append(option)
  })
  if (!select.length) return
  label.append(select)
  swaps.append(label, button('자리 교환 요청', () => action('swap-request', { target: select.value })))
}

function drawBoard(game) {
  const diagram = canvas(400, 400, '윷놀이 말판')
  const context = diagram.getContext('2d')
  const point = index => board[index].map(value => value * 4)
  for (const path of [[0, 5, 10, 15, 0], [5, 15], [10, 0]]) {
    line(context, path.map(point), '#777489', 3)
  }
  for (let i = 0; i < board.length; i++) {
    const [x, y] = point(i)
    context.beginPath()
    const landmark = (i < 20 && i % 5 === 0) || i === 22
    context.arc(x, y, landmark ? 13 : 10, 0, 2 * Math.PI)
    const side = game.sides.findIndex(team => team.pieces.includes(i))
    context.fillStyle = colors[side] ?? '#777489'
    context.fill()
    context.font = '10px system-ui'
    context.textAlign = 'center'
    context.fillStyle = '#111219'
    context.fillText(i + 1, x, y + 3)
  }
  context.fillStyle = '#f4f1f7'
  context.font = '14px system-ui'
  context.textAlign = 'right'
  context.fillText('출발·도착', 380, 388)
  return diagram
}

function yutView(game, root, playerId, send) {
  const side = game.sides[game.turn]
  const canPlay = game.winner === null && side.members.includes(playerId)
  const title = game.winner === null ? `${side.name} 차례` : `${game.sides[game.winner].name} 승리!`
  root.append(element('h3', title), drawBoard(game))
  const summary = document.createElement('ul')
  game.sides.forEach((team, index) => {
    const pieceCount = status => team.pieces.filter(piece => piece === status).length
    const item = element('li', `${team.name} (${team.names.join(', ')}) · 대기 ${pieceCount('waiting')} · 완주 ${pieceCount('finished')}/4`)
    item.style.color = colors[index]
    summary.append(item)
  })
  root.append(summary)
  if (game.winner !== null) return
  if (game.last) root.append(element('p', '최근 결과: ' + game.last))
  const action = (action, payload = {}) => send({ action, ...payload, gameId: game.id, version: game.version })
  root.append(button('윷 던지기', () => action('throw'), canPlay && game.throws > 0 && game.pending.length < 8))
  if (!game.pending.length) return
  const form = document.createElement('div')
  form.className = 'game-actions yut-moves'
  const label = element('label', '사용할 윷 결과 ')
  const select = document.createElement('select')
  game.pending.forEach((distance, index) => {
    const option = element('option', rolls[distance])
    option.value = index
    select.append(option)
  })
  label.append(select)
  form.append(label)
  side.pieces.forEach((piece, index) => {
    const position = typeof piece === 'number' ? `${piece + 1}번 칸` : piece === 'waiting' ? '대기' : '완주'
    form.append(button(`말 ${index + 1} · ${position}`,
      () => action('move', { piece: index, roll: Number(select.value) }), canPlay && piece !== 'finished'))
  })
  root.append(form)
}

export function setupGames(send) {
  let kind = 'ladder'
  let games = {}
  let editor = newLadderEditor()
  let playerId
  let busy = false
  const panel = $('games')
  const status = $('game-status')
  const toggle = $('games-toggle')

  function newLadderEditor() {
    return { names: Array(6).fill(''), results: [], labels: new Map(), newGame: false }
  }

  function updateLayout() {
    $('stage').classList.toggle('game-active', !panel.hidden && Boolean(games[kind]))
  }

  function open(visible) {
    panel.hidden = !visible
    toggle.setAttribute('aria-expanded', String(visible))
    updateLayout()
  }

  async function submit(payload) {
    if (busy) return
    busy = true
    status.textContent = ''
    try {
      await send({ type: 'game', kind, ...payload })
    } catch (error) {
      status.textContent = error.message
    } finally {
      busy = false
    }
  }

  function render() {
    const root = $('game-view')
    const game = games[kind]
    const field = root.contains(document.activeElement) ? document.activeElement : null
    const key = field?.dataset.ladderField
    const selection = key ? [field.selectionStart, field.selectionEnd] : null
    const scrollLeft = root.querySelector('.ladder-scroll')?.scrollLeft ?? 0
    updateLayout()
    root.replaceChildren()
    $('game-form').hidden = kind === 'ladder' || game?.winner === null
    for (const choice of ['ladder', 'yut']) $('game-' + choice).setAttribute('aria-pressed', String(kind === choice))
    if (kind === 'ladder') {
      ladderView(editor.newGame ? null : game, root, editor, playerId, submit, render)
      const scroll = root.querySelector('.ladder-scroll')
      scroll.scrollLeft = scrollLeft
      const restored = key && [...scroll.querySelectorAll('input')].find(input => input.dataset.ladderField === key)
      if (restored) {
        restored.focus({ preventScroll: true })
        restored.setSelectionRange(...selection)
      }
    }
    if (game?.kind === 'yut') yutView(game, root, playerId, submit)
  }

  toggle.addEventListener('click', () => open(panel.hidden))
  for (const choice of ['ladder', 'yut']) {
    $('game-' + choice).addEventListener('click', () => {
      kind = choice
      status.textContent = ''
      render()
    })
  }
  $('game-form').addEventListener('submit', event => {
    event.preventDefault()
    submit({
      action: 'start',
      players: [...$('game-players').querySelectorAll('input:checked')].map(input => input.value),
      teams: $('game-teams').checked,
    })
  })

  render()
  return {
    players(profiles, self) {
      playerId = self
      const list = $('game-players')
      const previous = new Map([...list.querySelectorAll('input')].map(input => [input.value, input.checked]))
      list.replaceChildren()
      for (const profile of profiles) {
        const label = document.createElement('label')
        const input = document.createElement('input')
        input.type = 'checkbox'
        input.value = profile.id
        input.checked = previous.get(profile.id) ?? profiles.length <= 4
        label.append(input, ' ' + profile.name + (profile.id === self ? ' (나)' : ''))
        list.append(label)
      }
    },
    update(snapshot) {
      const latest = ['ladder', 'yut'].find(choice => snapshot[choice] && snapshot[choice].id !== games[choice]?.id)
      const ladderChanged = snapshot.ladder?.id !== games.ladder?.id
      const ladderUpdate = snapshot.ladder?.version !== games.ladder?.version
      const incoming = ladderUpdate && snapshot.ladder?.swaps?.some(swap =>
        swap.to === playerId && !games.ladder?.swaps?.some(previous => previous.id === swap.id))
      const oldGame = games[kind]
      games = snapshot
      if (ladderChanged) {
        editor.newGame = false
        editor.labels.clear()
        if (!snapshot.ladder?.draft) editor.results = []
      }
      if (latest || incoming) {
        kind = incoming ? 'ladder' : latest
        open(true)
      }
      const current = games[kind]
      if (latest || incoming || oldGame?.id !== current?.id || oldGame?.version !== current?.version) render()
    },
    reset() {
      games = {}
      editor = newLadderEditor()
      kind = 'ladder'
      $('game-players').replaceChildren()
      $('game-form').reset()
      status.textContent = ''
      open(false)
      render()
    },
  }
}
