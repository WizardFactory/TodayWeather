# Service-scoped key rotation

One server1 change on master covers the [spec](../specs/issue-3448.md) and [collector sequence](../docs/architecture/diagrams/airkorea-observation-recovery.html). The author owns all steps in order. No schema, client, credential or deployment changes.

[Issue #3448](https://github.com/WizardFactory/TodayWeather/issues/3448) explicitly selects the provider service in `OPERATIONS` for both preference and exhaustion. The reported probes distinguish station and city services. They do not establish how the provider meters every operation.

1. **T1** In `server/test/offline/airkorea-keys-endpoints.test.js`, reproduce opposite quotas in both orders. Check independent preferences even when several keys work. Replace the old global paging expectation with both shared-service and independent-service cases. Check that empty keys still yield `NO_KEY` before operation validation, and unknown operations with keys yield `INVALID_OPERATION`. Verify retry, credentials and the exact midnight boundary. Run the focused file before and after T2.
2. **T2** In `server/lib/airkoreaObservation.js`, keep a preferred index and expiry map per `OPERATIONS` service within each client. Use the same state at rotation, success, rejection and before every keyed attempt. A map per operation could repeat rejected calls across operations sharing a service. Preserve invalid-operation errors, original deadlines and redaction. Update `docs/architecture/weather-collection.md`, `docs/operations/airkorea-recovery.md` and `docs/reference/external-apis/weather-air-life.md`.
3. **T3** Run `node --test server/test/offline/airkorea-*.test.js` with installed server dependencies. Run the client directly with Node HTTP and a loopback base URL, synthetic keys and fixtures only. Assert both feeds, key and page order. Close the listener in finally. Exclude service startup, Mongo and live traffic. Run `python3 scripts/check-artifact-policy.py --staged` before commit and use `--range` on outgoing commits before push. Check the generated diagram, documentation, CI and paired reviews before merging. Rollback uses a revert PR. Any process restart is a separate operator action. That restores the risk of skipping usable keys.

## Scenarios

- **S1 (AC1)** A gather worker with two keys requests Seoul observations and statistics in either order, then repeats. Each service must use its working key even when the other rejects it. A shared preference can silently add failed requests.
- **S2 (AC2)** A worker paging or retrying sees a concurrent quota rejection. The same service must restart with another key. A different service must continue uninterrupted. If no key remains, stop without more calls.
- **S3 (AC3)** An operator leaves the worker running after HTTP 429 or code 22. Attempt again just before KST midnight, then at midnight. Verify suppression followed by eligibility. Credential-only failures remain request-local.
