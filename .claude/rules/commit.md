---
paths:
  - "/**/*"
---

# Commit Rules

## Pre-commit hook

`.husky/pre-commit` is **not** a `lint-staged` hook — there is no `lint-staged` key in `package.json` and no `lint-staged` dependency. The hook runs these seven commands against the **whole tree**, in order:

```
npm install
npm run format
npm run lint
npx prisma migrate deploy
npx prisma generate
npx tsc --noEmit
npm run build
```

Two consequences that a `lint-staged` hook would not have:

- **`format` and `lint:fix` rewrite files you did not stage.** Check `git status` after the hook and stage or discard what it produced deliberately.
- **It touches the database.** `prisma migrate deploy` applies every pending migration to whatever `DATABASE_URL` points at, and `prisma generate` rewrites the generated client. Committing therefore migrates whichever database your `.env` happens to name.

If you have **already** run `make lint`, `make format`, and `make build` in this session and they passed, you may skip the hook with `git commit -m "..." --no-verify`. Do not use `--no-verify` otherwise unless the user explicitly allows it. If the hook fails, fix the cause and make a **new** commit — never `--amend` over a failed hook.

## Message format

Use Conventional Commits — see the `Commit Changes` workflow in `.claude/commands/commit.md` for the full workflow and type table. Summary must be lowercase after the colon, imperative mood, under 72 chars, no trailing period.

## Staging

- Stage by explicit path, never `git add -A` or `git add .`. One logical change per commit; formatting churn in files the change did not otherwise touch is its own `style` or `chore` commit.
- A schema change ships in the same commit as its migration.
- Commit only when the user asks. Never push, amend, or force anything unless asked.

## Never commit

`.env` files (`.env.example` is fine), secrets, keys or tokens (also not in config defaults, seeds or fixtures), `node_modules/`, `dist/`, user uploads, or a generated migration unrelated to the change.
