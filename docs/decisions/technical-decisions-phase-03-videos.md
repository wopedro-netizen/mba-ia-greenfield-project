---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-14
scope_description: "Backend foundation for video upload and processing: job queue, object-storage client and layout, 10GB resumable upload, unique public URL, worker runtime, FFmpeg metadata/thumbnail extraction, status lifecycle with failure handling, and streaming/download delivery."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the videos module (upload, status, streaming, download, thumbnail), the processing queue, the background worker and the object-storage integration, all running from `compose.yaml`.
- `next-frontend/` — Frontend deferred: this phase is backend-only. Upload and player screens consume the contracts defined here in a later phase. No open decision in this document.

_Already given (not reopened here):_ the object storage is S3-compatible, MinIO in development and Amazon S3 in production (`docs/diagrams/software-arch.mermaid`). TD-02 decides only **how** it is used.

_Evidence:_ statements marked **(verified)** were reproduced on 2026-12-14 in throwaway containers (Node 25.6.0, AWS SDK 3.1190.0, MinIO 2025.7.23, Debian bookworm FFmpeg) before this document was written. Library facts come from Context7 and the npm registry on the same date.

---

## TD-01: Job Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the message queue as "TBD". The queue carries one kind of job (process one uploaded video), at low volume, with long jobs (seconds to minutes) that need retry with backoff, recovery when a worker dies mid-job, and a worker in another process. It must run from Docker Compose and fit a CommonJS NestJS 11 codebase.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- **How:** Redis container; the API adds jobs through an injected `Queue`; the worker process runs a `@Processor` class extending `WorkerHost`.
- **Pros:** Official NestJS integration. Attempts, exponential backoff, `UnrecoverableError`, stalled-job recovery and job-id deduplication are built in. CommonJS packages, compatible with the current ts-jest setup. Redis image is small.
- **Cons:** Adds one more stateful service. Delivery is at-least-once, so the processor must be idempotent. Writing to PostgreSQL and Redis is a dual write that needs a recovery path. BullMQ 6 requires installing `ioredis` explicitly, and it must stay on 5.x because of the peer range of TypeORM 0.3.

### Option B: RabbitMQ (`@nestjs/microservices` + `amqplib`)
- **How:** RabbitMQ container; the API publishes to a durable exchange; the worker is a Nest microservice acknowledging messages.
- **Pros:** Mature broker with routing, acknowledgements and dead-letter exchanges. Language-agnostic consumers.
- **Cons:** Delayed retry with backoff has to be assembled from TTL and dead-letter queues. No per-job state to inspect. The default consumer acknowledgement timeout (30 minutes) must be tuned for long jobs. Routing features are unused with a single job type.

### Option C: pg-boss (PostgreSQL)
- **How:** Jobs in a schema of the existing PostgreSQL; workers poll with `SKIP LOCKED`.
- **Pros:** No new infrastructure. A job can be inserted in the same transaction as the video row, which removes the dual write.
- **Cons:** No official NestJS module. Version 12 is ESM-only and this project (and its Jest setup) is CommonJS. Puts polling and job churn on the main database, which the architecture keeps separate from the queue container.

**Recommendation:** **Option A (BullMQ + Redis)** — It covers the exact needs of long media jobs (backoff, unrecoverable failures, stalled recovery) without custom code and has first-party NestJS support. The transactional advantage of pg-boss is real, but the dual write is small here and is closed by making upload completion repeatable (TD-07). RabbitMQ would mean building retry by hand for routing features we do not use. `@nestjs/bullmq` stays on the 11.x line to match NestJS 11.

