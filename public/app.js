import { showRecorder, startRecording, stopRecording, syncRecording } from './recording.js'
import { paintAvatar } from './profile.js'
import { setupHost } from './host.js'
import { setupAccount } from './auth.js'
import { setupPhotos } from './photos.js'
import { setupGames } from './games.js'
import { cameraEffectTrack } from './background.js'

const $ = id => document.getElementById(id)
const roomPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
let meeting
let noticeTimer
const hostControls = setupHost(() => meeting, request, leave)
const getAccount = setupAccount(notice, user => { if (!meeting) renderEntry(user) })
const photos = setupPhotos(() => meeting, request, notice)
const games = setupGames(async payload => {
  if (!meeting?.token) throw new Error('회의 연결을 확인해 주세요.')
  const response = await request(meeting, payload).catch(() => {
    throw new Error('게임 서버에 연결하지 못했습니다.')
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || '게임 요청을 처리하지 못했습니다.')
  }
})

function notice(text) {
  $('notice').textContent = text
  $('notice').hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { $('notice').hidden = true }, 5200)
}

function renderEntry(user) {
  const params = new URLSearchParams(location.search)
  const invited = roomPattern.test(params.get('room'))
  const guestStart = !user && !invited
  $('guest-start').hidden = !guestStart
  $('join').hidden = guestStart
  $('headline').textContent = invited ? '회의에 참여하기' : '바로 만나는 화상회의.'
  $('intro-copy').textContent = invited ? '회의에 표시할 이름을 입력하세요.'
    : guestStart ? '로그인해 회의를 열거나 초대 링크로 참여하세요.' : '회의를 열고 초대 링크를 공유하세요.'
  $('join-button').textContent = invited ? '회의 입장 ↗' : '새 회의 시작 ↗'
  $('invite-error').textContent = params.has('room') && !invited ? '초대 링크를 확인해 주세요.' : ''
}

function showLobby() {
  $('lobby').hidden = false
  $('meeting').hidden = true
  renderEntry(getAccount())
  $('status').textContent = '화상회의'
}

$('invite-form').onsubmit = event => {
  event.preventDefault()
  const invite = new URL($('invite-input').value.trim())
  const room = invite.searchParams.get('room')
  if (invite.origin !== location.origin || invite.pathname !== '/' || !roomPattern.test(room)) {
    $('invite-error').textContent = '이 모여 서버에서 발급한 초대 링크를 입력해 주세요.'
    return
  }
  history.replaceState(null, '', '/?room=' + room)
  $('invite-input').value = ''
  renderEntry(getAccount())
  $('name').focus()
}

function tile(profile, local = false) {
  const root = document.createElement('article')
  const video = document.createElement('video')
  const avatar = document.createElement('span')
  const label = document.createElement('span')
  const speaking = document.createElement('span')
  root.className = 'tile'
  avatar.className = 'avatar'
  paintAvatar(avatar, profile.avatar, profile.name)
  label.className = 'tile-label'
  speaking.className = 'speaking-label'
  speaking.textContent = '말하는 중'
  speaking.hidden = true
  video.autoplay = true
  video.playsInline = true
  video.muted = true
  video.addEventListener('click', () => video.play().catch(() => {}))
  root.append(avatar, video, label, speaking)
  const left = $('tiles-left')
  const right = $('tiles-right')
  root.style.order = Math.max(-1, ...[...$('stage').querySelectorAll('.tile')]
    .map(tile => Number(tile.style.order))) + 1
  const rail = left.childElementCount <= right.childElementCount ? left : right
  rail.append(root)
  const view = { root, video, avatar, label, speaking, local, rail }
  updateTile(view, profile)
  return view
}

