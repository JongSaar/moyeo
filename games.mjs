import { randomInt, randomUUID } from 'node:crypto'

const outer = Array.from({ length: 20 }, (_, index) => index)
const routes = [
  [...outer, 0],
  [...outer.slice(0, 6), 20, 21, 22, 23, 24, ...outer.slice(15), 0],
  [...outer.slice(0, 11), 25, 26, 22, 27, 28, 0],
]
const yutNames = ['모', '도', '개', '걸', '윷']
const invalid = '현재 진행 상태에서 할 수 없는 동작입니다.'

function ladderText(values, limit) {
  return Array.isArray(values) ? values.map(value =>
    typeof value === 'string' ? value.trim().slice(0, limit) : '') : []
}

function makeLadder(players, results) {
  if (players.length < 2 || players.length > 30 || results.length !== players.length ||
      players.some(value => !value) || results.some(value => !value)) {
    return '이름과 결과를 2~30칸 모두 입력해 주세요.'
  }
  const rows = Array.from({ length: 12 }, () => {
    const bridges = []
    for (let column = 0; column < players.length - 1; column++) {
      if (randomInt(3) !== 0) continue
      bridges.push(column)
      column++
    }
    return bridges
  })
  const destinations = players.map((_, start) => rows.reduce((column, bridges) => {
    if (bridges.includes(column)) return column + 1
    return bridges.includes(column - 1) ? column - 1 : column
  }, start))
  return { id: randomUUID(), kind: 'ladder', players, rows, results, destinations }
}

function updateLadder(room, games, member, data) {
  const draft = games.ladder?.draft ? games.ladder : null
  if (data.action === 'populate') {
    const entries = [...room.values()].map(({ id, profile }) => ({ id, name: profile.name }))
    if (draft) {
      const order = new Map(draft.entries.map(({ id }, index) => [id, index]))
      entries.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || 0)
      if (entries.length === draft.entries.length && entries.every(({ id }, index) => id === draft.entries[index].id)) return
      draft.entries = entries
      draft.version++
      return
    }
    games.ladder = { id: randomUUID(), kind: 'ladder', draft: true, version: 0, entries, swaps: [] }
    return
  }
  if (data.action === 'start') {
    const players = ladderText(data.names, 30)
    if ((data.gameId || draft) && (!draft || draft.id !== data.gameId || draft.version !== data.version ||
        draft.swaps.length || players.length !== draft.entries.length)) return '교환 요청을 처리하고 현재 순서를 확인해 주세요.'
    const game = makeLadder(players, ladderText(data.results, 60))
    if (typeof game === 'string') return game
    games.ladder = game
    return
  }
  if (!draft || draft.id !== data.gameId || draft.version !== data.version) return invalid
  const { entries, swaps } = draft
  if (data.action === 'swap-request') {
    const { target } = data
    if (target === member.id || !room.has(target) || !entries.some(entry => entry.id === target) ||
        !entries.some(entry => entry.id === member.id) ||
        swaps.some(({ from, to }) => [from, to].some(id => id === target || id === member.id))) {
      return '이미 교환을 요청했거나 교환할 수 없는 참가자입니다.'
    }
    swaps.push({ id: randomUUID(), from: member.id, to: target })
  } else {
    const index = swaps.findIndex(swap => swap.id === data.swapId)
    const swap = swaps[index]
    if (!swap) return invalid
    if (data.action === 'swap-accept' && swap.to === member.id) {
      const from = entries.findIndex(entry => entry.id === swap.from)
      const to = entries.findIndex(entry => entry.id === swap.to)
      const first = entries[from]
      entries[from] = entries[to]
      entries[to] = first
    } else if (!(data.action === 'swap-decline' && swap.to === member.id) &&
               !(data.action === 'swap-cancel' && swap.from === member.id)) return invalid
    swaps.splice(index, 1)
  }
  draft.version++
}

