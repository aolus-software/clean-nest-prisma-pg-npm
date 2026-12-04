---
paths:
  - "src/**/*.ts"
  - "libs/**/*.ts"
---

# Clean Code Rules

## Formatting

Tabs for indentation, double quotes, semicolons (Prettier-enforced). Run `make format` / `make lint` before committing; let ESLint fix issues rather than suppressing rules.

## Types

- Explicit return type on every function. Explicit parameter types — no implicit `any`.
- Declare nullable/union variables with their type explicitly (`const user: UserDetail | null = ...`).
- `any` is forbidden except `catch (err: unknown)`. Do not cast, widen, or return `any`.
- Prefer Prisma's generated types (`Prisma.UserWhereInput`, `UserStatus`, `Prisma.TransactionClient`, ...) over hand-rolled shapes.
- No unused variables and no variable shadowing.

## Comments

- One block comment above a function, class, or non-obvious logic block — explaining the *what/why*, not the *how*.
- No line-by-line comments narrating individual statements. If a block needs a comment per line, extract a named function instead.
- No commented-out code: delete it, git remembers.

## General

- No emojis, icons, or decorative symbols in code, comments, or generated files.
- No `console.*` — use `LoggerUtils` from `@utils`.
- Prefer `async/await` over raw promise chains. Every promise is awaited, returned, or explicitly handled (`void` only where the callee never rejects).
- Handle errors explicitly — no empty `catch`, no swallowed exception without a log line and a reason. Controllers already route errors through `ResponseHandler.handleError`; don't wrap more than that.
- Never log a password, token, secret, or a whole request body or config object.
- Name constants instead of leaving magic values; keep each file to one job.
- Follow the pattern the surrounding code already uses before introducing a new one.
- Do not create separate docs, README updates, or changelogs unless explicitly asked.
