# Keep AirKorea feeds available when quotas differ

[Issue #3448](https://github.com/WizardFactory/TodayWeather/issues/3448) reports that at 23:03 KST on December 12, 2026 the Songpa API served 19:00 observations. At 23:06 one key returned HTTP 429 with code 22 for station observations and fresh city statistics. Another key showed the reverse. Both services had 22:00 data. A quota increase has already been requested separately.

The server1 collector can suppress a working key across services. Preserve access to both feeds in either order (AC1), skip only exhausted service/key pairs across rotation, pages and retries (AC2), and restore eligibility at KST midnight while preserving credential handling (AC3). Keep credentials private. Scope ends at merge. Deployment, live quota changes, backfill and production freshness checks remain separate.