function updateTile(view, profile) {
  view.hasAudio = !!profile.audio
  if (!view.hasAudio) setSpeaking(view, false)
  view.label.textContent = profile.name + (profile.host ? ' · 방장' : '') + (view.local ? ' (나)' : '') +
    (profile.audio ? '' : ' · 음소거') + (profile.sharing ? ' · 화면 공유' : '')
  view.video.classList.toggle('audio-only', !profile.video)
  view.video.classList.toggle('sharing', profile.sharing)
  const destination = profile.sharing ? $('shared-screens') : view.rail
  if (view.root.parentElement === destination) return
  if (destination.moveBefore) {
    destination.moveBefore(view.root, null)
  } else {
    destination.append(view.root)
    if (view.video.srcObject) view.video.play().catch(() => {})
  }
}

function request(session, payload, keepalive = false) {
  const endpoint = ['join', 'manage'].includes(payload.type) ? '/api/auth/rooms/' + (session.room || 'new') : session.endpoint
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, id: session.id, token: session.token }),
    signal: keepalive ? undefined : AbortSignal.timeout(8000),
    keepalive,
  })
}

async function post(session, payload) {
  if (meeting !== session || !session.token) throw new Error('연결을 확인해 주세요.')
  const response = await request(session, payload)
  if (!response.ok) throw new Error('회의 서버에 메시지를 보내지 못했습니다.')
}

