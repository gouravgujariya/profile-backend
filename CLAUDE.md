# CLAUDE.md — profile-backend conventions

Read by Claude Code and the AI reviewer agents. Humans: this is the short version of how we write code here.

## What this is

Private Hono API on Cloudflare Workers with D1. No public URL — only the frontend Worker calls it via a service binding. Branches are environments: `dev` (default) → `uat` → `release`; a push to a branch deploys that environment. New work targets `dev` only.

## Commands

- `npm run check` — must pass before every PR (format, lint, typecheck, test, build)
- `npm test` — Vitest in the Workers runtime with a local D1 (migrations auto-applied)
- `npm run types` — regenerate `worker-configuration.d.ts` after any `wrangler.jsonc` change

## Rules

1. **Layers**: `routes/` = HTTP only; `repositories/` = all SQL; `middleware/` = cross-cutting; `lib/` = helpers. No SQL outside repositories.
2. **SQL**: prepared statements with `.bind()` only. Use `db.batch()` for multiple reads.
3. **Types**: use the generated `Env`; never hand-write binding types. No `any`, no `as unknown as`.
4. **Errors**: return the `errorBody()` envelope; never expose internals. Unexpected errors go to `app.onError`.
5. **Logging**: `log(level, message, fields)` — structured JSON, include `requestId`, never secrets or personal data.
6. **Promises**: always `await` or `ctx.waitUntil()`; no floating promises.
7. **Migrations**: new numbered file per change, plus its fingerprint in `test/migrations.test.ts`; never edit applied migrations; must be compatible with the currently deployed code.
8. **Exposure**: keep `workers_dev: false`, `preview_urls: false`, no `routes` in every environment.
9. **Config**: environment differences go in `wrangler.jsonc` `env.<name>`; avoid branching on `APP_ENV` in code.
10. **Tests**: every behaviour change has a test; call the Worker with `exports.default.fetch` from `cloudflare:workers`. If an old test fails, the change broke something that worked: fix the code, or say in the PR why the old behaviour should go. `test/contract.test.ts` holds the JSON the live frontend needs.
11. **Dependencies**: justify every new package; prefer Workers platform APIs.
