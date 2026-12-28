# profile-backend

[![CI](https://github.com/gouravgujariya/profile-backend/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/gouravgujariya/profile-backend/actions/workflows/ci.yml) [![Deploy](https://github.com/gouravgujariya/profile-backend/actions/workflows/deploy.yml/badge.svg?branch=release)](https://github.com/gouravgujariya/profile-backend/actions/workflows/deploy.yml) [![CodeQL](https://github.com/gouravgujariya/profile-backend/actions/workflows/codeql.yml/badge.svg?branch=dev)](https://github.com/gouravgujariya/profile-backend/actions/workflows/codeql.yml)

Private JSON API for the profile website — a Cloudflare Worker (Hono) backed by D1.

> **Branches are environments.** `dev` (default) → `uat` → `release`. Work lands in `dev` through pull requests and is promoted forward with PRs `dev → uat → release` — see [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md).

The backend has **no public URL**. It is reachable only from the matching frontend Worker through a service binding. Call it through the website: `https://profile-web-<env>.gouravgujariya.workers.dev/api/...`

## API

| Method | Path           | Response                                                                        |
| ------ | -------------- | ------------------------------------------------------------------------------- |
| `GET`  | `/api/health`  | `{ "status": "ok", "env": "dev", "database": "ok" }` (503 if D1 is unreachable) |
| `GET`  | `/api/profile` | `{ fullName, headline, bio, location, links: [{label, url}], updatedAt }`       |

Errors always use `{ "error": { "code", "message", "requestId" } }`. Only `GET` and `HEAD` are accepted, plus `POST` on `/api/campaigns` and `/api/waitlist` (others → 405 with an `Allow` header).

### Company websites and campaigns

Enter any website; the API checks that it exists, reads it and saves what it says. From that it can write a cold email campaign. It is a draft: nothing is ever sent.

| Method | Path                       | Does                                                                                                      |
| ------ | -------------------------- | --------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/campaigns`           | `{ website, companyName? }` → checks the website, reads it, saves and returns the result (201)            |
| `POST` | `/api/campaigns/:id/write` | Writes the campaign with Claude from the saved text. Calling it again returns the saved campaign for free |
| `GET`  | `/api/campaigns/:id`       | What was saved and, once written, the campaign. There is no list endpoint                                 |

Reading a website:

1. Public DNS says whether the domain exists. If not: `website_not_found`.
2. The home page is fetched (then `www.` if the bare address is down), plus up to 5 key pages. A website that refuses automated reading is not worked around: `website_unreachable`.
3. When the home page has almost no text, it is opened once in [Cloudflare Browser Run](https://developers.cloudflare.com/browser-run/), a hosted Chrome that runs its JavaScript. Workers Free includes 10 minutes of it per day.
4. Whatever was found is saved in the `campaign` table, even if it is only a title.

Reading and writing are two calls so each stays inside the CPU limit of Workers Free, and saving works without an AI key. The AI step needs the `ANTHROPIC_API_KEY` secret and both steps have a daily cap: see [docs/RUNBOOK.md](docs/RUNBOOK.md#company-campaigns).

### Waitlist

| Method | Path            | Does                                                                                                   |
| ------ | --------------- | ------------------------------------------------------------------------------------------------------ |
| `POST` | `/api/waitlist` | `{ email, plan }` (`free`, `starter` or `pro`) → saves who wants to be first, returns `{ plan }` (201) |

The list can't be read through the API, a known address gets the same answer as a new one, and addresses are never logged. No email is sent: see [docs/RUNBOOK.md](docs/RUNBOOK.md#waitlist) for reading the list and removing someone.

## Project structure

```
├── src/
│   ├── index.ts                 # Worker entry point (export default { fetch })
│   ├── app.ts                   # Hono app: global middleware, routes, error handling
│   ├── types.ts                 # Hono context + public API types
│   ├── routes/                  # HTTP layer only — one file per resource
│   │   ├── campaigns.ts
│   │   ├── health.ts
│   │   ├── profile.ts
│   │   └── waitlist.ts
│   ├── repositories/            # ALL SQL lives here (prepared statements only)
│   │   ├── campaign-repository.ts
│   │   ├── profile-repository.ts
│   │   └── waitlist-repository.ts
│   ├── middleware/              # Cross-cutting concerns (method allow-list, access log, body limit)
│   └── lib/                     # Shared helpers (logger, errors, website reader, campaign writer)
├── migrations/                  # D1 schema — numbered, append-only
├── test/                        # Vitest, running inside the Workers runtime with local D1
├── scripts/smoke-test.sh        # Post-deploy check used by CI
├── wrangler.jsonc               # Worker config; env.dev / env.uat / env.release
├── worker-configuration.d.ts    # GENERATED by `npm run types` — do not edit
├── docs/                        # Architecture, environments, runbook
└── .github/                     # CI/CD workflows, AI reviewer checklists, templates
```

## Local development

Requirements: Node.js 22 (`nvm use`), npm.

```bash
npm ci
npm run db:migrate:local   # create + migrate the local D1 database
npm run dev                # http://localhost:8787/api/profile (local env, local D1)
```

| Script                                | Does                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `npm run check`                       | Everything CI runs: format check, lint, typecheck, tests, build        |
| `npm test` / `npm run test:watch`     | Tests in the Workers runtime                                           |
| `npm run types`                       | Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc` |
| `npm run db:migrations:new -- <name>` | Create a new migration file                                            |
| `npm run format`                      | Auto-format                                                            |

## What the tests protect

| If this fails              | Something that worked is now broken                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `test/api.test.ts`         | Health, profile, security headers, allowed methods                                         |
| `test/contract.test.ts`    | The exact JSON the live frontend needs, and one feature failing without hurting the others |
| `test/campaigns.test.ts`   | The campaign steps, daily caps, and never paying for the AI twice                          |
| `test/waitlist.test.ts`    | Sign-ups: valid addresses only, one row per person, daily limit, and nothing leaking       |
| `test/website.test.ts`     | Reading websites, and refusing private addresses                                           |
| `test/migrations.test.ts`  | Upgrading an older database without losing data; applied migrations stay unchanged         |
| `test/config.test.ts`      | Each environment keeps its own database and the backend stays private                      |
| End-to-end check on the PR | The site as a visitor uses it (the tests live in `profile-frontend/e2e`)                   |

## Adding an endpoint

1. Add SQL in `src/repositories/…` (prepared statements, typed row interfaces).
2. Add a route file in `src/routes/…` and mount it in `src/app.ts`.
3. Add tests in `test/…` that call the Worker via `exports.default.fetch`.
4. To accept `POST` on a new path, extend `allowMethods` in `app.ts` **and** the frontend proxy, and add validation and a limit (the site has no login).

## Deployment

A push to `dev`, `uat` or `release` (i.e. a merged PR) runs [`deploy.yml`](.github/workflows/deploy.yml): quality gate → D1 restore point + `wrangler d1 migrations apply --remote` → `wrangler deploy --env <branch>` → smoke test (automatic Worker rollback if it fails). Release deploys need manual approval. Rollback and other procedures: [docs/RUNBOOK.md](docs/RUNBOOK.md).

## More

- [Architecture](docs/ARCHITECTURE.md) · [Environments & promotion](docs/ENVIRONMENTS.md) · [Runbook](docs/RUNBOOK.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Conventions for humans & AI agents](CLAUDE.md)
