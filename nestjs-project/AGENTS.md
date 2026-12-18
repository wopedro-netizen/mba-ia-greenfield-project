# AGENTS.md

Follow `CLAUDE.md` in this directory as the canonical backend guide.

- NestJS 11, strict TypeScript, TypeORM and PostgreSQL.
- Run services through `compose.yaml`; container-to-container hosts are Compose service names, never `localhost`.
- Keep API, worker, Redis and MinIO contracts aligned with `.env.example` and configuration validation.
- Video uploads go directly to S3/MinIO through presigned multipart URLs; do not proxy large files through the API.
- Keep the worker separate from the API and process `video-processing` jobs idempotently.
- Required checks: unit/integration tests, e2e tests, `npx tsc --noEmit`, and `npm run lint`.
- Do not deploy without explicit user approval.
