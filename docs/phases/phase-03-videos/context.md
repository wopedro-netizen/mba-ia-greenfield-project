---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-14T20:29:06-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T20:43:25-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-12-14T20:29:12-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-14T20:29:12-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-14T20:29:12-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-14T20:29:12-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-14T20:29:12-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-14T20:29:06-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** edição de título, descrição, categoria e thumbnail customizada; visibilidade público/unlisted; publicação; painel do canal (Fase 04). Página com player, sugestões e contagem de visualizações (Fase 05). Telas em `next-frontend/`.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — telas de upload e player ficam para uma fase posterior; esta fase entrega só o backend.

**Sequencing notes:** Depends on Fase 01 — Configuração Base do Projeto and Fase 02 — Cadastro, Login e Gerenciamento de Conta. Project-plan attention points: the upload must be resumable after a connection failure; the video URL must be short and unique.

**Neighbors (for boundary detection only):** Fase 02 (prior), Fase 04 — Gerenciamento de Vídeos e Canal (next).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Job Queue Technology | decided | A (BullMQ + Redis) | @nestjs/bullmq@^11.0.5, bullmq@^6.7.14, ioredis@^5.11.1 |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Backend | Object Storage Client, Layout and Addressing | decided | A (AWS SDK v3, one private bucket, internal and public endpoints) | @aws-sdk/client-s3@^3.1190.0, @aws-sdk/s3-request-presigner@^3.1190.0 |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Cross-layer | Upload Strategy for Files up to 10GB | decided | A (S3 multipart upload with presigned part URLs) | @aws-sdk/client-s3@^3.1190.0, @aws-sdk/s3-request-presigner@^3.1190.0 |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Cross-layer | Unique Video URL Identifier | decided | A (Random 11-character base64url id with a unique constraint) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Worker Runtime | decided | A (Separate process, same codebase) | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Metadata and Thumbnail Extraction | decided | A (`ffprobe`/`ffmpeg` as child processes reading a presigned URL) | — |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Backend | Status Lifecycle, Retry and Failure Handling | decided | A (Status column with guarded transitions, queue retries and repeatable completion) | — |
| phase-03-videos/TD-08 | technical-decisions-phase-03-videos.md | Cross-layer | Streaming and Download Delivery | decided | A (API redirects to a presigned storage URL) | @aws-sdk/client-s3@^3.1190.0, @aws-sdk/s3-request-presigner@^3.1190.0 |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md`

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-02 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-05 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-03 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-03, phase-03-videos/TD-07 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-06, phase-03-videos/TD-07 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-02, phase-03-videos/TD-06 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-04 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-08 |
| Download do vídeo pelo usuário | phase-03-videos/TD-08 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** **Option A (BullMQ + Redis)** — It covers the exact needs of long media jobs (backoff, unrecoverable failures, stalled recovery) without custom code and has first-party NestJS support. The transactional advantage of pg-boss is real, but the dual write is small here and is closed by making upload completion repeatable (TD-07). RabbitMQ would mean building retry by hand for routing features we do not use. `@nestjs/bullmq` stays on the 11.x line to match NestJS 11.

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.14`, `ioredis@^5.11.1`

### phase-03-videos/TD-02

**Recommendation:** **Option A** — It keeps one codebase for MinIO and S3 and leaves access control in the API, which Phase 04 needs. For the development server, pin `bitnamilegacy/minio:2025.7.23-debian-12-r5`: it is multi-arch, ships `mc` and creates the bucket from an environment variable. It is frozen and unmaintained, which is acceptable for a local container that is never exposed in production, where Amazon S3 is used.

**Libraries:** `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`

### phase-03-videos/TD-03

**Recommendation:** **Option A** — It is the only option that satisfies both the 10GB limit and "sem impacto na performance", and it gives resume for free. Parameters: limit of 10 GiB (10 × 1024³ bytes); fixed part size of 16 MiB (640 parts at the limit, well under the 10,000-part maximum and above the 5 MiB minimum); up to 100 part URLs per request; part URLs valid for 1 hour and renewable. Completion checks that the stored parts add up to the declared size. Abandoned uploads expire in the storage: MinIO does not implement the `AbortIncompleteMultipartUpload` lifecycle rule, so development uses `MINIO_API_STALE_UPLOADS_EXPIRY=168h` (the default of 24h is short for 10GB on a slow link); production uses the S3 lifecycle rule.

**Libraries:** `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`

### phase-03-videos/TD-04

**Recommendation:** **Option A** — Same length as a YouTube id, no dependency, and the database constraint gives the "sem conflito" guarantee. The public id is the only identifier used in routes and responses; the uuid stays internal (primary key, storage keys and job payload).

**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** **Option A** — It delivers the container boundary of the architecture at the lowest cost. The API enqueues and never processes; the worker processes and never serves HTTP.

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** **Option A** — Cost is proportional to what is read, not to the file size. Security: the container demuxers are restricted with `-format_whitelist mov,matroska,webm`, which blocks playlist formats such as HLS that could make FFmpeg open internal addresses; an HLS file is refused with "Format not on whitelist" **(verified)**. The thumbnail frame is taken at 10% of the duration, to avoid the black first frame common in videos, and scaled down to at most 1280 pixels wide.

