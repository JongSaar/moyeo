import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import pg from 'pg'
import { adminDB } from './db/config.mjs'

test('회원가입, 로그인 유지, 로그아웃, 세션 만료와 비회원 개설 차단', {
  skip: process.env.TEST_AUTH_DB !== '1',
  timeout: 30000,
}, async t => {
  const client = new pg.Client(adminDB)
  await client.connect()
  const email = randomUUID() + '@example.test'
  t.after(async () => {
    try { await client.query('DELETE FROM users WHERE email=$1', [email]) }
    finally { await client.end() }
  })
  const server = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())
  const [line] = await once(server.stdout, 'data')
  const base = line.toString().trim().split(' ').pop()
  const credentials = { email, displayName: '모여 테스트', password: randomUUID() }
  async function auth(action, status, data, cookie = '') {
    const response = await fetch(base + '/api/auth/' + action, {
      method: data ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', cookie },
      body: data ? JSON.stringify(data) : undefined,
    })
    const body = await response.json()
    assert.equal(response.status, status, body.error)
    return { body, cookie: response.headers.get('set-cookie') }
  }
  await auth('register', 400, { ...credentials, password: 'short' })
  const registration = await auth('register', 201, credentials)
  assert.match(registration.cookie, /HttpOnly/)
  const initial = registration.body.user
  assert.ok(Date.parse(initial.createdAt))
  assert.deepEqual(initial, { email, displayName: credentials.displayName, createdAt: initial.createdAt,
    avatar: null, background: '', skinSmoothing: false, skinStrength: 35 })
  const cookie = registration.cookie.split(';')[0]
  assert.deepEqual((await auth('me', 200, null, cookie)).body, registration.body)
  const { rows: [stored] } = await client.query(`
    SELECT password_hash, token_hash, skin_strength FROM users u
    JOIN user_settings a ON u.id=a.user_id JOIN sessions s ON s.user_id=u.id WHERE email=$1`, [email])
  assert.equal(stored.skin_strength, 35)
  assert.ok(!stored.password_hash.includes(credentials.password))
  assert.notEqual(stored.token_hash, cookie.split('=')[1])
  await auth('register', 409, { ...credentials, email: email.toUpperCase() })
  const update = { ...initial, displayName: '새 이름', background: '/backgrounds/forest.jpg',
    skinSmoothing: true, skinStrength: 72 }
  await auth('profile', 401, update)
  await auth('profile', 401, { ...update, email: 'other@example.test' }, cookie)
  for (const invalid of [{ avatar: 'https://example.test/a.jpg' }, { background: 'other' },
    { skinStrength: 101 }, { displayName: '  ' }, { skinSmoothing: 'false' }]) {
    await auth('profile', 400, { ...update, ...invalid }, cookie)
  }
  assert.deepEqual((await auth('me', 200, null, cookie)).body.user, initial)
  assert.deepEqual((await auth('profile', 200, update, cookie)).body.user, update)
  await auth('logout', 200, {}, cookie)
  await auth('profile', 401, update, cookie)
  assert.equal((await auth('me', 200, null, cookie)).body.user, null)
  await auth('login', 401, { email, password: randomUUID() })
  const login = await auth('login', 200, { email: email.toUpperCase(), password: credentials.password })
  assert.deepEqual(login.body.user, update)
  await client.query(`UPDATE sessions SET created_at=now()-interval '2 days', expires_at=now()-interval '1 day'
    WHERE user_id=(SELECT id FROM users WHERE email=$1)`, [email])
  assert.equal((await auth('me', 200, null, login.cookie.split(';')[0])).body.user, null)
  const response = await fetch(base + '/api/rooms/' + randomUUID(), {
    method: 'POST', body: JSON.stringify({ type: 'join', name: '손님' }),
  })
  assert.equal(response.status, 404)
  for (const token of ['', cookie, login.cookie.split(';')[0]]) {
    const result = await auth('rooms/new', 401, { type: 'join', name: '손님', host: true }, token)
    assert.equal(result.body.code, 'login_required')
  }
})