function makeYut(room, data) {
  const ids = [...new Set(Array.isArray(data.players) ? data.players : [])]
  if (ids.length < 2 || ids.length > (data.teams ? 30 : 4) || ids.some(id => !room.has(id))) {
    return '개인전은 2~4명, 팀전은 2~30명을 선택해 주세요.'
  }
  const groups = data.teams ? [ids.filter((_, i) => i % 2 === 0), ids.filter((_, i) => i % 2 === 1)] : ids.map(id => [id])
  const sides = groups.map((members, i) => ({
    name: data.teams ? `${i + 1}팀` : room.get(members[0]).profile.name,
    members,
    names: members.map(id => room.get(id).profile.name),
    pieces: Array.from({ length: 4 }, () => ({ route: 0, step: -1 })),
  }))
  return { id: randomUUID(), kind: 'yut', sides, turn: 0, version: 0, throws: 1, pending: [], last: '', winner: null }
}

function position(piece) {
  return routes[piece.route][piece.step]
}

function advance(piece, distance) {
  let { route, step } = piece
  if (route === 0 && (step === 5 || step === 10)) route = step === 5 ? 1 : 2
  if (position(piece) === 22 && route === 1) {
    route = 2
    step = routes[route].indexOf(22)
  }
  return { route, step: step === -1 ? distance : Math.min(step + distance, routes[route].length) }
}

function onBoard(piece) {
  return piece.step >= 0 && position(piece) !== undefined
}

function nextTurn(game) {
  game.turn = (game.turn + 1) % game.sides.length
  game.throws = 1
}

function move(game, side, index, roll) {
  const piece = side.pieces[index]
  if (!Number.isInteger(index) || !piece || (piece.step !== -1 && !onBoard(piece)) || !Number.isInteger(roll) ||
      roll < 0 || roll >= game.pending.length) return false
  const distance = game.pending.splice(roll, 1)[0]
  const start = position(piece)
  const destination = advance(piece, distance)
  for (const [i, current] of side.pieces.entries()) {
    if (i === index || (onBoard(current) && position(current) === start)) side.pieces[i] = { ...destination }
  }
  if (onBoard(destination)) {
    let captured = false
    for (const other of game.sides) {
      if (other === side) continue
      for (const target of other.pieces) {
        if (onBoard(target) && position(target) === position(destination)) {
          Object.assign(target, { route: 0, step: -1 })
          captured = true
        }
      }
    }
    if (captured) game.throws++
  }
  if (side.pieces.every(current => current.step !== -1 && !onBoard(current))) game.winner = game.turn
  return true
}

export function updateGame(room, games, member, data) {
  const { kind, action } = data
  if (kind === 'ladder') return updateLadder(room, games, member, data)
  if (kind !== 'yut') return invalid
  if (action === 'start') {
    if (games.yut && games.yut.winner === null) return '진행 중인 윷놀이가 있습니다.'
    const game = makeYut(room, data)
    if (typeof game === 'string') return game
    games[kind] = game
    return
  }
  const game = games.yut
  if (!game || game.id !== data.gameId || game.version !== data.version ||
      game.winner !== null) return invalid
  const side = game.sides[game.turn]
  if (!side.members.includes(member.id)) return '현재 차례의 참가자만 진행할 수 있습니다.'
  if (action === 'throw' && game.throws && game.pending.length < 8) {
    const flats = Array.from({ length: 4 }, () => randomInt(2)).reduce((sum, side) => sum + side, 0)
    game.pending.push(flats || 5)
    game.last = yutNames[flats]
    if (flats !== 0 && flats !== 4) game.throws--
  } else if (action !== 'move' || !move(game, side, data.piece, data.roll)) {
    return invalid
  }
  if (!game.pending.length && !game.throws && game.winner === null) nextTurn(game)
  game.version++
}

export function removeLadderPlayer(draft, id) {
  if (!draft?.draft || !draft.entries.some(entry => entry.id === id)) return false
  draft.entries = draft.entries.filter(entry => entry.id !== id)
  draft.swaps = draft.swaps.filter(swap => swap.from !== id && swap.to !== id)
  draft.version++
  return true
}

export function gameSnapshot(games) {
  const snapshot = structuredClone(games)
  for (const side of snapshot.yut?.sides ?? []) {
    side.pieces = side.pieces.map(piece => piece.step === -1 ? 'waiting' : position(piece) ?? 'finished')
  }
  return snapshot
}

export function removeGamePlayer(game, id) {
  if (!game || game.winner !== null) return game
  const side = game.sides.find(side => side.members.includes(id))
  if (!side) return game
  const index = side.members.indexOf(id)
  side.members.splice(index, 1)
  side.names.splice(index, 1)
  if (!side.members.length) return null
  game.version++
  return game
}