async function listen(session) {
  while (meeting === session) {
    try {
      if (!session.token) {
        const payload = session.ticket ? { type: 'join', ticket: session.ticket }
          : { type: 'join', name: session.name, avatar: session.avatar, previous: session.previous, password: session.password }
        session.password = undefined
        const response = await request(session, payload)
        const welcome = await response.json()
        if (welcome.type === 'welcome') {
          session.room = welcome.roomId
          session.endpoint = '/api/rooms/' + session.room
        }
        if (meeting !== session) {
          if (welcome.type === 'welcome') {
            request({ ...session, id: welcome.id, token: welcome.token }, { type: 'leave' }, true).catch(() => {})
          } else if (welcome.ticket) {
            request(session, { type: 'join', ticket: welcome.ticket, cancel: true }, true).catch(() => {})
          }
          return
        }
        if (welcome.code === 'login_required') {
          leave()
          $('login').click()
          $('auth-error').textContent = welcome.error
          return
        }
        if (response.status === 401) {
          await hostControls.password(session, welcome.error)
          continue
        }
        if (response.status === 202) {
          if (!session.ticket) hostControls.waiting()
          session.ticket = welcome.ticket
          await new Promise(resolve => setTimeout(resolve, 1000))
          continue
        }
        if (!response.ok) {
          leave()
          notice(welcome.error || '입장하지 못했습니다.')
          return
        }
        session.ticket = null
        await handle(session, welcome)
      } else {
        const before = performance.now()
        const response = await request(session, { type: 'poll' })
        session.clockOffset = Number(response.headers.get('X-Room-Time')) - (before + performance.now()) / 2
        if (meeting !== session) return
        if (response.status === 403 || response.status === 410) {
          const result = await response.json()
          if (meeting === session) {
            leave()
            notice(result.error)
          }
          return
        }
        if (!response.ok) throw new Error('연결을 확인해 주세요.')
        $('status').textContent = '회의 연결됨'
        for (const message of await response.json()) {
          if (meeting !== session) return
          try {
            await handle(session, message)
          } catch {
            if (meeting === session) notice('회의 연결 중 오류가 발생했습니다.')
          }
        }
      }
    } catch {
      if (meeting !== session) return
      if ($('meeting').hidden) {
        leave()
        notice('회의 서버에 연결하지 못했습니다.')
        return
      }
      stopRecording(session, request, notice)
      $('status').textContent = '다시 연결 중'
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
}

function tracks(session) {
  const camera = session.backgroundSource || session.skinSmoothing ? session.effectVideo : session.camera
  return { audio: session.audio, video: session.screen || camera }
}

function resetCameraEffect(session) {
  session.effectController?.abort()
  session.effectController = null
  session.effectVideo = null
}

function refreshCameraEffect(session) {
  resetCameraEffect(session)
  const status = $('background-status')
  const effectEnabled = session.backgroundSource || session.skinSmoothing
  if (!effectEnabled || !session.camera) {
    status.textContent = effectEnabled ? '카메라를 켜면 효과가 적용됩니다.' : ''
    return
  }
  const controller = new AbortController()
  session.effectController = controller
  status.textContent = '카메라 효과를 적용하는 중…'
  const current = () => meeting === session && !controller.signal.aborted
  const publish = () => publishMedia(session).catch(() => {
    if (current()) notice('미디어 상태를 전송하지 못했습니다.')
  })
  const failed = error => {
    if (!current()) return
    console.warn('카메라 효과 적용 실패', error)
    session.effectVideo = null
    status.textContent = '효과를 적용하지 못해 카메라 영상 전송을 멈췄습니다. 효과를 다시 선택해 주세요.'
    publish()
  }
  const options = {
    source: session.backgroundSource,
    skinStrength: session.skinSmoothing ? () => session.skinStrength : null,
  }
  cameraEffectTrack(session.camera, options, controller.signal, failed).then(track => {
    if (!current()) return
    session.effectVideo = track
    status.textContent = '카메라 효과를 적용했습니다.'
    publish()
  }, failed)
}

function setMicFeedback(text) {
  if ($('mic-feedback').textContent !== text) $('mic-feedback').textContent = text
}

function setSpeaking(view, active) {
  view.speaking.hidden = !active
  view.root.classList.toggle('speaking', active)
}

function measureAudio(analyser, samples) {
  analyser.getFloatTimeDomainData(samples)
  const sum = samples.reduce((energy, sample) => energy + sample * sample, 0)
  return Math.sqrt(sum / samples.length)
}

function resumeSpeakerMonitor(session) {
  try {
    if (!session.speakerContext) {
      const AudioContext = window.AudioContext || window.webkitAudioContext
      if (!AudioContext) return
      session.speakerContext = new AudioContext()
      session.speakerTimer = setInterval(() => {
        const now = performance.now()
        for (const peer of session.peers.values()) {
          const monitor = peer.speakerMonitor
          if (!monitor) continue
          const receiving = session.speakerContext.state === 'running' &&
            !peer.audioTrack.muted && peer.audioTrack.readyState === 'live' && peer.view.hasAudio
          if (receiving && measureAudio(monitor.analyser, monitor.samples) >= 0.015) monitor.lastInput = now
          if (!receiving) monitor.lastInput = -Infinity
          setSpeaking(peer.view, now - monitor.lastInput < 550)
        }
      }, 100)
    }
    if (session.speakerContext.state !== 'running') session.speakerContext.resume().catch(() => {})
  } catch {
    // Speaker indicators are optional when Web Audio is unavailable.
  }
}

function monitorPeerAudio(session, peer) {
  peer.speakerMonitor?.source.disconnect()
  peer.speakerMonitor = null
  setSpeaking(peer.view, false)
  const context = session.speakerContext
  if (!context) return
  try {
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    const source = context.createMediaStreamSource(peer.audio.srcObject)
    source.connect(analyser)
    peer.speakerMonitor = { source, analyser, samples: new Float32Array(analyser.fftSize), lastInput: -Infinity }
  } catch {
    // Keep playback available when a track cannot be analysed.
  }
}

function stopMicMeter(session) {
  if (session.micMeter) {
    clearInterval(session.micMeter.timer)
    session.micMeter.context.close().catch(() => {})
    session.micMeter = null
  }
  $('mic-level').value = 0
  if (session.self) setSpeaking(session.self, false)
  setMicFeedback('마이크 꺼짐')
}

function prepareMicMeter(session) {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    const context = new AudioContext()
    session.micMeter = { context }
    context.resume().catch(() => {})
  } catch {
    // Audio metering is optional on browsers that cannot open an audio context.
  }
}

function startMicMeter(session, track) {
  const meter = session.micMeter
  if (!meter) {
    setMicFeedback('입력 표시 사용 불가')
    return
  }
  try {
    const analyser = meter.context.createAnalyser()
    analyser.fftSize = 1024
    const source = meter.context.createMediaStreamSource(new MediaStream([track]))
    source.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    let lastInput = -Infinity
    meter.timer = setInterval(() => {
      if (meter.context.state !== 'running') {
        $('mic-level').value = 0
        lastInput = -Infinity
        setSpeaking(session.self, false)
        setMicFeedback('입력 표시 일시 중지')
        return
      }
      const rms = measureAudio(analyser, samples)
      $('mic-level').value = Math.min(100, Math.round(rms * 400))
      const now = performance.now()
      if (rms >= 0.012) lastInput = now
      setSpeaking(session.self, now - lastInput < 550)
      setMicFeedback(now - lastInput < 1200 ? '소리 감지됨' : '말해 보세요')
    }, 100)
    setMicFeedback('말해 보세요')
  } catch {
    stopMicMeter(session)
    setMicFeedback('입력 표시 사용 불가')
  }
}

function syncPeer(session, peer) {
  const local = tracks(session)
  return Promise.all(peer.pc.getTransceivers().map(transceiver => {
    const kind = transceiver.receiver.track.kind
    return transceiver.sender.replaceTrack(local[kind] || null)
  }))
}

async function publishMedia(session) {
  if (meeting !== session) return
  syncRecording(session)
  const { audio, video } = tracks(session)
  const state = { name: session.name, host: session.host, audio: !!audio, video: !!video, sharing: !!session.screen }
  session.self.video.srcObject = video ? new MediaStream([video]) : null
  updateTile(session.self, state)
  for (const [id, active, on, off] of [
    ['mic', state.audio, '마이크 끄기', '마이크 켜기'],
    ['camera', !!session.camera, '카메라 끄기', '카메라 켜기'],
    ['share', state.sharing, '공유 중지', '화면 공유'],
  ]) {
    $(id).textContent = active ? on : off
    $(id).setAttribute('aria-pressed', active)
  }
  const results = await Promise.allSettled([...session.peers.values()].map(peer => syncPeer(session, peer)))
  if (results.some(result => result.status === 'rejected')) notice('일부 참가자에게 미디어를 전송하지 못했습니다.')
  if (session.token) await post(session, { type: 'state', ...state })
}

function updateCount(session) {
  $('count').textContent = '참가자 ' + (session.peers.size + 1) + '명'
}

function updateAudioButton(session) {
  $('play-audio').hidden = ![...session.peers.values()].some(peer => peer.audioBlocked)
}

function playPeerAudio(session, peer) {
  peer.audio.play().then(() => {
    peer.audioBlocked = false
    if (meeting === session) updateAudioButton(session)
  }, error => {
    if (error.name !== 'NotAllowedError' || meeting !== session || !peer.audio.srcObject) return
    peer.audioBlocked = true
    updateAudioButton(session)
  })
}

function removePeer(session, id) {
  const peer = session.peers.get(id)
  if (!peer) return
  session.peers.delete(id)
  peer.speakerMonitor?.source.disconnect()
  syncRecording(session)
  peer.pc.close()
  peer.audio.pause()
  peer.audio.srcObject = null
  peer.view.root.remove()
  updateCount(session)
  updateAudioButton(session)
}

function createPeer(session, profile) {
  const pc = new RTCPeerConnection({ iceServers: session.iceServers })
  const view = tile(profile)
  const audio = document.createElement('audio')
  view.root.append(audio)
  const peer = { pc, view, audio, candidates: [] }
  session.peers.set(profile.id, peer)
  updateCount(session)
  pc.ontrack = event => {
    if (session.peers.get(profile.id) !== peer) return
    const { track } = event
    if (track.kind === 'video') {
      view.video.srcObject = new MediaStream([track])
      track.onunmute = () => view.video.play().catch(() => {})
      return
    }
    peer.audioTrack = track
    audio.srcObject = new MediaStream([track])
    monitorPeerAudio(session, peer)
    track.onunmute = () => {
      if (peer.audioTrack === track && audio.srcObject) playPeerAudio(session, peer)
    }
    if (!track.muted) playPeerAudio(session, peer)
    syncRecording(session)
  }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') notice(profile.name + ' 님과 연결하지 못했습니다.')
  }
  pc.onicecandidate = event => {
    if (event.candidate && session.token && session.peers.get(profile.id) === peer) {
      post(session, { type: 'signal', to: profile.id, candidate: event.candidate }).catch(() => {})
    }
  }
  return peer
}

