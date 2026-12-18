# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, Redis, MinIO and the `video-worker` consumer) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `docker compose ps minio` — expect `healthy` (the healthcheck calls `/minio/health/live`)
- **Video worker:** `docker compose logs video-worker` — expect `Video worker is consuming the processing queue`

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Apply migrations (first time and after pulling new ones)
docker compose exec nestjs-api npm run migration:run

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `video-worker` — same image and code; runs `npm run start:worker:dev` (`src/worker.ts`), the BullMQ consumer that processes videos with FFmpeg. Starts with `docker compose up -d` and restarts until `npm install` has run on a fresh clone. After changing worker code, run `docker compose restart video-worker`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `redis` — Redis 8 with append-only persistence (volume `redis-data`), queue of `video-processing` jobs
- `minio` — S3-compatible storage, API on port `9000`, console on `9001` (user/password from `STORAGE_ACCESS_KEY`/`STORAGE_SECRET_KEY`). Image `bitnamilegacy/minio`, because MinIO stopped publishing official images (`phase-03-videos/TD-02`). Creates the bucket `STORAGE_BUCKET` at startup; abandoned multipart uploads expire after 168h
- `mailpit` — SMTP capture, UI on port `8025`

FFmpeg (`ffmpeg`, `ffprobe`) is installed in the image used by `nestjs-api` and `video-worker`.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker:dev                 # Video worker from source (the video-worker service already runs it)
npm run start:worker                     # Video worker from the compiled build
npm run migration:run                    # Apply pending migrations
npm run openapi:export                   # Regenerate openapi.json after changing endpoints or DTOs (builds first: only `nest build` applies the Swagger plugin)

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose logs video-worker
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently. Both Jest configs set `maxWorkers: 1`, so plain `npm test` is already serial.

Tests use the real Redis and MinIO from Compose. `test/setup-env.ts` (loaded by both Jest configs) gives tests their own queue prefix (`streamtube-test`), so the running `video-worker` container never takes test jobs, and points the public storage endpoint at the internal one, because tests follow presigned URLs from inside the container.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config", <setup-env>]` — the second entry is `<rootDir>/../test/setup-env.ts` in `package.json` and `<rootDir>/setup-env.ts` in `test/jest-e2e.json`. Without `dotenv/config`, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS. Without `setup-env.ts`, tests would share the queue with the `video-worker` container.
- `maxWorkers: 1` — integration and e2e suites share the database, Redis and MinIO.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module
- Two entry points share the code: `src/main.ts` (`AppModule`, HTTP API) and `src/worker.ts` (`WorkerModule`, standalone application context without HTTP). Both use `DatabaseModule` (TypeORM connection) and `QueueModule` (BullMQ connection)

### Modules added in Phase 03

| Module | Path | Responsibility |
|--------|------|----------------|
| `StorageModule` | `src/storage/` | `StorageService` over the AWS SDK v3: multipart upload, presigned part/GET URLs, object reads and writes. Two clients: internal endpoint for requests, public endpoint only to sign URLs for clients |
| `QueueModule` | `src/queue/` | Shared BullMQ connection (`REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`) |
| `VideosModule` | `src/videos/` | `Video` entity, `VideosController`, `VideosService` (drafts, ownership, public reads), `VideoUploadsService` (multipart flow), `VideoPlaybackService` (stream/download/thumbnail URLs) |
| `VideoProcessingQueueModule` | `src/videos/processing/` | Producer side: `VideoProcessingProducer` enqueues `process-video` with the video id as job id (fails fast with 503 when Redis is down) |
| `VideoProcessingModule` | `src/videos/processing/` | Consumer side, loaded only by `WorkerModule`: `VideoProcessor` (BullMQ), `VideoProcessingService`, `MediaService` (`ffprobe`/`ffmpeg` via `execFile`) |

### Video endpoints

| Method and path | Access | Result |
|-----------------|--------|--------|
| `POST /videos` | Authenticated | 201, draft + upload plan (16 MiB parts, up to 10 GiB) |
| `GET /videos/:publicId/upload` | Owner | 200, parts already stored (resume) |
| `POST /videos/:publicId/upload/part-urls` | Owner | 200, presigned `PUT` URLs, up to 100 per call |
| `POST /videos/:publicId/upload/complete` | Owner | 202, `processing`; repeatable |
| `GET /videos/:publicId/status` | Owner | 200, `draft`/`processing`/`ready`/`error` + `processing_error` |
| `GET /videos/:publicId` | Public, ready only | 200, details, duration and metadata |
| `GET /videos/:publicId/stream` | Public, ready only | 302 to the storage, which answers `Range` with 206 |
| `GET /videos/:publicId/download` | Public, ready only | 302 to the storage, attachment with the original name |
| `GET /videos/:publicId/thumbnail` | Public, ready only | 302 to the JPEG thumbnail |

Non-owners get 404, never 403. `VideosController` raises the throttle to 300 requests/minute (the global default is 10). Full contracts and error codes: `docs/phases/phase-03-videos/phase-03-videos.md` → Technical Specifications. Request collection: `api.http`.

### Status lifecycle

`draft` → `processing` → `ready` | `error`. Every transition is a guarded `UPDATE ... WHERE status = <expected>`, because BullMQ delivers jobs at least once. Temporary failures retry 3 times with exponential backoff; unreadable files fail at once with `INVALID_MEDIA` or `NO_VIDEO_STREAM`.

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
