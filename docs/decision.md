# Decisions

Why the project is set up the way it is. Newest first. A decision here is settled: reopen it with the
owner, not inside an unrelated change (`.claude/rules/contradiction-halt.md`).

## 2026-12-04 — Port from Bun to npm on Node.js 26

**D1. npm on Node.js 26 is the only toolchain.** `bun.lock` is gone; `package-lock.json` is the lock
file, `.nvmrc` pins `26`, `package.json` declares `engines.node >= 26`, CI uses `actions/setup-node`
with `node-version-file: .nvmrc` and `npm ci`. The Makefile, Husky hook and deploy targets call `npm` /
`npx`.

**D2. The project was regenerated with `nest new --package-manager npm` and the code ported in, but it
stays CommonJS bundled by rspack.** The Nest 12 scaffold is ESM (`"type": "module"`, `.js` import
suffixes, `import.meta.dirname`). Moving 7k lines and four path-aliased libraries to ESM would change
every import and the runtime alias resolution for no behavioural gain, so the scaffold contributed the
npm layout, Vitest config and `AGENTS.md`, and the build stays `nest build` with the rspack builder.

**D3. Vitest replaces Jest; tsx replaces ts-node.** Jest 30 pulled a deprecated, vulnerable `glob`
chain and `ts-jest`; the repo had no specs, so switching cost nothing. `vitest.config.mts` and
`vitest.config.e2e.mts` come from the Nest 12 scaffold (`resolve.tsconfigPaths`). The seeders run with
`tsx`, which resolves the tsconfig path aliases without `tsconfig-paths`.

**D4. Zero `npm warn` on install, enforced with overrides and two local shims.**

| Warning | Source | Fix |
| --- | --- | --- |
| `eslint-plugin-import` peer conflict with ESLint 10 (install failed) | direct dependency, registered but no rule used | removed |
| `crypto-js` deprecated | `EncryptionUtils` | replaced by `node:crypto` AES-256-GCM |
| `node-abort-controller` deprecated | `bullmq` (only used when the global is missing) | override to `shims/node-abort-controller`, which re-exports the Node 26 globals |
| `glob` < 14.0.6 (advisories) | `@nestjs-modules/mailer`, `@fastify/static` | `overrides.glob: ^15` |
| `effect` <= 3.22.0 ReDoS | `prisma` CLI via `@prisma/config` | `overrides.effect: ^3.22.6` |
| `dotenv` imported at runtime but declared as a devDependency | `src/main.ts`, `prisma.client.ts` | moved to `dependencies`, so `npm ci --omit=dev` still boots |
| install-script prompts | `esbuild`, `msgpackr-extract`, `fsevents` `prisma`, `@prisma/engines` | approved in `allowScripts`; `@scarf/scarf` telemetry denied |

`prisma generate` needs `DATABASE_URL` set (`prisma.config.ts` reads it); any syntactically valid URL
works for generation.

Remove a shim or override once the upstream package drops the dependency. `npm audit` reports 0
vulnerabilities at the time of writing.

**D5. Held back deliberately.** TypeScript stays on 6 (typescript-eslint and the Nest CLI do not
support 7 yet); `keyv` / `@keyv/redis` stay on 5 (what `cache-manager` 7 is built against);
`@fastify/static` stays on 10 (the peer range of `@nestjs/swagger` and `@nestjs/serve-static`);
`nestjs-i18n` and `@nestjs-modules/mailer` are kept over the 0.0.x first-party `@nestjs/i18n` /
`@nestjs/mail` (the former declares `class-validator@^0.14`, which would itself warn).

**D6. The mailer's "preview-email is not installed" boot log stays.** `@nestjs-modules/mailer` logs it
unconditionally when the optional package is absent; it is a runtime log line, not an install warning,
and installing `preview-email` only for that would add a large dependency tree.

## 2026-12-04 — Validate the environment before build and deploy

**D15. `env:check` runs the app's own envalid schema without booting it** (`scripts/check-env.ts`,
via `tsx`). `make build`, `make deploy-prep`, every `deploy-<env>` target (with `NODE_ENV=<env>`, so
the production rules apply on a production deploy) and CI run it first. It is deliberately **not**
part of `npm run build`: the bundle holds no env values, so a CI or container build must not need a
complete `.env` with real secrets just to compile.

## 2026-12-04 — Security sweep (audit-findings.md §S)

**D7. Superuser stays a role name, but the name is frozen.** Rather than a schema change (an
immutable flag), the services refuse to create, rename, edit or delete the `superuser` role and refuse
any other role taking the name. Non-superusers cannot grant `superuser`, manage a superuser account,
change their own roles, or grant permissions they do not hold.

**D8. Single-use tokens are stored as SHA-256 digests.** No migration was needed (the digest fits the
existing column). Links mailed before the change stop working — acceptable for a template.

**D9. Access tokens default to 15 minutes**, cut from `1d`. They are also revocable now (D11), so
the short lifetime is defence in depth, not the only control.

**D10. Owner decisions on the deferred items (2026-12-04):** revoke access tokens on password change
(D11), make refresh rotation atomic (D12), move throttler counters to Redis (D13). and fix the
permission delete (D14). No logout route was asked for, so none was added.

**D11. Access tokens are bound to a server-side session.** `SessionService` stores `session:<id>` =
`{ sid, jti }` in Redis; both tokens carry the `sid`, and `AuthStrategy` checks it on every request
(one `HGET`). `revokeSession` deletes the hash, so every access and refresh token dies at once. Chosen
over a "tokens issued before" timestamp because `iat` has one-second resolution and a re-login in the
same second as a reset would be ambiguous. One session per user, as before.

**D12. Refresh rotation is a Lua compare-and-set** on the session hash, through a dedicated ioredis
client (`REDIS_CLIENT`, `RedisModule`): `cache-manager` exposes no atomic read-modify-write.

**D13. Throttler storage is our own `RedisThrottlerStorage`**, not `@nest-lab/throttler-storage-redis`:
that package declares `@nestjs/common` / `@nestjs/core` up to 11 as peers and would fail or warn on
Nest 12. The storage is one Lua script over the existing `ioredis` dependency; no package was added.

**D14. RBAC join rows cascade (Prisma).** `UserRole` and `RolePermission` relations are
`onDelete: Cascade` (migration `cascade_rbac_join_rows`), matching the Drizzle twin. Before, deleting a
permission still granted to a role, or a role still held by a user, failed the foreign key and
returned 500 (§S16).
