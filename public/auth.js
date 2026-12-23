import { setupRooms } from './rooms.js'
import { setupProfile, paintAvatar } from './profile.js'

const $ = id => document.getElementById(id)

async function api(action, data) {
  const response = await fetch('/api/auth/' + action, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  }).catch(() => { throw new Error('회원 서비스에 연결하지 못했어요.') })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

async function request(action, data) {
  return (await api(action, data)).user
}

export function setupAccount(notice, onAccountChange) {
  const rooms = setupRooms(api, notice)
  const dialog = $('auth')
  const form = $('auth-form')
  let register = false, busy = false, version = 0, previousName = ''

  let currentUser = null
  const profile = $('profile')
  const openProfile = setupProfile(async data => {
    version++
    const user = await request('profile', data)
    showUser(user, true)
    notice('프로필과 회의 기본 설정을 저장했어요.')
  })
  $('my-page').onclick = () => openProfile(currentUser)
  const updateInitial = () => paintAvatar($('initial'), currentUser?.avatar, $('name').value)
  $('name').addEventListener('input', updateInitial)

  function showUser(user, explicit = false) {
    if (currentUser?.email !== user?.email) rooms.account(user)
    currentUser = user
    $('login').hidden = $('register').hidden = $('guest-hint').hidden = !!user
    $('my-page').hidden = $('logout').hidden = !user
    $('account-name').textContent = user ? user.displayName + ' 님' : ''
    $('account-name').title = user?.email ?? ''
    const name = $('name')
    if (explicit || !name.value || name.value === previousName) {
      name.value = user?.displayName ?? ''
      name.dispatchEvent(new Event('input'))
    }
    updateInitial()
    previousName = user?.displayName ?? ''
    onAccountChange(user)
  }

  function open(signup) {
    register = signup
    const title = signup ? '회원가입' : '로그인'
    $('auth-title').textContent = $('auth-submit').textContent = title
    $('auth-switch').textContent = signup ? '이미 계정이 있나요? 로그인' : '처음이신가요? 회원가입'
    $('auth-name-label').hidden = $('auth-confirm-label').hidden = !signup
    $('auth-name').required = $('auth-confirm').required = signup
    $('auth-name').value = $('name').value
    $('auth-password').autocomplete = signup ? 'new-password' : 'current-password'
    $('auth-password').placeholder = signup ? '10~128자' : '비밀번호 입력'
    $('auth-password').value = $('auth-confirm').value = $('auth-error').textContent = ''
    if (!dialog.open) dialog.showModal()
    $(signup ? 'auth-name' : 'auth-email').focus()
  }

  function disable(value) {
    busy = value
    for (const button of dialog.querySelectorAll('button,input')) button.disabled = value
    $('my-page').disabled = $('logout').disabled = value
  }

  $('start-login').onclick = $('login').onclick = () => open(false)
  $('register').onclick = () => open(true)
  $('auth-switch').onclick = () => open(!register)
  $('auth-close').onclick = () => dialog.close()
  dialog.oncancel = event => { if (busy) event.preventDefault() }
  dialog.onclose = () => form.reset()

  form.onsubmit = async event => {
    event.preventDefault()
    if (busy) return
    const password = $('auth-password').value
    if (register && password !== $('auth-confirm').value) {
      $('auth-error').textContent = '비밀번호가 서로 달라요.'
      $('auth-confirm').focus()
      return
    }
    version++
    disable(true)
    $('auth-error').textContent = ''
    $('auth-submit').textContent = register ? '가입 중…' : '로그인 중…'
    try {
      const user = await request(register ? 'register' : 'login', {
        displayName: $('auth-name').value, email: $('auth-email').value, password,
      })
      showUser(user, true)
      dialog.close()
      notice(register ? '가입이 완료됐어요. 환영합니다!' : '로그인했어요.')
    } catch (err) {
      $('auth-error').textContent = err.message
    } finally {
      disable(false)
      $('auth-submit').textContent = $('auth-title').textContent
    }
  }
  $('logout').onclick = async () => {
    version++
    disable(true)
    try {
      await request('logout', {})
      showUser(null, true)
      notice('로그아웃했어요.')
    } catch (err) {
      notice(err.message)
    } finally {
      disable(false)
    }
  }
  async function restore() {
    if (busy || dialog.open || profile.open) return
    const current = ++version
    try {
      const user = await request('me')
      if (current === version && !dialog.open && !profile.open) showUser(user)
    } catch (err) {
      if (current === version) notice(err.message)
    }
  }
  window.addEventListener('focus', restore)
  restore()
  return () => currentUser
}
