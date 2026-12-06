# Contributing to planfit

Thank you for contributing to `planfit`!

## Privacy & Fixture Rules

1. **Never commit real user session logs.** Always craft small synthetic `.jsonl` fixtures by hand under `tests/fixtures/` with invented timestamps and zero personal paths or prompts.
2. **Read-only & offline:** Readers must never write to disk, mutate agent directories, or make network calls.
3. **Plan data lives in `coding-plans`:** To add or update subscription prices and limits, open a PR on [`aetw-labs/coding-plans`](https://github.com/aetw-labs/coding-plans).

## Local Development

```bash
npm install
npm run check   # Runs tsc + eslint + vitest + build
node dist/cli.js --days 30
```
