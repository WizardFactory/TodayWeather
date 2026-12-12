# AirKorea daily quota scope

[Incident and scope](../intent/issue-3448.md) · [Collector](../server/lib/airkoreaObservation.js)

- **AC1** Each provider service in `OPERATIONS` starts with the last configured key and remembers its own last successful index. With opposite station and city quotas, both keyed feeds must succeed in either order. Switching services must preserve each preference.
- **AC2** HTTP 429 or provider code 22 excludes only that key for that service. Share the exclusion across station observations and dust forecasts, and likewise across station list and nearby lookup. Check before rotation and every keyed page or retry. Already dispatched calls may finish. Restart an interrupted operation on the next eligible key at page one under the original deadline.
- **AC3** An excluded pair becomes eligible at 00:00 KST. Credential rejection still skips a key only within the call. Preserve `NO_VALID_KEY` for all credential failures, `QUOTA_EXHAUSTED` when quota contributes to running out of keys, and existing redacted callbacks. Keep direct single-key calls, request parameters, storage and downstream API unchanged.

Verify with offline request traces, an injected clock and a loopback transport exercise. State remains local to a client and resets on restart. Deployment and actual observation freshness require separate operator verification.
