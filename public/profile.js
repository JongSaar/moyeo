import { validAvatar } from './profile-options.js'

const $ = id => document.getElementById(id)

export function paintAvatar(element, avatar, name) {
  if (!validAvatar(avatar)) {
    element.textContent = Array.from(name.trim())[0] || ''
    return
  }
  if (element.firstElementChild?.src === avatar) return
  const image = new Image()
  image.alt = ''
  image.src = avatar
  element.replaceChildren(image)
}

async function thumbnail(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error('5MB 이하의 JPG, PNG 또는 WebP 파일을 선택해 주세요.')
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('사진을 읽을 수 없어요. 다른 파일을 선택해 주세요.')
  })
  const size = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 160
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#c4b3ff'
  ctx.fillRect(0, 0, 160, 160)
  ctx.drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, 160, 160)
  bitmap.close()
  const jpeg = canvas.toDataURL('image/jpeg', .82)
  return validAvatar(jpeg) ? jpeg : canvas.toDataURL('image/jpeg', .55)
}

export function setupProfile(save) {
  const dialog = $('profile')
  const fields = $('profile-fields')
  const options = $('profile-backgrounds')
  const name = $('profile-name')
  const smoothing = $('profile-smoothing')
  const strength = $('profile-strength')
  const error = $('profile-error')
  let avatar, background, email

  function preview() {
    paintAvatar($('profile-avatar'), avatar, name.value)
    $('profile-remove').disabled = !avatar
  }
  function setBackground(source) {
    background = source
    for (const item of options.children) item.setAttribute('aria-pressed', item.dataset.background === source)
  }
  for (const original of $('background-options').children) {
    const button = original.cloneNode(true)
    button.onclick = () => setBackground(button.dataset.background)
    options.append(button)
  }
  function range() {
    strength.disabled = !smoothing.checked
    $('profile-value').value = strength.value
  }
  smoothing.onchange = strength.oninput = range
  name.oninput = preview
  $('profile-upload').onclick = () => $('profile-file').click()
  $('profile-file').onchange = async event => {
    const [file] = event.target.files
    event.target.value = ''
    if (!file) return
    fields.disabled = true
    error.textContent = ''
    try {
      avatar = await thumbnail(file)
      preview()
    } catch (err) {
      error.textContent = err.message
    } finally {
      fields.disabled = false
    }
  }
  $('profile-remove').onclick = () => {
    avatar = null
    error.textContent = ''
    preview()
  }
  dialog.onclose = () => {
    avatar = email = null
    $('profile-avatar').replaceChildren()
    $('profile-email').textContent = $('profile-date').textContent = ''
    $('profile-form').reset()
    dialog.scrollTop = 0
  }
  dialog.oncancel = event => { if (fields.disabled) event.preventDefault() }
  $('profile-close').onclick = $('profile-cancel').onclick = () => {
    if (!fields.disabled) dialog.close()
  }
  $('profile-form').onsubmit = async event => {
    event.preventDefault()
    if (fields.disabled) return
    fields.disabled = true
    error.textContent = ''
    $('profile-save').textContent = '저장 중…'
    try {
      await save({ email, displayName: name.value.trim(), avatar, background,
        skinSmoothing: smoothing.checked, skinStrength: strength.valueAsNumber })
      dialog.close()
    } catch (err) {
      error.textContent = err.message
    } finally {
      fields.disabled = false
      $('profile-save').textContent = '변경사항 저장'
    }
  }
  return user => {
    email = $('profile-email').textContent = user.email
    $('profile-date').textContent = new Date(user.createdAt).toLocaleDateString('ko-KR') + ' 가입'
    name.value = user.displayName
    avatar = user.avatar
    preview()
    setBackground(user.background)
    smoothing.checked = user.skinSmoothing
    strength.value = user.skinStrength
    range()
    error.textContent = ''
    dialog.showModal()
  }
}
