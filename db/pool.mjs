import pg from 'pg'
import { appDB } from './config.mjs'

export const pool = new pg.Pool({ ...appDB, max: 5, allowExitOnIdle: true })
pool.on('error', err => console.error('인증 DB 연결 오류', err.code))
