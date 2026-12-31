# Native first-session weather display plan (#3542)

1. Extend the native event schemas and verify the consent gate and empty payload.
2. Observe the existing mounted forecast hosts and their current apply, selected
   place, covers and window state. Exercise cache, retry, stale state and repeated
   renders in both native harnesses with offline fixtures. Verify modal dismissal
   without other state changes on iOS and delayed draws and tab switches on
   Android. Check normalized current positions and reopened caches, including
   Android widget equality in the full data suite. Run a separate mounted
   functional scenario on each platform.
3. Document and execute the first-session aggregate in the existing client offline
   test entry. Exercise exclusions, conflicting metadata, closed daily observation,
   deduplication and deferred diagnostics for both platforms. Compare competing
   session starts at the exact anchor time with later starts on both linkage
   paths. Distinguish literal reset causes from absent or invalid fields.

See the [intent](../intent/issue-3542.md), [specification](../specs/issue-3542.md)
and [event contract](../client/analytics/events.md#native-first-session-weather-display-3542).
