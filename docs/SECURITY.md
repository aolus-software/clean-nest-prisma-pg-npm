# Security

How authentication, authorization, and the transport-level protections actually work here.

## Authentication

JWT bearer tokens, verified by Passport (`libs/common/src/strategies/auth.strategy.ts`).

- `POST /auth/login` issues an access token (`JWT_EXPIRES_IN`, default `15m`) and a refresh token
  (`JWT_REFRESH_EXPIRES_IN`, default `7d`), signed with `JWT_SECRET` / `JWT_REFRESH_SECRET`.
- Each token carries a `type` claim (`access` or `refresh`). The Passport strategy rejects anything
  that is not an access token, and `POST /auth/refresh` accepts only a refresh token, so one can never
  stand in for the other.
- Login opens a **session**: a Redis hash `session:<id>` holding a session id (`sid`) and the current
  refresh-token id (`jti`), TTL = the refresh token's lifetime (`SessionService`). One session per user;
  a new login replaces it. Both the access and the refresh token carry the `sid`; the refresh token
  also carries the `jti`.
- `POST /auth/refresh` verifies the refresh token, re-reads the user from the database (a deactivated
  or deleted user gets 401), and swaps the stored `jti` for a new one with a Lua script that checks the
  `sid` and the presented `jti` in the same atomic step. Each refresh token works exactly once, even
  when the same token is sent in parallel: one request gets the new pair, the others get 401.
- `CacheService.revokeSession(id)` deletes `session:<id>` and `user:<id>`. It runs on own password
  change, password reset, admin password reset, user delete, and any update or status change that
  leaves the user not active. **Every access and refresh token the user holds is rejected on its next
  use**: the Passport strategy checks the access token's `sid` against the session on every request
  (one Redis `HGET`), so an access token does not outlive a password change.
- Both secrets are **required**, at least 32 characters, and must differ — envalid stops the process
  at boot otherwise, and production also refuses the `change-me` placeholders from `.env.example`.
  Tokens are signed and verified with HS256 only.
- On each request the strategy resolves the caller's identity — roles plus a flattened permission
  list — and caches it in Redis under `user:<id>` for `REDIS_TTL` seconds.
- The identity is rebuilt from a query that filters `deletedAt: null`, an active status, and a verified
  email, so a deleted, suspended, or unverified user cannot authenticate even with a valid token.

**The cache is invalidated wherever authorization changes** — the user update, delete, and status
paths drop the caller's entry (and revoke the session when the user is no longer active), and the role update and delete paths drop the entry of *every* user
holding that role. Without that, a revoked role would stay in force until the entry expired.

## Authorization

Three guards are registered globally as `APP_GUARD` providers, in this order:

1. `AuthGuard` — proves *who*. Skipped only for routes carrying `@Public()`.
2. `PermissionGuard` — requires **every** permission named by `@PermissionAuth(...)`.
3. `RoleGuard` — requires **any one** role named by `@RoleAuth(...)`.

Consequences worth internalising:

- **Every route is authenticated by default.** A new controller is protected without doing anything;
  `@Public()` is the only opt-out.
- **Authentication is not authorization.** A route with a token and no `@PermissionAuth` /
  `@RoleAuth` is reachable by *any* logged-in user. Every protected route needs its own gate.
- **Both guards short-circuit for `superuser`.**
- Both read metadata from the handler **and** the controller class, so a class-level decorator gates
  every method on it.

## Privilege boundaries

Holding a management permission must not be a path to superuser. The services enforce this after the
guards pass, for every caller who is not a superuser (403 otherwise):

- `UsersService.assertCanManage` — `user:create` / `user:update` / `user:delete` cannot grant the
  `superuser` role, cannot update, suspend or delete a user who holds it (changing a superuser's
  email would hand over the next reset link), and cannot change the caller's own roles.
- `RolesService.assertNotSuperuserName` — the `superuser` role cannot be created a second time,
  renamed, edited or deleted, and no role can be renamed to `superuser`. Superuser status is decided
  by the role name, so the name is fixed.
- `RolesService.assertCanGrant` — `role:create` / `role:update` can only put permissions into a role
  that the caller already holds.

## The permission vocabulary

`prisma/seed/permission.seed.ts` generates the entire catalogue as `` `${group}:${action}` `` over
groups `user`, `role`, `permission` and actions `list`, `create`, `view`, `update`, `delete`,
`restore` — **18 permissions**. Seeded roles are `superuser`, `admin`, and `user`.

A guard naming a string the seeder does not produce **fails closed**: nobody can hold it, so every
non-superuser gets a 403 on a route that looks correctly gated, and nothing is logged. Grep the seeder
before inventing a permission name.

Privilege-granting routes are gated on the **role**, not a permission — `PATCH
/settings/users/:id/password` requires `superuser`, because gating it on `user:update` would let
anyone holding an edit permission take over any account.

Holding a write permission is not a path to superuser:

- `UsersService.assertCanManage` — `user:create` / `user:update` / `user:delete` cannot grant the
  `superuser` role, cannot touch an account that holds it (changing its email would hand over the
  next reset link), and cannot change the caller's own roles. Superusers are exempt.
- `RolesService.assertNotSuperuserName` — the `superuser` role cannot be created again, renamed,
  edited, or deleted through the API, and no role can take its name.
- `RolesService.assertCanGrant` — `role:create` / `role:update` can only put permissions into a role
  that the caller holds. Superusers are exempt.
- A permission rename or delete drops the cached `UserInformation` of every user whose roles grant it.

## Passwords