async function offer(session, profile) {
  const peer = createPeer(session, profile)
  peer.pc.addTransceiver('audio')
  peer.pc.addTransceiver('video')
  await syncPeer(session, peer)
  await peer.pc.setLocalDescription()
  await post(session, { type: 'signal', to: profile.id, description: peer.pc.localDescription })
}

async function receiveSignal(session, message) {
  const peer = session.peers.get(message.from)
  if (!peer) return
  const { pc, candidates } = peer
  if (message.description) {
    await pc.setRemoteDescription(message.description)
    for (const candidate of candidates.splice(0)) await pc.addIceCandidate(candidate)
    if (message.description.type === 'offer') {
      for (const transceiver of pc.getTransceivers()) transceiver.direction = 'sendrecv'
      await syncPeer(session, peer)
      await pc.setLocalDescription()
      await post(session, { type: 'signal', to: message.from, description: pc.localDescription })
    }
  } else if (message.candidate) {
    if (pc.remoteDescription) await pc.addIceCandidate(message.candidate)
    else candidates.push(message.candidate)
  }
}

function addMessage(message) {
  const item = document.createElement('li')
  const author = document.createElement('small')
  author.textContent = message.name + ' · ' + new Date(message.time).toLocaleTimeString('ko', { hour: '2-digit', minute: '2-digit' })
  item.append(author, document.createTextNode(message.text))
  $('messages').append(item)
  $('messages').scrollTop = $('messages').scrollHeight
  if ($('chat').hidden) $('chat-toggle').textContent = '채팅 •'
}

