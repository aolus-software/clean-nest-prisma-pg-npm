# Configuration

Every variable is validated once by `envalid` in `libs/config/src/env/index.ts` and read through
`getEnv()` from `@config`. **Nothing reads `process.env` directly**, and a variable that is not in
that schema is not available to the application.

A variable with no default is **required** — the process exits at boot if it is missing. Note that
envalid treats `VAR=` (empty) as *provided*, so an empty value does not fall back to the default; it
fails validation instead.

`npm run env:check` (`make env-check`, `ENV=production` for the production-only rules) runs the
same validation without starting the app. `make build`, every deploy target and CI run it first.

Adding one means editing three places in `libs/config/src/env/index.ts` — the `IEnvConfig` interface,
the `cleanEnv` schema, and the returned object — then `.env.example` and this file.

## Application

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `APP_NAME` | `clean nest` | Prefixed to every outgoing mail subject |
| `APP_VERSION` | `1.0.0` | Surfaced in the OpenAPI document |
| `APP_SECRET` | **required** | Key material for `EncryptionUtils`. At least 32 characters; production refuses a `change-me` value |
| `APP_PORT` | `8002` | The port `main.ts` listens on |
| `APP_URL` | `localhost:8002` | Advertised base URL |
| `APP_TIMEZONE` | `UTC` | Used by `DateUtils` |
| `NODE_ENV` | **required** | One of `development`, `dev`, `staging`, `production`, `test`. The PM2 apps set `dev` / `staging` / `production`, so adding an environment means editing both `ecosystem.config.js` and this list |
| `API_DOCS_ENABLED` | `false` | Mounts `/docs`. Deliberately independent of `NODE_ENV`, and fail-closed: an environment that never sets it cannot expose the schema |
| `FRONTEND_URL` | `http://localhost:3000` | Base for the links in verification and reset emails |

## Database

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `DATABASE_URL` | **required** | PostgreSQL connection string, consumed by the `prisma` singleton built in `libs/repositories/src/prisma/prisma.client.ts` |
| `DB_POOL_MAX` | `10` | pg pool size per process; must be an integer >= 1 or boot fails. PM2 cluster mode multiplies it by the worker count |
| `DB_POOL_IDLE_TIMEOUT_MS` | `30000` | An idle connection is closed after this long |
| `DB_POOL_CONNECTION_TIMEOUT_MS` | `5000` | A query waiting for a free connection fails after this long |
| `DB_LOG_QUERIES` | `false` | Logs each Prisma statement at debug level with its text and duration, never its parameters (they carry password hashes and tokens). `LoggerUtils.debug` prints only when `NODE_ENV` is `development` or `dev` |

`POSTGRES_SLOW_QUERY_MS` (default `100`) is read only by `docker-compose.yml`: the postgres container
logs every statement slower than that many milliseconds (`log_min_duration_statement`); `-1` disables it.

## Authentication

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `JWT_SECRET` | **required** | Signs and verifies the access token (HS256). At least 32 characters; no fallback |
| `JWT_REFRESH_SECRET` | **required** | Signs the refresh token. At least 32 characters and must differ from `JWT_SECRET` |
| `JWT_EXPIRES_IN` | `15m` | Access-token lifetime. Access tokens cannot be revoked before expiry, so keep it short |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | Refresh-token lifetime |

## Rate limiting

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `THROTTLER_TTL` | `60` | Window, in seconds |
| `THROTTLER_LIMIT` | `60` | Requests allowed per window, per client |

Applies to **every** route — `ThrottlerGuard` is registered as an `APP_GUARD`. The public auth
routes are tighter still (5 per minute, `AuthThrottle` in `libs/common/src/throttler/throttle-policies.ts`).
Counters are kept in Redis, so every PM2 worker shares one count per client. See [SECURITY.md](./SECURITY.md).

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `TRUST_PROXY` | `0` | Reverse-proxy hops trusted for `X-Forwarded-For`. Behind one nginx or load balancer set `1`; otherwise every client shares the proxy's IP and is throttled as one |

## CORS

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `ALLOWED_ORIGINS` | `http://localhost:3000` | Comma-separated. `*` is refused at boot when `CREDENTIALS=true` or `NODE_ENV=production` |
| `ALLOWED_METHODS` | `GET,POST,PUT,PATCH,DELETE,OPTIONS` | Comma-separated |
| `ALLOWED_HEADERS` | `Content-Type,Authorization` | Comma-separated |
| `MAX_AGE` | `3600` | Preflight cache, in seconds |
| `CREDENTIALS` | `false` | Sets `Access-Control-Allow-Credentials` |

`ALLOWED_ORIGINS=*` together with `CREDENTIALS=true` stops the process at boot, as does `*` in
production. Set real origins before exposing the service.

## Redis

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `REDIS_HOST` | `localhost` | Used by both the cache and the BullMQ queue |
| `REDIS_PORT` | `6379` | |
| `REDIS_PASSWORD` | `""` | Omitted from the connection URL when empty |
| `REDIS_TTL` | `3600` | Cache lifetime **in seconds**. `CacheService` converts to the milliseconds `cache-manager` expects |

## Mail

| Variable | Default | Notes |
| -------- | ------- | ----- |
| `MAIL_HOST` | **required** | |
| `MAIL_PORT` | **required** | |
| `MAIL_SECURE` | `false` | |
| `MAIL_USERNAME` | **required** | |
| `MAIL_PASSWORD` | **required** | |
| `MAIL_FROM` | `""` | Default sender and reply-to |
| `MAIL_DEFAULT_SUBJECT` | `Clean Nest` | |

Outside production the subject is additionally prefixed with `[<NODE_ENV>]`, so a staging mail reads
`[STAGING] <APP_NAME> - <subject>`.
