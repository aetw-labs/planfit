# Good First Issues Queue (`planfit`)

Ready to open once the public repo push is approved (`gh issue create --repo aetw-labs/planfit ...`):

1. **`Add --model-filter <family> flag to replay only Claude or only GPT turns`** (`good first issue`, `enhancement`)
   - Filter `UsageEvent[]` by `modelFamily` so multi-agent users can test switching 100% of their workflow or splitting agents across two plans.
2. **`Support --since YYYY-MM-DD and --until YYYY-MM-DD custom date ranges`** (`good first issue`, `enhancement`)
   - Allow exact billing-cycle alignment (e.g., matching a subscription renewal date on the 14th of the month) alongside `--days`.
3. **`Research and add local usage reader for Gemini CLI / Antigravity (agy)`** (`good first issue`, `log-reader`)
   - Document where `agy` / Gemini CLI stores local session token telemetry (if present on disk) and add an isolated reader + synthetic fixture.
4. **`Research and add local usage reader for Cline / Roo Code task history`** (`good first issue`, `log-reader`)
   - Read VS Code globalStorage task metadata JSON (`tokensIn`, `tokensOut`, `cacheWrites`, `cacheReads`) in read-only mode with synthetic fixtures.
5. **`Add --annual flag to rank plans by effective annual monthly price`** (`good first issue`, `enhancement`)
   - Use `priceMonthlyAnnualUSD ?? priceMonthlyUSD` from `coding-plans` when `--annual` is passed.
6. **`Add light theme option (--card-theme light) for the 1200x630 PNG card`** (`good first issue`, `enhancement`)
   - Add a clean light-background Satori card palette alongside the default dark card.
