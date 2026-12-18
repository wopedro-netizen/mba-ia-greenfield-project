---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-14T20:44:23-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T20:43:25-03:00"
  docs/project-plan.md: "2026-12-14T20:29:06-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-14T20:29:12-03:00"
issues:
  - id: INC-1
    status: resolved
    summary: "The testing guide prescribes local filesystem storage in tests, while TD-02 decides S3-compatible storage"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-1
    status: resolved
    summary: "Who can watch a video before Phase 04 introduces visibility"
    resolved_by: clarification
  - id: AMB-2
    status: resolved
    summary: "Where the draft title comes from"
    resolved_by: clarification
  - id: AMB-3
    status: resolved
    summary: "What happens to a valid video whose container has no duration"
    resolved_by: clarification
  - id: MD-1
    status: resolved
    summary: "Automated tests and the running `video-worker` container would consume the same queue"
    resolved_by: clarification
  - id: DG-1
    status: resolved
    summary: "There is no way to obtain the channel of the authenticated user"
    resolved_by: clarification
  - id: ICC-1
    status: resolved
    summary: "The global limit of 10 requests per minute breaks upload and playback"
    resolved_by: clarification
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **INC-1** _(resolved_by phase-03-videos/TD-02)_ — The testing guide prescribes local filesystem storage in tests, while TD-02 decides S3-compatible storage. `testing-guide-nestjs-project/references/external-systems.md` ("Object Storage — Local Filesystem") conflicts with phase-03-videos/TD-02. Presigned URLs, multipart and range requests cannot be exercised on a local filesystem adapter. **Resolution:** Tests run against the real MinIO of `compose.yaml`; no filesystem adapter is created. The guide is corrected in the documentation SI so it matches TD-01 and TD-02.
- **AMB-1** _(resolved_by clarification)_ — Who can watch a video before Phase 04 introduces visibility. Streaming and download need an access rule now, but public/unlisted visibility belongs to Phase 04. **Resolution:** A `ready` video can be watched and downloaded by anyone who has its URL, as the project plan requires for anonymous users. In any other status the public routes answer 404. The owner follows progress on an authenticated status route. No visibility column is created.
- **AMB-2** _(resolved_by clarification)_ — Where the draft title comes from. The draft is created when the upload starts, but title editing belongs to Phase 04. The column cannot be empty. **Resolution:** `title` is optional on `POST /videos`; without it, the title is the file name without extension.
- **AMB-3** _(resolved_by clarification)_ — What happens to a valid video whose container has no duration. Some recorders write WebM files without a duration in the header. TD-06 does not say if this is a failure. **Resolution:** The video becomes `ready` with `duration_seconds` null, and the thumbnail is taken from the first frame. A file without a video stream is a failure.
- **MD-1** _(resolved_by clarification)_ — Automated tests and the running `video-worker` container would consume the same queue. Compose keeps the worker running (TD-05). Test jobs would be taken by it, and the suites would be non-deterministic. **Resolution:** The BullMQ key prefix comes from `QUEUE_PREFIX`. The Jest setup uses its own prefix and boots `WorkerModule` inside the test process.
- **DG-1** _(resolved_by clarification)_ — There is no way to obtain the channel of the authenticated user. The JWT carries only `sub` and `email`; videos belong to a channel; `ChannelsService` only creates channels. **Resolution:** `ChannelsService.findByUserId` is added in the entity SI, inside `ChannelsModule`, which owns that entity.
- **ICC-1** _(resolved_by clarification)_ — The global limit of 10 requests per minute breaks upload and playback. phase-02-auth/TD-08 registers `ThrottlerGuard` globally with 10 req/min. A 10 GiB upload needs at least 7 calls only for part URLs, plus polling, and a player requests the stream again on each seek. **Resolution:** phase-02-auth/TD-08 stays as the default. `VideosController` raises its own limit to 300 requests per minute per IP with `@Throttle`, so the routes stay protected.