async function handle(session, message) {
  switch (message.type) {
    case 'welcome': {
      $('meeting-title').textContent = message.roomName || '화상회의'
      if (session.signedIn && !message.recorded) notice('로그인 또는 DB 연결을 확인해 주세요. 이번 참여는 기록되지 않았어요.')
      session.id = message.id
      session.token = message.token
      session.host = message.host
      hostControls.admitted()
      session.previous = undefined
      session.iceServers = message.iceServers
      const profiles = [{ id: session.id, name: session.name, host: session.host }, ...message.peers]
      session.gamePlayers = new Map(profiles.map(profile => [profile.id, profile]))
      games.players([...session.gamePlayers.values()], session.id)
      hostControls.refresh(message.waiting ?? 0)
      games.update(message.games ?? {})
      photos.update(message.booth)
      $('status').textContent = '회의 연결됨'
      $('lobby').hidden = true
      $('meeting').hidden = false
      const url = new URL(location.href)
      url.searchParams.set('room', session.room)
      history.replaceState({ participant: { room: session.room, id: session.id, token: session.token } }, '', url)
      $('invite-url').value = url.href
      $('invite').focus()
      showRecorder(session, message.peers.find(profile => profile.recording))
      await publishMedia(session)
      const results = await Promise.allSettled(message.peers.map(profile => offer(session, profile)))
      if (results.some(result => result.status === 'rejected')) notice('일부 참가자와 연결을 시작하지 못했습니다.')
      break
    }
    case 'join':
      session.gamePlayers.set(message.profile.id, message.profile)
      games.players([...session.gamePlayers.values()], session.id)
      createPeer(session, message.profile)
      hostControls.refresh()
      break
    case 'leave':
      session.gamePlayers.delete(message.id)
      games.players([...session.gamePlayers.values()], session.id)
      removePeer(session, message.id)
      hostControls.refresh()
      break
    case 'waiting':
      hostControls.refresh(message.count)
      break
    case 'photo':
      photos.update(message.booth, message.result)
      break
    case 'games':
      games.update(message.games)
      break
    case 'signal':
      await receiveSignal(session, message)
      break
    case 'state': {
      const peer = session.peers.get(message.profile.id)
      if (peer) updateTile(peer.view, message.profile)
      break
    }
    case 'recording':
      showRecorder(session, message.recorder)
      break
    case 'chat':
      addMessage(message)
      break
  }
}

