---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-14T20:29:06-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T20:43:25-03:00"
  docs/phases/phase-03-videos/context.md: "2026-12-14T20:44:23-03:00"
  docs/phases/phase-03-videos/validation.md: "2026-12-14T20:45:19-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-14T20:45:19-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Let an authenticated user upload a video of up to 10GB straight to the object storage without loading the API, process it in the background (duration, metadata and thumbnail) and make it available at a unique URL for streaming and download.

---

## Step Implementations

### SI-03.1 — Dependencies, Configuration Namespaces, and Compose Infrastructure

**Description:** Install the phase libraries, add the `storage` and `queue` config namespaces, and bring up Redis and the S3-compatible storage with the backend. FFmpeg enters the image used by the API and the worker.

**Technical actions:**

- Install `@nestjs/bullmq@^11.0.5`, `bullmq@^6.7.14`, `ioredis@^5.11.1`, `@aws-sdk/client-s3@^3.1190.0` and `@aws-sdk/s3-request-presigner@^3.1190.0` (phase-03-videos/TD-01, phase-03-videos/TD-02)
- Create `src/config/storage.config.ts` and `src/config/queue.config.ts` with `registerAs`, extend the Joi schema, and document every variable in `.env.example`
- Add the `redis` and `minio` services to `compose.yaml` with healthchecks, named volumes and the bucket created at startup; `nestjs-api` waits for both (phase-03-videos/TD-01, phase-03-videos/TD-02, phase-03-videos/TD-03)
- Install FFmpeg in `Dockerfile.dev` (phase-03-videos/TD-06)
- Configure Jest to use one worker and its own queue prefix, so that `npm test` alone is deterministic on the shared services (validation MD-1)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/config/env.validation.integration-spec.ts` | Unit (existing file) | Storage credentials and bucket are required; hosts default to Compose service names |

**Dependencies:** None

**Acceptance criteria:**

- `docker compose up -d` starts `redis` and `minio` healthy together with the existing services
- The bucket exists after the first start, with no manual step
- Starting the application without the storage credentials fails with a Joi validation error
- `ffmpeg` and `ffprobe` are available inside the `nestjs-api` container

---

### SI-03.2 — Video Entity, Migration, and Channel Lookup

**Description:** Create the `videos` table linked to the channel, with the status lifecycle and the unique public identifier, and the lookup of the channel of a user.

**Technical actions:**

- Create `src/videos/entities/video.entity.ts` and `src/videos/videos.constants.ts` with the columns of the Data Model and the status enum (phase-03-videos/TD-04, phase-03-videos/TD-07)
- Add the `videos` side of the relation to `Channel`
- Generate the migration with `npm run migration:generate -- src/database/migrations/CreateVideos`
- Create `src/videos/public-id.util.ts`, which generates 11-character base64url ids (phase-03-videos/TD-04)
- Add `ChannelsService.findByUserId(userId)` (validation DG-1)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/entities/video.entity.integration-spec.ts` | Integration | Defaults, unique `public_id`, enum, foreign key, sizes above 32 bits |
| `src/videos/public-id.util.spec.ts` | Unit | Length, alphabet, no repetition in a large sample |
| `src/channels/channels.service.integration-spec.ts` | Integration | Channel found by user; null when absent |
| `src/database/migrations.integration-spec.ts` | Integration | The new migration applies and reverts, including the enum type |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `npm run migration:run` creates `videos` with every column, constraint and index of the Data Model
- Reverting the migration removes the table and the enum type
- Two videos with the same `public_id` are refused by the database
- A new video has status `draft` by default

---

### SI-03.3 — Storage Module

**Description:** Wrap the S3 client in a `StorageService` that covers multipart upload, presigned URLs, and reading and writing objects.

**Technical actions:**

