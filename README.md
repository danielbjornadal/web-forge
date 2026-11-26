# Web Forge

Web Forge stores websites as data: agents create sites over MCP, a shared renderer serves them, and owners edit them in a Studio. This repository holds the foundation: the content schema, the Postgres database with its migrations and seed, S3-compatible file storage and an API with health checks.

## Prerequisites

- Node.js 24 (`.nvmrc`) and npm 11
- Docker with Compose, for Postgres, RustFS (S3) and Mailpit in development

## Quick start

```sh
npm ci
cp .env.example .env
docker compose up -d
npm run db:migrate
npm run db:seed
npm run dev
```

`npm run db:seed` creates the workspace `demo` and its site `demo` (a bakery in Bergen) and prints the site's id. Running it again creates nothing new: it keeps the site's id and preview token and restores the demo pages and settings to the seed content.

The API then answers on <http://localhost:3100/healthz> (the process runs) and <http://localhost:3100/readyz> (Postgres and the storage bucket answer as well; `503` with the failed check otherwise).

## Layout

| Path               | Package          | What it is                                                                                                                                                |
| ------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`         | `@forge/api`     | Hono API: `src/routes/` for route modules, `src/services/` for services, `createApp(deps)` in `src/app.ts`, settings in `src/config.ts`                   |
| `packages/schema`  | `@forge/schema`  | The content contract in zod: field vocabulary, theme tokens, section types, site document and its validation. Runs in Node and the browser                |
| `packages/db`      | `@forge/db`      | Drizzle schema, migrations in `drizzle/`, the migrate and seed scripts, the renderer's queries (`@forge/db/renderer`), test helpers (`@forge/db/testing`) |
| `packages/storage` | `@forge/storage` | S3 client factory and bucket check                                                                                                                        |
| `packages/config`  | `@forge/config`  | `loadConfig()`: environment variables validated with zod, failing with a list of every problem                                                            |
| `docker/`          |                  | Files mounted into the development containers                                                                                                             |

Packages export their TypeScript source. The API runs it with `tsx` in development, and `npm run build -w @forge/api` bundles the API with the `@forge/*` packages into `apps/api/dist/`, which `npm run start -w @forge/api` runs.

## Scripts

| Script                | Does                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `npm run dev`         | Starts the API with reload on change, reading `.env`                                        |
| `npm run typecheck`   | Type-checks every workspace                                                                 |
| `npm run lint`        | Biome lint and format check                                                                 |
| `npm run format`      | Formats with Biome                                                                          |
| `npm test`            | Runs every test with Vitest, reading `.env`. The `db` tests need Postgres (see below)       |
| `npm run db:generate` | Generates a migration in `packages/db/drizzle/` from changes to `packages/db/src/schema.ts` |
| `npm run db:migrate`  | Applies pending migrations to `DATABASE_URL`                                                |
| `npm run db:seed`     | Creates or restores the demo site in `DATABASE_URL`                                         |

## Development services and ports

`docker-compose.yml` is for development only: its credentials are fixed and documented below, so it publishes every port on `127.0.0.1` and the services cannot be reached from other machines.

| Service        | Address                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------- |
| API            | <http://localhost:3100> (`npm run dev`, not a container)                                      |
| Postgres       | `localhost:55432`, user and password `forge`, databases `forge` and `forge_test`              |
| RustFS S3 API  | <http://localhost:59000>, access key `forge`, secret `forge-dev-secret`, bucket `forge-media` |
| RustFS console | <http://localhost:59001>                                                                      |
| Mailpit SMTP   | `localhost:51025`                                                                             |
| Mailpit inbox  | <http://localhost:58025>                                                                      |

The databases are created when the Postgres volume is first created, and the one-shot `rustfs-init` service creates the bucket. To start over with empty services, run `docker compose down -v` and the quick start again.

## Configuration

`.env.example` lists every variable with a development value that matches `docker-compose.yml`. The API (`apps/api/src/config.ts`) and the database scripts (`packages/db/src/config.ts`) validate their variables at start-up and exit with a list of every one that is missing or invalid. An empty value counts as unset, and a variable set in the environment takes precedence over `.env`.

| Variable               | Default                                             | Read by                      | Value                                                                     |
| ---------------------- | --------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| `DATABASE_URL`         | required                                            | API, `db:migrate`, `db:seed` | `postgres://` or `postgresql://` URL                                      |
| `TEST_DATABASE_URL`    | `postgres://forge:forge@localhost:55432/forge_test` | `npm test`                   | Postgres URL of a database whose name ends in `_test`; the tests empty it |
| `NODE_ENV`             | `development`                                       | API                          | `development`, `test` or `production`                                     |
| `LOG_LEVEL`            | `info`                                              | API                          | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`            |
| `API_HOST`             | `0.0.0.0`                                           | API                          | Interface to listen on                                                    |
| `API_PORT`             | `3100`                                              | API                          | Port to listen on                                                         |
| `S3_ENDPOINT`          | required                                            | API                          | URL of the S3 API                                                         |
| `S3_REGION`            | `us-east-1`                                         | API                          | Region                                                                    |
| `S3_ACCESS_KEY_ID`     | required                                            | API                          | Access key                                                                |
| `S3_SECRET_ACCESS_KEY` | required                                            | API                          | Secret key                                                                |
| `S3_BUCKET`            | required                                            | API                          | Bucket for files; `/readyz` checks that it exists and is accessible       |
| `S3_FORCE_PATH_STYLE`  | `true`                                              | API                          | `true`, `false`, `1` or `0`; RustFS needs path-style addressing           |

## Development

### Tests

Run one project's tests with `npx vitest run --project <name>` (projects: `schema`, `db`, `api`). The `db` tests run against Postgres, so `docker compose up -d` must be running: the run first migrates the database of `TEST_DATABASE_URL` and fails with a hint when it cannot reach it. The test files run one after another, since each one empties every table before it starts. A test file gets the database with `testDatabaseUrl()` and empties it with `truncateAll()`, both from `@forge/db/testing`.

### Adding a migration

1. Change the tables in `packages/db/src/schema.ts`.
2. Run `npm run db:generate`, or `npm run generate -w @forge/db -- --name <slug>` to name the file. drizzle-kit writes the next numbered SQL file to `packages/db/drizzle/` and updates `drizzle/meta/`.
3. Read the generated SQL, then apply it with `npm run db:migrate`. Commit the SQL file together with the `meta/` changes.

A migration that drizzle-kit cannot generate, such as a trigger or a data backfill, starts as an empty file from `npm run generate -w @forge/db -- --custom --name <slug>`. `db:migrate` holds a Postgres advisory lock, so several processes that start at once apply each migration only once.
