const $ = id => document.getElementById(id)
const poses = ['활짝 웃어요!', '브이 ✌️', '손으로 하트!', '마지막은 자유 포즈!']
const frames = {
  라임: ['#dbff79', '#172218', '✳'],
  벚꽃: ['#ffe2ed', '#853652', '✿'],
  바다: ['#caf1ff', '#134879', '≈'],
  단풍: ['#ffdbaf', '#74391e', '❧'],
  첫눈: ['#232442', '#fafaff', '❄'],
}

// Center-crop each camera to its cell, centering incomplete rows.
function compose(canvas, videos) {
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#101018'
  ctx.fillRect(0, 0, 960, 600)
  const cols = Math.ceil(Math.sqrt(videos.length))
  const rows = Math.ceil(videos.length / cols)
  const w = 960 / cols, h = 600 / rows
  let ready = true
  videos.forEach((video, i) => {
    const row = Math.floor(i / cols)
    const count = Math.min(cols, videos.length - row * cols)
    const x = (i % cols + (cols - count) / 2) * w
    const track = video?.srcObject?.getVideoTracks()[0]
    if (!track || track.muted || track.readyState !== 'live' || video.readyState < 2 ||
        video.matches('.sharing,.audio-only') || !video.videoWidth) {
      ctx.fillStyle = '#c4b3ff'
      ctx.font = 'bold 38px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('◈', x + w / 2, row * h + h / 2)
      ready = false
      return
    }
    const scale = Math.max(w / video.videoWidth, h / video.videoHeight)
    const sw = w / scale, sh = h / scale
    ctx.drawImage(video, (video.videoWidth - sw) / 2, (video.videoHeight - sh) / 2,
      sw, sh, x + 2, row * h + 2, w - 4, h - 4)
  })
  return ready
}