**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** **Option A** — It reaches a consistent state with the pieces already chosen. The producer connection disables the offline queue, so an unavailable Redis fails fast instead of hanging the request. An outbox can be added later without changing the API contract if more event types appear.

**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** **Option A** — Matches the architecture ("streams from Object Storage") and keeps the API out of the data path. URLs for streaming and download last 6 hours, so a long video can be watched and a 10GB download can finish on a slow link; thumbnails use the same mechanism. HLS can be added later as a new processing output.

**Libraries:** `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Topic:** Configuration Module Approach

**Decision:** A (@nestjs/config)

**Recommendation:** **Option A (@nestjs/config)** — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** —

### phase-01-configuracao-base/TD-02

**Topic:** Environment Variable Validation Strategy

**Decision:** A (Joi)

**Recommendation:** **Option A (Joi)** — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** —

### phase-01-configuracao-base/TD-03

**Topic:** Configuration Organization

**Decision:** B (Namespaced with registerAs)

**Recommendation:** **Option B (Namespaced/grouped with registerAs)** — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Topic:** Sharing Config Between NestJS App and TypeORM CLI

**Decision:** A (Shared registerAs factory)

**Recommendation:** **Option A (Shared registerAs factory)** — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** —

### phase-02-auth/TD-02

**Topic:** Auth Library Approach

**Decision:** B (Custom guards with @nestjs/jwt only)

**Recommendation:** **Option A (@nestjs/passport)** — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Libraries:** —

### phase-02-auth/TD-06

**Topic:** Request Validation Library

**Decision:** A (class-validator + class-transformer)

**Recommendation:** **Option A (class-validator + class-transformer)** — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** —

### phase-02-auth/TD-07

**Topic:** Error Response Standardization

**Decision:** A (Custom Domain Exception Filter)

**Recommendation:** **Option A (Custom Domain Exception Filter)** — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Topic:** Rate Limiting Strategy

**Decision:** A (@nestjs/throttler)

**Recommendation:** **Option A (@nestjs/throttler)** — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** —

### openapi-docs-nestjs/TD-01

**Topic:** OpenAPI Documentation Tooling

**Decision:** A (@nestjs/swagger + CLI plugin)

**Recommendation:** **Option A (`@nestjs/swagger`)** — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.

**Libraries:** @nestjs/swagger

### openapi-docs-nestjs/TD-02

**Topic:** OpenAPI Spec Artifact Strategy

**Decision:** C (Runtime UI + openapi.json exportado)

**Recommendation:** **Option C (Ambos)** — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Topic:** Production Exposure Policy for Swagger UI

**Decision:** B (Apenas em dev/staging via env flag)

**Recommendation:** **Option B (Apenas em dev/staging)** — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_
- Every route is protected by the global `JwtAuthGuard`; anonymous routes opt out with `@Public()`. The current user comes from `@CurrentUser()` as `{ sub, email }`. _(from phase 02)_
- Business errors are `DomainException` subclasses with a stable code; the global filter answers `{ statusCode, error, message }`. _(from phase 02)_
- Requests are validated by a global `ValidationPipe` with `whitelist`, `forbidNonWhitelisted` and `transform`. _(from phase 02)_
- The global `ThrottlerGuard` limits every route to 10 requests per minute per IP. _(from phase 02)_
- Each user owns exactly one channel (`channels.user_id` unique), created on registration. _(from phase 02)_
- Entities use uuid primary keys, snake_case columns and `created_at`/`updated_at`; schema changes go through TypeORM migrations. _(from phase 02)_
- Controllers document every response with `@nestjs/swagger`; `openapi.json` is exported and committed. _(from openapi-docs-nestjs)_

## Inherited Deferred Capabilities

_No inherited deferred capability applies to `nestjs-project/`._

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | TD refs |
|------------|--------|-----------|---------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-02 |
| Serviço de processamento em segundo plano (filas) | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-01, phase-03-videos/TD-05 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-03 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-03, phase-03-videos/TD-07 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-06, phase-03-videos/TD-07 |
| Geração automática de thumbnail a partir de um frame do vídeo | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-02, phase-03-videos/TD-06 |
| URL única por vídeo, sem conflito com outros vídeos | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-04 |
| Reprodução via streaming (sem necessidade de download completo) | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-08 |
| Download do vídeo pelo usuário | non-ui | Delivered as backend API or infrastructure; the screens belong to later phases. | phase-03-videos/TD-08 |

## Testing Requirements

_(from testing-guide skill(s))_

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity | Integration: constraints, defaults, relations |
| Service with branching + DB | Unit: branch logic + Integration: DB contract |
| Service with side-effect dependency (storage, queue) | Integration against the real service in Compose |
| Queue processor | Unit + Integration (real DB, storage and FFmpeg) |
| Module with configured imports | Compilation test |
| Controller | E2E only |
| DTO | E2E: one validation wiring test per endpoint |
| Migration | Integration: apply and revert |
