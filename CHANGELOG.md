# Changelog

All notable changes to `planfit` will be documented in this file.

## [0.1.0] - 2026-12-06

### Added
- Offline, read-only log readers for Claude Code (`~/.claude/projects`) and OpenAI Codex (`~/.codex/sessions`), respecting `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.
- Rolling 5-hour, weekly, and 30-day usage simulator backed by [`coding-plans`](https://github.com/aetw-labs/coding-plans).
- Terminal comparison table (`npx planfit`), machine-readable JSON output (`--json`), live dataset refresh (`--refresh`), and offline 1200×630 PNG usage card generator (`--card`).
- Reusable `planfit/readers` subpath export.
