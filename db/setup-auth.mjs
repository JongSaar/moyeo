import { randomBytes } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import pg from 'pg'
import { adminDB, appDB, envFile } from './config.mjs'

const client = new pg.Client(adminDB)
try {
  await client.connect()
  const role = pg.escapeIdentifier(appDB.user)
  await client.query('BEGIN')
  const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appDB.user])
  if (!existing.rowCount) {
    const password = appDB.password || randomBytes(32).toString('hex')
    if (!appDB.password) await appendFile(envFile, '\nAUTH_DB_PASSWORD=' + password + '\n', { mode: 0o600 })
    await client.query(`CREATE ROLE ${role} LOGIN PASSWORD ${pg.escapeLiteral(password)}`)
  } else if (!appDB.password) {
    throw new Error('기존 moyeo_auth 계정의 AUTH_DB_PASSWORD를 .env에 설정하세요.')
  }
  await client.query(`
    GRANT USAGE ON SCHEMA public TO ${role};
    GRANT SELECT, INSERT ON users TO ${role};
    GRANT UPDATE (display_name, avatar_key) ON users TO ${role};
    GRANT SELECT, INSERT, UPDATE (background_key, skin_smoothing, skin_strength) ON user_settings TO ${role};
    GRANT SELECT, INSERT, UPDATE (name, password_hash, approval_required) ON rooms TO ${role};
    GRANT SELECT, INSERT, UPDATE (ended_at) ON meetings TO ${role};
    GRANT SELECT, INSERT, UPDATE (left_at) ON meeting_participants TO ${role};
    GRANT SELECT, INSERT, DELETE ON sessions TO ${role};
  `)
  await client.query('COMMIT')
  console.log('모여 인증 DB 권한 설정 완료')
} finally {
  await client.end()
}