function leave() {
  const session = meeting
  if (!session) return
  stopRecording(session, request, notice)
  meeting = null
  hostControls.reset(session)
  resetCameraEffect(session)
  $('background-panel').hidden = true
  $('background-toggle').setAttribute('aria-expanded', 'false')
  $('background-status').textContent = ''
  $('background-file').value = ''
  $('skin-smoothing').checked = false
  $('skin-strength').value = $('skin-strength').defaultValue
  $('skin-strength').disabled = true
  for (const option of $('background-options').querySelectorAll('button')) {
    option.setAttribute('aria-pressed', String(!option.dataset.background))
  }
  photos.reset()
  games.reset()
  clearInterval(session.speakerTimer)
  session.speakerContext?.close().catch(() => {})
  stopMicMeter(session)
  if (session.token) request(session, { type: 'leave' }, true).catch(() => {})
  for (const id of session.peers.keys()) removePeer(session, id)
  for (const track of [session.audio, session.camera, session.screen]) track?.stop()
  $('shared-screens').replaceChildren()
  $('tiles-left').replaceChildren()
  $('tiles-right').replaceChildren()
  $('messages').replaceChildren()
  $('chat').hidden = true
  $('chat-toggle').textContent = '채팅'
  $('chat-toggle').setAttribute('aria-expanded', 'false')
  $('invite-url').hidden = true
  $('join-button').disabled = false
  if (session.token && !document.hidden) history.replaceState(null, '', location.pathname)
  showLobby()
  $($('join').hidden ? 'invite-input' : 'name').focus()
}

$('play-audio').addEventListener('click', () => {
  const session = meeting
  if (!session) return
  for (const peer of session.peers.values()) {
    if (peer.audioBlocked) playPeerAudio(session, peer)
  }
})
$('join').addEventListener('submit', event => {
  event.preventDefault()
  const name = $('name').value.trim()
  if (!name || meeting) return
  if (!window.isSecureContext || !window.RTCPeerConnection) {
    notice('회의에 참여하려면 localhost 또는 HTTPS를 지원하는 브라우저에서 열어 주세요.')
    return
  }
  const currentRoom = event.submitter?.dataset.room || new URLSearchParams(location.search).get('room')
  const room = roomPattern.test(currentRoom) ? currentRoom : null
  const user = getAccount()
  if (!room && !user) {
    $('login').click()
    return
  }
  const session = {
    room, name, signedIn: !!user, peers: new Map(), avatar: user?.avatar,
    backgroundSource: user?.background || '', skinSmoothing: user?.skinSmoothing ?? false,
    skinStrength: user?.skinStrength ?? 35,
  }
  $('skin-smoothing').checked = session.skinSmoothing
  $('skin-strength').disabled = !session.skinSmoothing
  $('skin-strength').value = session.skinStrength
  markBackground(session.backgroundSource)
  const previous = history.state?.participant
  if (previous?.room === room) session.previous = { id: previous.id, token: previous.token }
  meeting = session
  resumeSpeakerMonitor(session)
  $('join-button').disabled = true
  $('status').textContent = '회의 연결 중'
  session.self = tile({ name, avatar: session.avatar }, true)
  updateCount(session)
  listen(session)
})