**Decision:** A (BullMQ + Redis)

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.14`, `ioredis@^5.11.1`

---

## TD-02: Object Storage Client, Layout and Addressing

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage itself is given. What is open is the client library, how objects are organised, and which host goes into presigned URLs. A SigV4 signature covers the `host` header, so a URL signed for the Compose service name (`minio`) is useless to a browser outside the Compose network. The server image is also open: MinIO stopped publishing official images (`minio/minio` on Docker Hub and `quay.io/minio/minio` can no longer be pulled, **verified**).

**Options:**

### Option A: AWS SDK v3, one private bucket with prefixes, separate internal and public endpoints
- **How:** `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`. One bucket; keys `videos/{video uuid}/original` and `videos/{video uuid}/thumbnail.jpg`. `STORAGE_ENDPOINT` (Compose service name) is used for server calls and worker URLs; `STORAGE_PUBLIC_ENDPOINT` is used only to sign URLs handed to clients.
- **Pros:** The same code runs against MinIO and Amazon S3. Covers every multipart operation. Everything about one video sits under one prefix. Keys derive from the uuid, never from user input. Private bucket, so access always goes through an API decision.
- **Cons:** Two endpoints to configure. The SDK surface is verbose, so it is wrapped in a `StorageService`.

### Option B: `minio` JavaScript client
- **How:** `minio` package with its own presign helpers.
- **Pros:** Smaller API for simple put/get. Maintained by the MinIO team.
- **Cons:** Presigning individual multipart parts is a low-level operation in it. Ties the code to one vendor while production is Amazon S3.

### Option C: AWS SDK v3, separate public bucket for thumbnails
- **How:** Same client as A, with originals in a private bucket and thumbnails in a world-readable one.
- **Pros:** Thumbnail URLs are stable and CDN-friendly.
- **Cons:** Thumbnails of videos that are not published would be public. Phase 04 introduces visibility rules that this would bypass. Two buckets to provision.

**Recommendation:** **Option A** — It keeps one codebase for MinIO and S3 and leaves access control in the API, which Phase 04 needs. For the development server, pin `bitnamilegacy/minio:2025.7.23-debian-12-r5`: it is multi-arch, ships `mc` and creates the bucket from an environment variable. It is frozen and unmaintained, which is acceptable for a local container that is never exposed in production, where Amazon S3 is used.

**Decision:** A (AWS SDK v3, one private bucket, internal and public endpoints)

**Libraries:** `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`

---

## TD-03: Upload Strategy for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** A 10GB body must not cross the API process. The project plan also asks for the upload to be resumable after a connection failure, and for the video to exist as a draft from the moment the upload starts.

**Options:**

### Option A: S3 multipart upload with presigned part URLs
- **How:** `POST /videos` validates size and type, opens a multipart upload and inserts the draft. The client asks for presigned URLs in batches and sends each part with `PUT` straight to the storage. Completion is called on the API, which reads the part list from the storage itself. To resume, the client asks which parts are already stored.
- **Pros:** The API only exchanges small JSON documents. Parts can be sent in parallel and retried one by one. Resuming is native. `Content-Length` is part of the signature, so a part with the wrong size is refused with 403 by the storage **(verified)**.
- **Cons:** The client has to slice the file. Abandoned uploads leave parts behind and need an expiry.

### Option B: Single presigned `PUT`
- **How:** The API returns one URL and the client sends the whole file.
- **Pros:** Simplest client and server.
- **Cons:** S3 limits a single `PUT` to 5GB, below the requirement. A dropped connection restarts from zero.

### Option C: Streaming through the API (multer/busboy to storage)
- **How:** `multipart/form-data` to the API, piped to the storage.
- **Pros:** One endpoint, no CORS, no client logic.
- **Cons:** All 10GB cross the API, holding a connection and bandwidth for the whole upload. Not resumable. Contradicts the capability.

### Option D: tus protocol server
- **How:** A tus server in front of S3 with a standard resumable client.
- **Pros:** Open protocol, ready-made clients, resumable.
- **Cons:** Bytes still cross our process. One more server component.

**Recommendation:** **Option A** — It is the only option that satisfies both the 10GB limit and "sem impacto na performance", and it gives resume for free. Parameters: limit of 10 GiB (10 × 1024³ bytes); fixed part size of 16 MiB (640 parts at the limit, well under the 10,000-part maximum and above the 5 MiB minimum); up to 100 part URLs per request; part URLs valid for 1 hour and renewable. Completion checks that the stored parts add up to the declared size. Abandoned uploads expire in the storage: MinIO does not implement the `AbortIncompleteMultipartUpload` lifecycle rule, so development uses `MINIO_API_STALE_UPLOADS_EXPIRY=168h` (the default of 24h is short for 10GB on a slow link); production uses the S3 lifecycle rule.

**Decision:** A (S3 multipart upload with presigned part URLs)

**Libraries:** `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`

---

## TD-04: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Every video needs a short, shareable identifier that never collides. The project plan asks for a short and unique URL.

**Options:**

### Option A: Random 11-character base64url id with a unique constraint
- **How:** 8 bytes from Node `crypto.randomBytes` encoded as base64url, stored in `videos.public_id` with a unique constraint; a collision on insert generates another id.
- **Pros:** Short, URL-safe, not enumerable (64 bits). Uniqueness is guaranteed by the database, not by probability. No dependency.
- **Cons:** One extra column and index besides the primary key. Needs a retry path, however unlikely.

### Option B: Expose the uuid primary key
- **How:** `/videos/{uuid}`.
- **Pros:** No extra column.
- **Cons:** 36 characters, not a short URL. Ties the public contract to the internal key.

### Option C: Encoded sequence (Sqids/Hashids)
- **How:** Encode an auto-increment number.
- **Pros:** Very short, no collision by construction.
- **Cons:** Reversible, so videos can be enumerated, which would break "unlisted" videos in Phase 04. Needs a sequence the project does not use and a new dependency.

### Option D: `nanoid`
- **How:** Same idea as A with a library.
- **Pros:** Popular, configurable alphabet.
- **Cons:** Version 6 declares engines that exclude the Node 25 runtime of this project. It replaces one line of standard library.

**Recommendation:** **Option A** — Same length as a YouTube id, no dependency, and the database constraint gives the "sem conflito" guarantee. The public id is the only identifier used in routes and responses; the uuid stays internal (primary key, storage keys and job payload).

**Decision:** A (Random 11-character base64url id with a unique constraint)

---

## TD-05: Worker Runtime

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The C4 diagram has a Video Worker container apart from the API. FFmpeg is CPU-bound and must not compete with HTTP requests. The worker needs the same entities, configuration and storage code as the API.

**Options:**

### Option A: Separate process, same codebase (standalone Nest application context)
- **How:** `src/worker.ts` starts `WorkerModule` with `NestFactory.createApplicationContext`. Compose runs it as the `video-worker` service from the same image. Only `WorkerModule` registers the processor.
- **Pros:** Isolation and independent scaling, as drawn in the architecture. Reuses entities, config and storage without duplication. One image, one test suite.
- **Cons:** Two entry points to keep working. The image carries FFmpeg for the API too.

### Option B: Processor inside the API process
- **How:** Register the `@Processor` in `VideosModule`.
- **Pros:** Nothing else to run.
- **Cons:** Media processing shares CPU and memory with HTTP. A crash takes the API down. Contradicts the architecture diagram.

### Option C: Separate project
- **How:** A new `video-worker/` package with its own dependencies.
- **Pros:** Full isolation of dependencies and image.
- **Cons:** Duplicates entities and configuration or forces a shared package that the monorepo does not have.

**Recommendation:** **Option A** — It delivers the container boundary of the architecture at the lowest cost. The API enqueues and never processes; the worker processes and never serves HTTP.

**Decision:** A (Separate process, same codebase)

---

## TD-06: Metadata and Thumbnail Extraction

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** FFmpeg is given by the architecture. Open points are how to call it from Node and how it reads a source of up to 10GB. The input is an untrusted file uploaded by a user.

**Options:**

### Option A: `ffprobe`/`ffmpeg` as child processes reading a presigned URL
- **How:** `execFile` with an argument array and a timeout. The input is an internal presigned `GET` URL, so FFmpeg fetches only the byte ranges it needs. Probe output is JSON; the thumbnail is one JPEG frame written to stdout and uploaded by the worker.
- **Pros:** No download of 10GB and no temporary disk. No wrapper dependency. No shell, so no command injection. Extracting duration and a frame through a presigned URL works **(verified)**.
- **Cons:** We own argument building and error mapping. FFmpeg error output contains the presigned URL and must not be stored or returned.

### Option B: `fluent-ffmpeg`
- **How:** Fluent wrapper over the same binaries.
- **Pros:** Readable API, many examples.
- **Cons:** Deprecated on npm. Hides the process that we need to control (timeout, error output).

### Option C: Download the file to the worker, then process locally
- **How:** Stream the object to a temporary file and run FFmpeg on it.
- **Pros:** Simple local paths, independent of HTTP range support.
- **Cons:** Up to 10GB of disk and transfer per job, only to read headers and one frame.

**Recommendation:** **Option A** — Cost is proportional to what is read, not to the file size. Security: the container demuxers are restricted with `-format_whitelist mov,matroska,webm`, which blocks playlist formats such as HLS that could make FFmpeg open internal addresses; an HLS file is refused with "Format not on whitelist" **(verified)**. The thumbnail frame is taken at 10% of the duration, to avoid the black first frame common in videos, and scaled down to at most 1280 pixels wide.

**Decision:** A (`ffprobe`/`ffmpeg` as child processes reading a presigned URL)

---

## TD-07: Status Lifecycle, Retry and Failure Handling

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The video must show in the database where it is: draft, processing, ready or error. The queue delivers at least once (TD-01), the worker can die mid-job, and PostgreSQL, Redis and the storage do not share a transaction.

**Options:**

### Option A: Status column with guarded transitions, queue retries and repeatable completion
- **How:** Enum `draft → processing → ready | error`. Each transition is an `UPDATE ... WHERE status = <expected>`, so a duplicated job or request changes nothing. Upload completion marks `processing` and then enqueues with the video id as job id; calling it again while `processing` enqueues again, and the job id removes duplicates. Temporary failures retry 3 times with exponential backoff; an unreadable file fails at once (`UnrecoverableError`). The last failure sets `error` with a stable `processing_error` code.
- **Pros:** The database is the only source of truth for clients. Safe under duplicates. If Redis is down when the upload completes, the client repeats the call and nothing is lost.
- **Cons:** Recovery from a failed enqueue depends on the client repeating the call.

### Option B: Transactional outbox
- **How:** Write an event row in the same transaction as the status change; a relay publishes it to the queue.
- **Pros:** The enqueue is never lost, without help from the client.
- **Cons:** One more table and one more polling process for a single event type.

### Option C: Read the status from the queue
- **How:** Expose the BullMQ job state to clients.
- **Pros:** No status column to maintain.
- **Cons:** Job data is temporary, and the project plan and Phase 04 need the status in the database.

**Recommendation:** **Option A** — It reaches a consistent state with the pieces already chosen. The producer connection disables the offline queue, so an unavailable Redis fails fast instead of hanging the request. An outbox can be added later without changing the API contract if more event types appear.

**Decision:** A (Status column with guarded transitions, queue retries and repeatable completion)

---

## TD-08: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Playback must start without downloading the file, which needs HTTP Range and `206 Partial Content`. In the architecture the frontend streams from the object storage. Access still has to be decided by the API, because only ready videos can be watched and Phase 04 adds visibility.

**Options:**

### Option A: API redirects to a presigned storage URL
- **How:** `GET /videos/{public_id}/stream` checks the video and answers `302` to a short-lived presigned `GET`. The storage serves the bytes and handles `Range`. Download is the same with `Content-Disposition: attachment` signed into the URL.
- **Pros:** No video byte crosses the API. Native range support: `Range` is answered with 206 and `Content-Range` **(verified)**. The public URL is stable, works directly in `<video src>`, and access is re-checked on each request.
- **Cons:** Whoever holds the presigned URL can use it until it expires. Clients must follow redirects (browsers and players do).

### Option B: API proxies ranges
- **How:** The API forwards `Range` to the storage and pipes the answer with 206.
- **Pros:** The storage is never exposed. Access can be cut at any moment.
- **Cons:** All playback traffic crosses the API, the bottleneck avoided on upload. Contradicts the architecture diagram.

### Option C: HLS/DASH with transcoding
- **How:** The worker produces segments in several qualities and a playlist.
- **Pros:** Adaptive quality, best experience on unstable networks.
- **Cons:** Multiplies processing time and storage. Adaptive bitrate is not a requirement of the project plan.

**Recommendation:** **Option A** — Matches the architecture ("streams from Object Storage") and keeps the API out of the data path. URLs for streaming and download last 6 hours, so a long video can be watched and a 10GB download can finish on a slow link; thumbnails use the same mechanism. HLS can be added later as a new processing output.

**Decision:** A (API redirects to a presigned storage URL)

**Libraries:** `@aws-sdk/client-s3@^3.1190.0`, `@aws-sdk/s3-request-presigner@^3.1190.0`

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Backend | Job Queue Technology | BullMQ + Redis | A (BullMQ + Redis) |
| TD-02 | Backend | Object Storage Client, Layout and Addressing | AWS SDK v3, one private bucket, two endpoints | A (AWS SDK v3, one private bucket, internal and public endpoints) |
| TD-03 | Cross-layer | Upload Strategy for Files up to 10GB | S3 multipart with presigned parts | A (S3 multipart upload with presigned part URLs) |
| TD-04 | Cross-layer | Unique Video URL Identifier | Random 11-character base64url id | A (Random 11-character base64url id with a unique constraint) |
| TD-05 | Backend | Worker Runtime | Separate process, same codebase | A (Separate process, same codebase) |
| TD-06 | Backend | Metadata and Thumbnail Extraction | Child processes over a presigned URL | A (`ffprobe`/`ffmpeg` as child processes reading a presigned URL) |
| TD-07 | Backend | Status Lifecycle, Retry and Failure Handling | Guarded transitions with queue retries | A (Status column with guarded transitions, queue retries and repeatable completion) |
| TD-08 | Cross-layer | Streaming and Download Delivery | Redirect to a presigned URL | A (API redirects to a presigned storage URL) |