- Create `src/storage/storage.module.ts` and `src/storage/storage.service.ts` with two S3 clients: internal endpoint for calls and worker URLs, public endpoint for URLs given to clients (phase-03-videos/TD-02)
- Implement the multipart operations: create, presign part with signed length, list parts, complete, abort (phase-03-videos/TD-03)
- Implement object operations: size lookup, put, and presigned `GET` with optional attachment file name (phase-03-videos/TD-06, phase-03-videos/TD-08)
- Translate "upload does not exist" and "object does not exist" into `null`; every other storage error propagates

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/storage/storage.service.integration-spec.ts` | Integration | Full multipart cycle, refusal of a part with the wrong size, range read with 206, attachment header, missing upload and object, public host in client URLs |
| `src/storage/storage.module.spec.ts` | Unit | Module compiles and exports the service |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- A file sent in parts through presigned URLs is readable as one object
- A part whose size differs from the signed one is refused by the storage
- URLs for clients use the public endpoint; URLs for the worker use the internal endpoint
- The bucket does not allow anonymous reads

---

### SI-03.4 — Processing Queue and Producer

**Description:** Connect the application to Redis and create the producer that schedules the processing of a video.

**Technical actions:**

- Create `src/queue/queue.module.ts` with `BullModule.forRootAsync` using the `queue` config, and register it in `AppModule` (phase-03-videos/TD-01)
- Create `src/videos/processing/video-processing.producer.ts`, which adds the job with the video id as job id and the retry options of the Events section (phase-03-videos/TD-07)
- Make the producer connection fail fast when Redis is unavailable and translate it into `VIDEO_PROCESSING_UNAVAILABLE` (phase-03-videos/TD-07)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/processing/video-processing.producer.integration-spec.ts` | Integration | Payload and options of the job; a second call does not duplicate it; a job that failed before is replaced |
| `src/videos/processing/video-processing.producer.spec.ts` | Unit | Queue failure becomes the domain error |
| `src/queue/queue.module.spec.ts` | Unit | Module compiles |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Enqueuing a video creates exactly one job in Redis, even when called twice
- The job carries only the video id
- With Redis unavailable, the producer answers with an error in a few seconds instead of hanging

---

### SI-03.5 — Upload Start and Automatic Draft

**Description:** `POST /videos` validates the file description, opens the multipart upload and creates the draft in the user's channel.

**Technical actions:**

- Create `src/videos/dto/create-video.dto.ts` with the validation rules of the API Contracts (phase-03-videos/TD-03)
- Create `src/videos/videos.service.ts` with the draft creation: channel lookup, default title, public id with retry on collision (phase-03-videos/TD-04, validation AMB-2, validation DG-1)
- Create `src/videos/video-uploads.service.ts` with the upload start; the multipart upload is aborted if the draft cannot be saved (phase-03-videos/TD-03)
- Create `src/videos/videos.controller.ts` with its own rate limit, and `src/videos/videos.module.ts`, registered in `AppModule` (validation ICC-1)
- Add the domain exceptions of the Error Catalog

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Default title; retry on public id collision; other database errors propagate |
| `src/videos/videos.service.integration-spec.ts` | Integration | Draft persisted in the channel of the user |
| `src/videos/video-uploads.service.spec.ts` | Unit | Part calculation; abort when the draft cannot be saved |
| `src/videos/videos.module.spec.ts` | Unit | Module compiles |
| `test/videos.e2e-spec.ts` | E2E | 201 with the draft; 400 for size above the limit and unsupported type; 401 without a token |

**Dependencies:** SI-03.2, SI-03.3, SI-03.4

**Acceptance criteria:**

- A valid request answers 201 and the video exists in the database as `draft`, in the channel of the user
- A declared size of exactly 10 GiB is accepted, and one byte more is refused with 400
- No endpoint of the API receives the file content
- A request without a token answers 401

---

### SI-03.6 — Part URLs, Resume, and Completion

**Description:** Let the client send the parts straight to the storage, resume an interrupted upload, and finish it, which starts the processing.

**Technical actions:**

