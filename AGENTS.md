# AGENTS.md

Codex instructions for this repository. Follow `CLAUDE.md` as the canonical project guide, including architecture, Docker networking, Definition of Done, Git Flow, testing policy, scope limits, and library-documentation lookup.

## Workflow

- Preserve the observable pipeline: research -> context -> validation -> resolution -> executable plan -> implementation/progress.
- Phase 03 artifacts live in `docs/decisions/technical-decisions-phase-03-videos.md` and `docs/phases/phase-03-videos/`.
- Use the repository skills in `.claude/skills/` as workflow specifications even when operating through Codex.
- Read the nearest subproject `AGENTS.md` and `CLAUDE.md` before changing that subproject.
- Never deploy without the user's explicit approval.

## Phase 03

The backend video phase uses direct S3-compatible multipart upload, MinIO locally, BullMQ with Redis, a separate FFmpeg worker, unique public video IDs, presigned streaming/download delivery, and the status lifecycle `draft -> processing -> ready | error`.
