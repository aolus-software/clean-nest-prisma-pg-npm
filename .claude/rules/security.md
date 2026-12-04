---
paths:
  - "src/**/*.ts"
  - "libs/**/*.ts"
  - ".env.example"
  - "package.json"
---

# Security Baseline

The behaviour is described in `docs/SECURITY.md`; the history is in `docs/audit-findings.md` (§S).
These are the rules a change must not break. Breaking one is a contradiction to raise
(`contradiction-halt.md`), not a judgement call.

## Input

- Every body, query and path value is a DTO or a pipe. Strings carry `@MaxLength` (72 for passwords,
  bcrypt's limit), id arrays are `@IsArray() @ArrayMaxSize(50) @IsUUID("all", { each: true })`, email
  fields are `@IsEmail`, `:id` params take `UuidParamPipe`. The global pipe whitelists and forbids
  unknown fields; never turn that off.
- SQL only through Prisma with bound parameters. No `$queryRawUnsafe` / `$executeRawUnsafe`, and
  `$queryRaw` only as a tagged template. Sort fields and filter keys come from the exported
  allow-lists (`repository.md`).
- Every user-supplied `contains` / `startsWith` value goes through `StrUtils.escapeLike()`: Prisma
  compiles them to `ILIKE` without escaping, so `%` and `_` would act as wildcards.
- List endpoints read `page` / `limit` through `normalizePagination()` — `limit` never exceeds
  `maxPaginationLength` (100).
- Uploads go through `FileUploadInterceptor`: one file, `maxUploadFile` bytes, a mimetype allow-list,
  and a generated or sanitised file name. Never build a filesystem path from `file.filename`.

## Authorization

- Guards are global and default-deny (`routes.md`). A new authenticated route carries
  `@PermissionAuth` or `@RoleAuth`.
- A management permission is never a path to superuser. User writes go through
  `UsersService.assertCanManage`; role writes through `RolesService.assertNotSuperuserName` and
  `assertCanGrant`. A new path that assigns roles or permissions, or edits another account, applies
  the same checks.
- Any write that changes what a user may do drops the cached `UserInformation` of every affected
  user (user, role and permission paths all do); any write that changes credentials or ends an
  account calls `CacheService.revokeSession(id)`.

## Auth and tokens

- Unauthenticated auth routes answer the same whether or not the address exists — login, register,
  forgot-password, resend. Failed login runs the dummy bcrypt comparison.
- Every public `POST /auth/*` route carries `@Throttle(AuthThrottle)`. A new one does too.
- Single-use tokens come from `HashUtils.generateToken()`; only `HashUtils.hashToken(token)` is
  written or looked up. Consume them with a conditional update on `used_at IS NULL` inside the
  transaction, and retire the user's other outstanding tokens of the same kind.
- Never use `Math.random()` for anything security-relevant; use `node:crypto`
  (`StrUtils.random()` / `uuid()` already do).
- JWTs are HS256 only, on sign and verify. Secrets are >= 32 characters; the two JWT secrets differ.
- Every access and refresh token carries the session id from `SessionService`; `AuthStrategy`
  checks it on every request and refresh rotates the `jti` atomically. Never mint a token outside
  `AuthService.issueTokens`, and never read or write `session:<id>` except through `SessionService`.
- Throttler counters stay in Redis (`RedisThrottlerStorage`).

## Configuration

- New secrets use the `secret` validator in `libs/config/src/env/index.ts`; `.env.example` holds a
  `change-me-...` placeholder, never a working value.
- `ALLOWED_ORIGINS=*` is refused with credentials and in production; keep that check.
- `/docs` is mounted only behind `API_DOCS_ENABLED` (default `false`).

## Output and logs

- Mail templates use `{{ }}`, never `{{{ }}}`. The API returns JSON through `ResponseHandler`.
- Errors never carry stack traces, SQL or secrets; `handleError` returns a generic 500 for anything
  that is not an `HttpException`.
- Never log passwords, tokens, secrets or email addresses. Ids are fine.

## Dependencies

- `npm audit` must report 0 vulnerabilities and `npm ci` must print no `npm warn` before a commit. A
  known issue is accepted only by the owner, recorded in `docs/decision.md`.
- Fix a deprecated or vulnerable transitive package with a version bump first, an `overrides` entry
  second, and a local shim in `shims/` last — and record which in `docs/decision.md`.
- New packages with install scripts are approved by name in `allowScripts`; telemetry stays denied.