let mediaOperation
function bindMedia(button, key, capture) {
  $(button).addEventListener('click', async () => {
    const session = meeting
    if (!session || mediaOperation === session) return
    if (key === 'screen' && photos.locked()) return notice('모여네컷 참여를 취소한 뒤 화면을 공유해 주세요.')
    mediaOperation = session
    $(button).disabled = true
    try {
      if (session[key]) {
        session[key].stop()
        session[key] = null
        if (key === 'audio') stopMicMeter(session)
      } else {
        if (key === 'audio') prepareMicMeter(session)
        const stream = await capture()
        const [track] = stream.getTracks()
        if (meeting !== session || (key === 'screen' && photos.locked())) {
          stream.getTracks().forEach(item => item.stop())
          return
        }
        session[key] = track
        if (key === 'audio') startMicMeter(session, track)
        track.onended = () => {
          if (session[key] !== track) return
          session[key] = null
          if (key === 'audio' && meeting === session) stopMicMeter(session)
          if (key === 'camera' && meeting === session) refreshCameraEffect(session)
          publishMedia(session).catch(() => notice('미디어 상태를 전송하지 못했습니다.'))
        }
      }
      if (key === 'camera') refreshCameraEffect(session)
      await publishMedia(session)
    } catch {
      if (meeting === session) {
        if (key === 'audio' && !session.audio) {
          stopMicMeter(session)
          setMicFeedback('마이크 접근 실패')
        }
        notice('미디어를 사용할 수 없습니다. 브라우저 권한과 장치를 확인해 주세요.')
      }
    } finally {
      if (mediaOperation === session) mediaOperation = null
      $(button).disabled = false
    }
  })
}

bindMedia('mic', 'audio', () => navigator.mediaDevices.getUserMedia({ audio: true }))
bindMedia('camera', 'camera', () => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 960 }, height: { ideal: 540 } } }))
bindMedia('share', 'screen', () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } } }))

$('background-toggle').addEventListener('click', () => {
  const panel = $('background-panel')
  panel.hidden = !panel.hidden
  $('background-toggle').setAttribute('aria-expanded', String(!panel.hidden))
})

function applyCameraSettings(session) {
  refreshCameraEffect(session)
  publishMedia(session).catch(() => {
    if (meeting === session) notice('미디어 상태를 전송하지 못했습니다.')
  })
}

function chooseBackground(source) {
  const session = meeting
  if (!session) return
  session.backgroundSource = source
  markBackground(source)
  applyCameraSettings(session)
}

function markBackground(source) {
  for (const option of $('background-options').querySelectorAll('button')) {
    option.setAttribute('aria-pressed', String(option.dataset.background === source))
  }
}

$('skin-smoothing').addEventListener('change', event => {
  if (!meeting) return
  meeting.skinSmoothing = event.target.checked
  const slider = $('skin-strength')
  slider.disabled = !meeting.skinSmoothing
  meeting.skinStrength = slider.valueAsNumber
  applyCameraSettings(meeting)
})
$('skin-strength').addEventListener('input', event => {
  if (meeting) meeting.skinStrength = event.target.valueAsNumber
})

$('background-options').addEventListener('click', event => {
  const option = event.target.closest('button[data-background]')
  if (option) chooseBackground(option.dataset.background)
})
$('background-file').addEventListener('change', event => {
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024) {
    notice('15MB 이하의 JPG, PNG 또는 WebP 이미지를 선택해 주세요.')
    return
  }
  chooseBackground(file)
})
$('invite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('invite-url').value)
    notice('초대 링크를 복사했습니다.')
  } catch {
    $('invite-url').hidden = false
    $('invite-url').select()
    notice('표시된 초대 링크를 복사해 주세요.')
  }
})
$('record').addEventListener('click', () => {
  const session = meeting
  if (!session?.token) return
  if (session.recording) stopRecording(session, request, notice)
  else startRecording(session, request, () => meeting === session, notice)
})
$('leave').addEventListener('click', leave)
$('chat-toggle').addEventListener('click', () => {
  $('chat').hidden = !$('chat').hidden
  $('chat-toggle').setAttribute('aria-expanded', !$('chat').hidden)
  $('chat-toggle').textContent = '채팅'
  if (!$('chat').hidden) $('message').focus()
})
$('chat-form').addEventListener('submit', async event => {
  event.preventDefault()
  const input = $('message')
  const text = input.value.trim()
  if (!text || !meeting) return
  try {
    await post(meeting, { type: 'chat', text })
    if (input.value.trim() === text) input.value = ''
  } catch {
    notice('메시지를 보내지 못했습니다.')
  }
})
window.addEventListener('pagehide', leave)
$('meeting').addEventListener('click', () => {
  if (meeting?.speakerContext) resumeSpeakerMonitor(meeting)
}, { capture: true })
showLobby()
