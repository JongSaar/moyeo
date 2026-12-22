import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'

export const envFile = fileURLToPath(new URL('../.env', import.meta.url))
const config = dotenv.config({ path: envFile, processEnv: {} }).parsed ?? {}
const env = { ...config, ...process.env }

const common = {
  host: env.POSTGRES_HOST || '127.0.0.1',
  port: Number(env.POSTGRES_PORT || 55432),
  database: env.POSTGRES_DB || 'moyeo',
  connectionTimeoutMillis: 3000,
  statement_timeout: 5000,
}
export const appDB = { ...common, user: 'moyeo_auth', password: env.AUTH_DB_PASSWORD }
export const adminDB = { ...common, user: env.POSTGRES_USER || 'moyeo', password: env.POSTGRES_PASSWORD }
