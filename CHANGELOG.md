# Changelog

All notable changes to `planfit` will be documented in this file.

## [0.1.1] - 2026-12-06

### Fixed
- Normalized `package.json` `bin` entry (`dist/cli.js`) so `npx planfit` resolves cleanly on npm v10/v11.
- Updated `package-lock.json` to resolve `coding-plans@2026.12.6` directly from the npm registry.

## [0.1.0] - 2026-12-06

### Added
- Offline, read-only log readers for Claude Code (`~/.claude/projects`) and OpenAI Codex (`~/.codex/sessions`), respecting `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.
- Rolling 5-hour, weekly, and 30-day usage simulator backed by [`coding-plans`](https://github.com/aetw-labs/coding-plans).
- Terminal comparison table (`npx planfit`), machine-readable JSON output (`--json`), live dataset refresh (`--refresh`), and offline 1200×630 PNG usage card generator (`--card`).
- Reusable `planfit/readers` subpath export.
