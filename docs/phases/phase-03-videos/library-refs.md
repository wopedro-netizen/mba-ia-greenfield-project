---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-14T20:20:00-03:00"
  bullmq:
    version: "^6.7.14"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-14T20:20:00-03:00"
  ioredis:
    version: "^5.11.1"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-14T20:20:00-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1190.0"
    context7_id: "/websites/aws_amazon_awsjavascriptsdk_v3"
    fetched_at: "2026-12-14T20:15:00-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1190.0"
    context7_id: "/websites/aws_amazon_awsjavascriptsdk_v3"
    fetched_at: "2026-12-14T20:15:00-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-14T20:43:25-03:00"
---

# phase-03-videos — Library References

Distilled docs for the libraries decided in this phase, pulled via Context7. Re-fetch when the underlying TD changes. `ioredis` is documented here only as the BullMQ connection driver. MinIO (`/minio/docs`) and FFmpeg (`/websites/ffmpeg_documentation`) are infrastructure, not npm libraries; their notes are at the end.

## @nestjs/bullmq

**Source:** `/nestjs/docs.nestjs.com` (Context7, "Queues"). Maps to `phase-03-videos/TD-01` and `phase-03-videos/TD-05`. Version 11.0.5 accepts `bullmq` 3 to 6 and Nest 10 or 11; version 12 is ESM-first and targets Nest 12.

- `BullModule.forRootAsync({ inject, useFactory })` sets the shared connection and `prefix`.
- `BullModule.registerQueue({ name })` makes the queue injectable with `@InjectQueue(name)`.
- A consumer is a class with `@Processor(name)` extending `WorkerHost` and implementing `process(job)`. `@OnWorkerEvent('failed')` listens to worker events.
- A consumer may run in another process: register the same queue name and connection there, and register the processor only there.

```typescript
@Processor('video-processing')
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> {}

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {}
}
```

- A process without HTTP uses `NestFactory.createApplicationContext(WorkerModule)` with `app.enableShutdownHooks()`, which lets the worker close its connections on `SIGTERM`.

## bullmq

**Source:** `/taskforcesh/bullmq` (Context7). Maps to `phase-03-videos/TD-01` and `phase-03-videos/TD-07`.

- Version 6: `ioredis` is an optional peer dependency and must be installed explicitly. BullMQ accepts `>=5`; TypeORM 0.3 accepts only `^5.0.4`, so the project uses 5.x.
- Job options: `attempts`, `backoff: { type: 'exponential', delay }`, `removeOnComplete`, `removeOnFail`, `jobId`.
- A custom `jobId` is ignored on `add` while a job with that id still exists. It cannot be an integer or contain `:`. A uuid is valid.
- Throwing `UnrecoverableError` moves the job to failed without further attempts.
- Delivery is at-least-once: a job whose worker stopped renewing its lock is stalled and runs again (`maxStalledCount` defaults to 1). Processors must be idempotent. The lock is renewed while the event loop is free, so FFmpeg runs in child processes.
- Producers that must fail fast when Redis is down set `enableOfflineQueue: false` on the queue connection. Workers keep the default and wait for Redis to return.

## @aws-sdk/client-s3

**Source:** `/websites/aws_amazon_awsjavascriptsdk_v3` (Context7). Maps to `phase-03-videos/TD-02`, `phase-03-videos/TD-03` and `phase-03-videos/TD-08`.

- MinIO needs `endpoint` and `forcePathStyle: true`.
- Multipart: `CreateMultipartUploadCommand` → `UploadPartCommand` → `ListPartsCommand` → `CompleteMultipartUploadCommand`; `AbortMultipartUploadCommand` discards it. Parts have at least 5 MiB, except the last, and at most 10,000 exist per upload.
- `ListParts` returns at most 1,000 parts per page. The 640 parts of this phase fit in one page.
- After completion or expiry, operations on the upload id raise `NoSuchUpload` **(verified against MinIO)**.
- Since 3.729 the client adds a CRC32 checksum by default. In presigned URLs this puts `x-amz-checksum-crc32` of an empty body in the query, so the client is created with `requestChecksumCalculation: 'WHEN_REQUIRED'` **(verified)**.

## @aws-sdk/s3-request-presigner

**Source:** `/websites/aws_amazon_awsjavascriptsdk_v3` (Context7). Maps to `phase-03-videos/TD-02`, `phase-03-videos/TD-03` and `phase-03-videos/TD-08`.

```typescript
const url = await getSignedUrl(
  publicClient,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber, ContentLength }),
  { expiresIn: 3600 },
);
```

- Signing is local and makes no network call, so a client whose endpoint is not reachable from the container can still sign.
- The signature covers `host` and, when `ContentLength` is set, `content-length`. A body of another size is refused with 403 **(verified)**.
- `GetObjectCommand` accepts `ResponseContentDisposition` and `ResponseContentType`, which become part of the signed URL.

## Infrastructure notes

**MinIO** (`/minio/docs`): CORS is enabled by default for every bucket. The `AbortIncompleteMultipartUpload` lifecycle action is not supported; stale uploads are removed by `MINIO_API_STALE_UPLOADS_EXPIRY` (default 24h, override confirmed with `mc admin config get`).

**FFmpeg** (`/websites/ffmpeg_documentation`): `ffprobe -print_format json -show_format -show_streams` prints JSON. `-ss` before `-i` seeks on the input, which over HTTP becomes a range request. `-frames:v 1` writes one frame. `-format_whitelist` restricts the demuxers that may open the input.
