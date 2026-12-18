> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — Real MinIO (Docker)

**Strategy:** the real S3-compatible storage of `compose.yaml` (MinIO) in development and tests; Amazon S3 in production. Decided in `phase-03-videos/TD-02` — presigned URLs, multipart uploads and range requests cannot be exercised on a local filesystem adapter, so there is no such adapter.

**Approach:**
- Build `StorageService` from the real config: `new StorageService(storageConfig())`, or import `StorageModule` with `ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] })`
- Write test objects under the `test/` key prefix with random ids; no cleanup between tests is needed
- Follow presigned URLs with `fetch` exactly as a browser would (`src/test/upload-helpers.ts`)
- `test/setup-env.ts` makes the public endpoint equal to the internal one, because the tests run inside the Compose network

```typescript
const storage = new StorageService(storageConfig());
const key = `test/${randomUUID()}/original`;
await storage.putObject(key, Buffer.from('0123456789'), 'video/mp4');
const url = await storage.presignPublicGet(key, { expiresInSeconds: 600 });

const response = await fetch(url, { headers: { Range: 'bytes=2-5' } });
expect(response.status).toBe(206);
```

Media for processing tests is generated with FFmpeg at test time (`src/test/media-fixtures.ts`); no binary fixtures are committed.

---

## Message Queue — BullMQ on Redis (Docker)

**Strategy:** the real Redis of `compose.yaml` (`phase-03-videos/TD-01`).

**Isolation:** `test/setup-env.ts` sets `QUEUE_PREFIX=streamtube-test`, so the `video-worker` container (default prefix) never takes test jobs. Suites call `queue.obliterate({ force: true })` in `beforeEach`.

- **Producer tests:** import `QueueModule` + `VideoProcessingQueueModule`, then assert the job in Redis (`queue.getJob(videoId)`)
- **Consumer tests:** boot the real `WorkerModule` with `Test.createTestingModule({ imports: [WorkerModule] })` and `await module.init()` (this starts the BullMQ worker), add a job, then poll the database with `waitFor` (`src/test/wait-for.ts`) until the video leaves `processing`
- **E2E:** boot `WorkerModule` next to `AppModule`, so the HTTP flow is processed by the real consumer

```typescript
await queue.add(PROCESS_VIDEO_JOB, { videoId }, { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: videoId });
const done = await waitFor(async () => {
  const video = await repository.findOneByOrFail({ id: videoId });
  return video.status === 'processing' ? null : video;
}, 20000);
expect(done.status).toBe('ready');
```

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