- Hashed with bcrypt at cost 12 (`HashUtils`). Never stored or logged in the clear. DTOs cap
  password fields at 72 characters, bcrypt's input limit.
- Strength is enforced at the DTO boundary with `@IsStrongPassword()` — by default at least eight
  characters with lowercase, uppercase, a digit, and a symbol.
- The password hash is selected only on the login and change-password paths; every other read omits
  the column.
- `PATCH /profile/password` lets a signed-in user change their own password. It requires the current
  password (a wrong one is a 422 on `currentPassword`), applies the same strength rule as register,
  and revokes the session: the stored refresh-token id and the cached `UserInformation` are deleted,
  so every refresh token issued before the change is rejected.

## Account enumeration

The auth endpoints are deliberately uniform:

- `login` compares the password **before** checking whether the email is verified or the account is
  active, and answers an unknown address and a wrong password with the same message. The failed path
  runs a dummy bcrypt comparison so response time does not leak what the message no longer does.
- `forgot-password` and `resend-verification-email` return 200 whether or not the address exists, and
  in every branch.
- `register` returns 201 for an address that is already registered too: an unverified account is
  sent a fresh verification link, a verified one gets nothing.

## Tokens

Email-verification and password-reset tokens are 256 bits from the OS CSPRNG
(`HashUtils.generateToken()`, base64url). Only the SHA-256 digest (`HashUtils.hashToken()`) is stored,
with `expiresAt`, `usedAt` and a unique index, so a database read does not yield a usable link.

- Expiry is computed **per token** at the moment it is written, from a function — never a module-level
  constant, which would freeze every token's expiry at process start.
- Single use is enforced by stamping `usedAt`, not by deleting the row, so consumption is auditable.
  A spent token is refused with the same message an invalid one gets.
- Consumption is a conditional `updateMany({ where: { id, usedAt: null } })` inside the transaction;
  a count of 0 aborts with the same 422, so two concurrent requests cannot both succeed. The user's
  other unused tokens of the same kind are retired in the same step.

## Rate limiting

`ThrottlerGuard` is an `APP_GUARD`, so **every route is throttled** — `THROTTLER_LIMIT` requests per
`THROTTLER_TTL` seconds per client, default 60 per 60s. Exceeding it is a 429.

Override a single route with `@Throttle(...)` or `@SkipThrottle()`. Credential endpoints
(`/auth/login`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`,
`/auth/resend-verification-email`) may be **tightened, never loosened** — they are unauthenticated and
enumerable.

Every public `POST /auth/*` route carries `@Throttle(AuthThrottle)`: **5 calls a minute per client**
(`libs/common/src/throttler/throttle-policies.ts`).

The client is identified by IP. Behind a reverse proxy set `TRUST_PROXY` to the number of hops, or
every client shares the proxy's address and is throttled as one. Counters live in Redis
(`RedisThrottlerStorage`, keys `throttler:<name>:<hash>:hits|blocked`), so every PM2 worker shares
one count per client.

## Transport

- **CORS** comes from `ALLOWED_ORIGINS` / `ALLOWED_METHODS` / `ALLOWED_HEADERS` / `MAX_AGE` /
  `CREDENTIALS`. The default is `http://localhost:3000`; `*` is refused at boot with
  `CREDENTIALS=true` and in production.
- **Helmet** is applied through `@fastify/helmet` with an explicit Content-Security-Policy:
  `default-src 'self'`, `frame-src 'none'`, `object-src 'none'`, `frame-ancestors 'none'`. Note
  `style-src` and `script-src` allow `'unsafe-inline'`, which the Scalar docs UI needs — tighten it if
  you disable `/docs`.
- **Body size** is bounded by Fastify's default limit. Uploads go through the file-upload
  interceptor, which caps size (`maxUploadFile`), keeps only a sanitised basename and short
  extension, and removes a truncated file with a 422.
- **Static files** from `storage/` are served under `/storage` only.

## Input limits

- SQL goes through Prisma with bound parameters only — no `$queryRawUnsafe` / `$executeRawUnsafe`.
  Sort fields and filter keys are checked against exported allow-lists; multi-value filters are
  capped at 50 values.
- `search` and text filters escape `%` and `_` (`StrUtils.escapeLike`) before `contains`, which Prisma
  compiles to `ILIKE` without escaping them, so user text matches literally.
- `page` and `limit` go through `normalizePagination()`: `limit` is clamped to 1–100.
- DTO strings carry `@MaxLength` (255, 100 for role names and permission groups, 72 for passwords),
  id arrays are `@IsArray() @ArrayMaxSize(50) @IsUUID(each)`, and every email field is `@IsEmail`.

## Output and logs

- Mail templates use Handlebars `{{ }}` only, so names and links are HTML-escaped; there is no
  `{{{ }}}` anywhere. The API returns JSON only.
- The mail processor logs the job id and subject, never recipient addresses.

## OpenAPI exposure

`/docs` is mounted only when `API_DOCS_ENABLED=true`. It defaults to `false` and is independent of
`NODE_ENV`, so an environment that never sets it cannot publish the schema. Do not add a `NODE_ENV`
term beside it — an `APP_ENV !== "production"` check publishes the schema on every non-production
deployment, staging included.

## Known gaps

Read [audit-findings.md](./audit-findings.md) before relying on anything here. Open items at the time
of writing include a permission created through the API being unusable by a guard (§P1). The
error-envelope inconsistency in §P11 is resolved except for unmatched GET routes.

The items left open by the 2026-12-04 security sweep (§S13–§S15, §S16) were fixed the same day; see
audit-findings.md.