- Implement `POST /videos/:publicId/upload/part-urls` with the exact size of each part signed into its URL (phase-03-videos/TD-03)
- Implement `GET /videos/:publicId/upload`, which lists the parts already stored (phase-03-videos/TD-03)
- Implement `POST /videos/:publicId/upload/complete`: check the stored size, complete the multipart upload, move `draft → processing` with a guarded update, and enqueue (phase-03-videos/TD-03, phase-03-videos/TD-07)
- Make completion repeatable: it continues after an upload already joined in the storage and enqueues again while `processing` (phase-03-videos/TD-07)
- Answer 404 to anyone who is not the owner

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-uploads.service.spec.ts` | Unit | Invalid part numbers; incomplete and expired uploads; repeated completion |
| `src/videos/video-uploads.service.integration-spec.ts` | Integration | Real upload in parts, resume and completion, with the job in the queue |
| `test/videos.e2e-spec.ts` | E2E | Contracts, ownership and errors of the three endpoints |

**Dependencies:** SI-03.5

**Acceptance criteria:**

- After an interruption, the client learns which parts are stored and sends only the missing ones
- Completing with missing parts answers 409 `VIDEO_UPLOAD_INCOMPLETE` and the video stays `draft`
- Completing a full upload answers 202 and the video becomes `processing`, with one job in the queue
- Repeating the completion while `processing` answers 202 and does not create a second job
- Another user receives 404 on every endpoint of the upload

---

### SI-03.7 — Media Extraction with FFmpeg

**Description:** Create the service that reads duration and metadata and captures the thumbnail from a URL.

**Technical actions:**

- Create `src/videos/processing/media.service.ts` with `probe(url)` and `captureThumbnail(url, durationSeconds)` using `execFile`, timeouts and the demuxer whitelist (phase-03-videos/TD-06)
- Map the `ffprobe` output to the metadata of the Data Model in `src/videos/processing/probe-output.util.ts` (phase-03-videos/TD-06, validation AMB-3)
- Separate permanent failures (unreadable file, no video stream) from temporary ones, without putting the presigned URL in messages (phase-03-videos/TD-06, phase-03-videos/TD-07)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/processing/probe-output.util.spec.ts` | Unit | Mapping, frame rate, missing duration, missing audio, missing video stream |
| `src/videos/processing/media.service.integration-spec.ts` | Integration | Real MP4 and WebM read from the storage; JPEG thumbnail; text file, audio only and HLS playlist refused; storage unavailable treated as temporary; no URL in error messages |

**Dependencies:** SI-03.3

**Acceptance criteria:**

- Duration, dimensions and codecs of a real video are extracted without downloading the whole file to disk
- The thumbnail is a valid JPEG of at most 1280 pixels of width
- A playlist file does not make FFmpeg open other addresses
- Error messages do not contain presigned URLs

---

### SI-03.8 — Video Worker

**Description:** Create the worker process that consumes the queue, processes the video and records the result or the failure. It runs as its own Compose service.

**Technical actions:**