export function setupPhotos(session, request, notice) {
  const dialog = $('booth'), preview = $('photo-preview'), print = $('photo-print')
  let encoding = 0, awaitingJoin = false
  let booth, pending, timer, date, file, frame = '라임', sticker = '없음'
  let shots = [], finished = false, failed = false
  const joined = () => !!booth?.ids.includes(session()?.id)
  const name = id => session()?.gamePlayers?.get(id)?.name || '참가자'
  const error = message => { $('photo-error').textContent = message }

  function decorate() {
    file = null
    const ctx = print.getContext('2d')
    const [paper, ink, symbol] = frames[frame]
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, print.width, print.height)
    shots.forEach((shot, i) => {
      const y = 40 + i * 625
      ctx.drawImage(shot, 40, y)
      if (sticker === '없음') return
      ctx.font = '84px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(sticker, i % 2 ? 100 : 940, y + 95)
    })
    ctx.fillStyle = ink
    ctx.textAlign = 'left'
    ctx.font = 'bold 54px sans-serif'
    ctx.fillText($('photo-title').value.trim() || '우리의 오늘', 44, 2593, 640)
    ctx.font = '32px monospace'
    ctx.fillText(date, 46, 2647)
    ctx.textAlign = 'right'
    ctx.font = 'bold 44px sans-serif'
    ctx.fillText(symbol + ' 모여네컷', 995, 2620)
    const version = ++encoding
    $('photo-save').disabled = $('photo-send').disabled = true
    print.toBlob(blob => {
      if (version !== encoding || !finished) return
      if (!blob) return error('사진을 만들지 못했어요. 프레임을 다시 선택해 주세요.')
      file = new File([blob], '모여네컷-' + date + '.png', { type: 'image/png' })
      $('photo-save').disabled = $('photo-send').disabled = false
      $('photo-send').hidden = !navigator.share || !navigator.canShare?.({ files: [file] })
    })
  }

  function choices(container, labels, select) {
    for (const label of labels) {
      const button = document.createElement('button')
      button.textContent = label
      button.setAttribute('aria-pressed', label === labels[0])
      button.onclick = () => {
        for (const item of container.children) item.setAttribute('aria-pressed', item === button)
        select(label)
        decorate()
      }
      container.append(button)
    }
  }
  choices($('photo-frames'), Object.keys(frames), value => { frame = value })
  choices($('photo-stickers'), ['없음', '💗', '⭐', '🎉', '🍀', '😎'], value => { sticker = value })
  $('photo-title').oninput = decorate
  $('photo-save').onclick = () => {
    if (!file) return error('사진을 만드는 중이에요. 잠시 후 다시 눌러 주세요.')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    error('')
  }
  $('photo-send').onclick = async () => {
    if (!file) return
    try { await navigator.share({ files: [file] }) }
    catch (e) { if (e.name !== 'AbortError') error('공유할 수 없어요. PNG로 저장해 주세요.') }
  }

  function clearShots() {
    shots = []
    finished = failed = false
    file = null
    print.width = print.width
    preview.width = preview.width
    error('')
  }

  async function send(action) {
    const current = session()
    if (!current?.token || (pending && action !== 'withdraw')) return
    if (action === 'join') awaitingJoin = true
    pending = action
    error('')
    try {
      const response = await request(current, { type: 'photo', action, round: booth?.round ?? null })
      if (!response.ok) throw new Error((await response.json()).error)
    } catch (e) {
      if (current === session()) {
        if (action === 'join') awaitingJoin = false
        const message = e.message || '촬영 요청에 실패했어요.'
        if (dialog.open) error(message)
        else notice(message)
      }
    } finally {
      if (current === session() && pending === action) pending = null
    }
  }

  function tick() {
    const current = session()
    if (!current || !dialog.open || finished) return
    const mine = joined(), host = booth?.host === current.id
    const active = !!booth?.start
    const ids = mine ? booth.ids : [current.id]
    const ready = compose(preview, ids.map(id => id === current.id
      ? current.self.video : current.peers.get(id)?.view.video))
    $('photo-camera').hidden = !!current.camera || !!current.screen || mine || active
    $('photo-join').hidden = mine || active || !ready || !!current.screen
    $('photo-join').disabled = awaitingJoin || !!pending
    $('photo-join').textContent = booth ? '동의하고 참여하기' : '동의하고 촬영방 열기'
    $('photo-start').hidden = !host || active
    $('photo-start').disabled = !ready || !!pending
    $('photo-withdraw').hidden = !mine
    $('photo-withdraw').textContent = host || active ? '전체 촬영 취소' : '참여 취소'
    $('photo-names').textContent = booth ? '참여 ' + booth.ids.length + '명 · ' + booth.ids.map(name).join(', ') : ''
    let status = current.screen ? '화면 공유를 먼저 중지해 주세요' :
      !ready ? (current.camera ? '카메라 연결 중…' : '카메라를 켜 주세요') :
      host ? '모두 모이면 시작하세요' : mine ? '시작을 기다리고 있어요' :
      booth ? name(booth.host) + ' 님의 촬영 초대' : '함께 찍을 사람을 초대해요'
    if (active && !mine) status = '다른 참가자가 촬영 중이에요'
    if (active && mine) {
      const remaining = booth.start + (shots.length + 1) * 3000 - performance.now() - current.clockOffset
      status = '사진 확인 중…'
      if (shots.length < 4 && !failed) {
        status = remaining > 3000 ? '준비하세요!' :
          (shots.length + 1) + '/4 · ' + poses[shots.length] + '  ' + Math.ceil(remaining / 1000)
        if (remaining <= 0) {
          if (!ready || remaining < -700 || document.hidden) {
            failed = true
            send('withdraw')
          } else {
            const shot = preview.cloneNode()
            shot.getContext('2d').drawImage(preview, 0, 0)
            shots.push(shot)
            preview.animate([{ opacity: .15 }, { opacity: 1 }], 280)
          }
        }
      }
    }
    if ($('photo-status').textContent !== status) $('photo-status').textContent = status
  }

  function render() {
    const invite = $('photo-invite')
    invite.hidden = !booth || !!booth.start || joined()
    if (!invite.hidden) invite.textContent = name(booth.host) + ' 님이 모여네컷에 초대했어요 · 보기'
    $('photo-editor').hidden = print.hidden = !finished
    $('photo-setup').hidden = finished || !!(joined() && booth.start)
    preview.hidden = finished
    $('photo-withdraw').hidden = finished || !joined()
    if (finished) $('photo-status').textContent = '네 컷 완성!'
    clearInterval(timer)
    if (dialog.open && !finished) {
      tick()
      timer = setInterval(tick, 100)
    }
  }

  $('photo-open').onclick = $('photo-invite').onclick = () => {
    dialog.showModal()
    render()
  }
  $('photo-camera').onclick = () => $('camera').click()
  $('photo-join').onclick = () => send('join')
  $('photo-start').onclick = () => send('start')
  $('photo-withdraw').onclick = () => send('withdraw')
  $('photo-retry').onclick = () => { clearShots(); render() }
  $('photo-close').onclick = () => dialog.close()
  dialog.onclose = () => {
    clearInterval(timer)
    if (joined()) send('withdraw')
    if (!finished) clearShots()
  }

  return {
    locked: () => joined() || awaitingJoin,
    update(next, result) {
      const wasIn = joined()
      booth = next
      if (wasIn && !joined() && !finished) {
        if (result === 'done' && shots.length === 4 && !failed) {
          finished = true
          date = new Date().toLocaleDateString('sv-SE')
          error('')
          decorate()
        } else {
          clearShots()
          error(result === 'expired' ? '초대 시간이 끝났어요.' : '촬영 참여가 종료됐어요. 다시 시작할 수 있어요.')
        }
      }
      if (joined()) awaitingJoin = false
      if (joined() && !dialog.open) send('withdraw')
      render()
    },
    reset() {
      awaitingJoin = false
      booth = pending = null
      dialog.close()
      clearShots()
      $('photo-title').value = ''
      render()
    },
  }
}