- Create `src/videos/processing/video-processing.service.ts`: extract, store the thumbnail and move `processing → ready`; ignore videos in any other status (phase-03-videos/TD-06, phase-03-videos/TD-07)
- Create `src/videos/processing/video.processor.ts`: permanent failures become `UnrecoverableError`; the final failure moves `processing → error` with its code (phase-03-videos/TD-07)
- Create `src/database/database.module.ts` from the inline TypeORM setup of `AppModule`, shared by the API and the worker (phase-03-videos/TD-05)
- Create `src/videos/processing/video-processing.module.ts`, `src/worker.module.ts` and `src/worker.ts` as a standalone application context with graceful shutdown (phase-03-videos/TD-05)
- Add the `video-worker` service to `compose.yaml` and the `start:worker` scripts (phase-03-videos/TD-05)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/processing/video-processing.service.integration-spec.ts` | Integration | Real video becomes `ready` with duration, metadata and thumbnail; repeated job changes nothing |
| `src/videos/processing/video.processor.spec.ts` | Unit | Error classification; only the final failure is recorded |
| `src/videos/processing/video.processor.integration-spec.ts` | Integration | Job consumed from Redis to `ready`; invalid file ends in `error`; temporary failure is retried |
| `src/worker.module.spec.ts` | Unit | Worker module compiles |

**Dependencies:** SI-03.4, SI-03.7

**Acceptance criteria:**

- `docker compose up -d` starts the worker with the backend, with no manual command after dependencies are installed
- A completed upload becomes `ready` with duration, metadata and thumbnail, without any HTTP request being involved
- An invalid file ends as `error` with `INVALID_MEDIA`, without retries
- A temporary failure is retried up to 3 times before ending as `error`
- Processing the same job twice does not change a `ready` video

---

### SI-03.9 — Status, Streaming, Download, and Thumbnail

**Description:** Expose the progress to the owner and the ready video to everyone, with bytes served by the storage.

**Technical actions:**

- Implement `GET /videos/:publicId/status` for the owner (validation AMB-1)
- Implement the public `GET /videos/:publicId` for ready videos (phase-03-videos/TD-04, validation AMB-1)
- Implement the public `stream`, `download` and `thumbnail` routes as 302 redirects to presigned URLs; download carries the original file name (phase-03-videos/TD-08)
- Create `src/videos/content-disposition.util.ts`, which builds a safe attachment header for any file name (phase-03-videos/TD-08)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/content-disposition.util.spec.ts` | Unit | Accents, quotes, line breaks |
| `src/videos/videos.service.integration-spec.ts` | Integration | Only ready videos are public; status only for the owner |
| `test/videos.e2e-spec.ts` | E2E | Whole flow with the real worker: upload, processing, range request with 206, download, thumbnail; 404 before `ready` |

**Dependencies:** SI-03.6, SI-03.8

**Acceptance criteria:**

- An anonymous user starts playback with a range request and receives 206 with only the requested bytes
- Download answers the complete file as an attachment with the original name
- Videos that are not `ready` answer 404 on the public routes
- The owner sees `draft`, `processing`, `ready` or `error`, and the failure code when there is one
- No byte of video crosses the API

---

### SI-03.10 — OpenAPI, Documentation, and Final Verification

**Description:** Align the exported contract and the project documentation with the code, and run the whole Definition of Done.

**Technical actions:**

- Export `openapi.json` with the new endpoints and add the upload flow to `api.http` (openapi-docs-nestjs/TD-02)
- Update the root `CLAUDE.md`, `nestjs-project/CLAUDE.md` and the architecture diagram with the queue, storage and worker (phase-03-videos/TD-01, phase-03-videos/TD-02, phase-03-videos/TD-05)
- Correct the storage and queue strategies in the testing guide (validation INC-1)
- Validate the flow on the running Compose stack, with the `video-worker` container

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `test/swagger.e2e-spec.ts` | E2E | The document lists the video endpoints |

**Dependencies:** SI-03.9

**Acceptance criteria:**

- Every service, endpoint, command and variable named in the documentation exists in the code
- `npm test`, `npm run test:e2e`, `npx tsc --noEmit`, `npm run lint` and `npm run build` pass
- A real video uploaded to the running stack becomes `ready` through the `video-worker` container

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Internal; used in storage keys and in the job |
| public_id | varchar(11) | unique, not null | Identifier in the URL of the video |
| channel_id | uuid | FK → channels.id, not null | Owner channel |
| title | varchar(255) | not null | Informed, or file name without extension |
| status | enum | not null, default `'draft'`, values: `'draft'`, `'processing'`, `'ready'`, `'error'` | PostgreSQL enum type |
| original_filename | varchar(255) | not null | Used as the download file name |
| content_type | varchar(100) | not null | One of the accepted types |
| size_bytes | bigint | not null | Declared size, confirmed on completion |
| storage_key | varchar(255) | not null | `videos/{id}/original` |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnail.jpg`, set when ready |
| upload_id | text | nullable | Multipart upload id; cleared on completion |
| duration_seconds | double precision | nullable | Null when the container does not inform it |
| metadata | jsonb | nullable | `container`, `width`, `height`, `frame_rate`, `video_codec`, `audio_codec`, `bit_rate` |
| processing_error | varchar(50) | nullable | Processing failure code, set with `error` |
| created_at | timestamp | not null, auto-generated | |
| updated_at | timestamp | not null, auto-generated | |

**Relations:** Video → Channel (many-to-one, owning side via `channel_id`); Channel → Video (one-to-many)
**Indexes:** `(public_id)` — unique, `(channel_id)` — FK

**Status transitions:**

| From | To | Trigger |
|------|----|---------|
| — | draft | `POST /videos` |
| draft | processing | `POST /videos/:publicId/upload/complete` with the upload complete |
| processing | ready | Worker finished extraction and thumbnail |
| processing | error | Permanent failure, or last attempt failed |

`ready` and `error` are final in this phase. After `error`, the user starts a new upload.

---

### API Contracts

Common to all: authenticated routes answer 401 when the access token is missing or invalid; every route answers 429 above 300 requests per minute per IP.

#### POST /videos (SI-03.5)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 to 255 characters
- content_type: string, required — `video/mp4`, `video/quicktime`, `video/webm` or `video/x-matroska`
- size_bytes: integer, required — 1 to 10737418240 (10 GiB)
- title: string, optional — 1 to 255 characters

**Response 201:**
- public_id: string
- title: string
- status: `"draft"`
- upload: object — `part_size` (integer, 16777216), `part_count` (integer)

**Error responses:**
- 400 validation error: when the body fails validation
- 404 CHANNEL_NOT_FOUND: when the user has no channel

---

#### GET /videos/:publicId/upload (SI-03.6)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- part_size: integer
- part_count: integer
- uploaded_parts: array of `{ part_number, size_bytes }`

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 VIDEO_UPLOAD_CLOSED: when the video is not a draft
- 410 VIDEO_UPLOAD_EXPIRED: when the storage already discarded the upload

---

#### POST /videos/:publicId/upload/part-urls (SI-03.6)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- part_numbers: array of integers, required — 1 to 100 distinct numbers, starting at 1

**Response 200:**
- expires_in: integer — seconds (3600)
- parts: array of `{ part_number, size_bytes, url }` — the client sends exactly `size_bytes` bytes with `PUT`

**Error responses:**
- 400 validation error: when the body fails validation
- 400 INVALID_PART_NUMBER: when a number is above `part_count`
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 VIDEO_UPLOAD_CLOSED: when the video is not a draft

---

#### POST /videos/:publicId/upload/complete (SI-03.6)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 202:**
- public_id: string
- status: `"processing"`

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 VIDEO_UPLOAD_INCOMPLETE: when the stored parts do not add up to the declared size
- 409 VIDEO_UPLOAD_CLOSED: when the video is already `ready` or `error`
- 410 VIDEO_UPLOAD_EXPIRED: when the storage already discarded the upload
- 503 VIDEO_PROCESSING_UNAVAILABLE: when the job cannot be queued; the client repeats the call

---

#### GET /videos/:publicId/status (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- public_id: string
- status: `"draft"`, `"processing"`, `"ready"` or `"error"`
- processing_error: string or null

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user

---

#### GET /videos/:publicId (SI-03.9)

**Response 200:**
- public_id: string
- title: string
- duration_seconds: number or null
- metadata: object — as in the Data Model
- content_type: string
- size_bytes: integer
- channel: object — `name`, `nickname`
- created_at: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/stream (SI-03.9)

**Response 302:** `Location` is a presigned storage URL valid for 6 hours. The storage answers `Range` requests with 206 and `Content-Range`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/download (SI-03.9)

**Response 302:** `Location` is a presigned storage URL valid for 6 hours that answers with `Content-Disposition: attachment` and the original file name.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/thumbnail (SI-03.9)

**Response 302:** `Location` is a presigned storage URL of the JPEG thumbnail, valid for 6 hours.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

### Authorization Matrix

| Endpoint | Public | Authenticated | Notes |
|----------|--------|---------------|-------|
| POST /videos | | ✓ | Creates in the channel of the user |
| GET /videos/:publicId/upload | | ✓ | Owner only; others receive 404 |
| POST /videos/:publicId/upload/part-urls | | ✓ | Owner only; others receive 404 |
| POST /videos/:publicId/upload/complete | | ✓ | Owner only; others receive 404 |
| GET /videos/:publicId/status | | ✓ | Owner only; others receive 404 |
| GET /videos/:publicId | ✓ | | Only `ready` videos |
| GET /videos/:publicId/stream | ✓ | | Only `ready` videos |
| GET /videos/:publicId/download | ✓ | | Only `ready` videos |
| GET /videos/:publicId/thumbnail | ✓ | | Only `ready` videos |

---

### Error Catalog

**Error response format:** `{ statusCode, error, message }`, inherited from phase-02-auth/TD-07.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| CHANNEL_NOT_FOUND | 404 | Channel not found | `POST /videos` by a user without a channel |
| VIDEO_NOT_FOUND | 404 | Video not found | Unknown id, video of another user, or video that is not ready on a public route |
| INVALID_PART_NUMBER | 400 | Part number is outside the upload | Part number above `part_count` |
| VIDEO_UPLOAD_CLOSED | 409 | Video no longer accepts upload operations | Upload operation on a video that left `draft` |
| VIDEO_UPLOAD_INCOMPLETE | 409 | Uploaded parts do not match the declared file size | Completion with missing parts |
| VIDEO_UPLOAD_EXPIRED | 410 | Upload expired; start a new one | Multipart upload discarded by the storage |
| VIDEO_PROCESSING_UNAVAILABLE | 503 | Video processing is temporarily unavailable; try again | Queue unavailable on completion |

**Processing failure codes** (`videos.processing_error`, not HTTP errors):

| Code | Meaning | Retried |
|------|---------|---------|
| INVALID_MEDIA | The file is not a readable video in an accepted container | No |
| NO_VIDEO_STREAM | The file has no video stream | No |
| PROCESSING_FAILED | Temporary failure that persisted after all attempts | Yes, up to 3 attempts |

---

### Events/Messages

#### Job `process-video` — queue `video-processing`

| Property | Value |
|----------|-------|
| Producer | API, on `POST /videos/:publicId/upload/complete` |
| Consumer | `video-worker` |
| Payload | `{ videoId: string (uuid) }` |
| Job id | `videoId` — removes duplicates while the job exists |
| Attempts | 3, exponential backoff starting at 5 seconds |
| Retention | Removed on success; last 1000 failures kept |
| Delivery | At least once; the consumer is idempotent through guarded status updates |
| Success | Video becomes `ready` |
| Final failure | Video becomes `error` with a processing failure code |

---

## Dependency Map

```
SI-03.1 (no deps)
├── SI-03.2
├── SI-03.3
│   └── SI-03.7
└── SI-03.4

SI-03.2 + SI-03.3 + SI-03.4
└── SI-03.5
    └── SI-03.6

SI-03.4 + SI-03.7
└── SI-03.8

SI-03.6 + SI-03.8
└── SI-03.9
    └── SI-03.10
```

Linearized implementation order: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10

## Deliverables

- [x] Redis, S3-compatible storage and video worker start with the backend through `docker compose up -d`
- [x] `videos` table linked to the channel, created by a generated migration
- [x] Draft created automatically when the upload starts
- [x] Upload of up to 10GB sent straight to the storage, resumable, without file content crossing the API
- [x] Background processing with duration and metadata extraction
- [x] Automatic thumbnail from a frame of the video
- [x] Unique URL per video, guaranteed by the database
- [x] Status lifecycle `draft → processing → ready/error`, with retry and failure code
- [x] Streaming with range requests (206), without full download
- [x] Download with the original file name
- [x] `openapi.json`, both `CLAUDE.md` files, the architecture diagram and the testing guide aligned with the code
- [x] All SI tests pass (`docker compose exec nestjs-api npm test`)
- [x] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [x] Type check passes (`docker compose exec nestjs-api npx tsc --noEmit`)
- [x] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [x] Project builds successfully (`docker compose exec nestjs-api npm run build`)
