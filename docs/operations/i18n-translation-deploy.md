# Server1 7-language localization and warning translation: deployment checklist (#2612)

Persisted Korean-to-6-language (`en, es, ja, de, pt, fr`) translation for `/v000903/kma/special` prose (`translation.cache`) and KMA warning push bundles (`warning.push.translations`) shares the OpenAI Responses REST client ([openaiTranslator.js](../../server/lib/openaiTranslator.js)) and the UTC-day reservation counter (`translation.usage`). Configuration summary: [server/CONFIGURATION.md](../../server/CONFIGURATION.md#warning-prose-and-push-translation-2612). This checklist is for the human-owned EC2 deployment. It records environment variable names and commands only, never secret values.

## Before deploying

1. **Verify the live warning-collector host.** Do not assume which host runs the KMA warning collector from older notes: inspect the live PM2 processes and `SERVER_MODE` on each EC2 host (`pm2 list`, `pm2 show <name>`, `env` / `server/.env`) to confirm which host actually runs `KmaWarningCollector` (typically the scrape/gather process). Place `OPENAI_API_KEY` **only** on that warning-collector host. Service-only API hosts read `translation.cache` directly from MongoDB and never call OpenAI.
2. **Runtime compatibility.** The host was on Node 10.15.3 with mongoose 5.1.2 on 2026-09-20 ([EC2 internals](../architecture/ec2-internals.md)) and on Node 16.20.2 on 2026-09-28 ([push storage](push-s3.md)); verify it before deploying. The translation client uses Node `https.request` directly (no `openai` npm SDK). Offline CI checks it on Node 16.20.2 and 22.22.2, not on Node 10.
3. **Environment** (`server/.env` or the PM2 process environment on the named host):
   - `OPENAI_API_KEY`: required on the warning-collector host to enable new translations. Omit on service-only API hosts.
   - `TRANSLATION_LLM_MODEL`: optional, default `gpt-6-luna`. Validated against `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`.
   - `TRANSLATION_LLM_REASONING_EFFORT`: optional, default `none`. Validated against `^[a-z]{1,16}$`. Set to empty string (`TRANSLATION_LLM_REASONING_EFFORT=`) to omit the `reasoning` field from OpenAI payloads.
   - `TRANSLATION_LLM_DAILY_LIMIT`: optional, default `100000` (integer `0..1000000`). Shared UTC-day safety reservation cap across HTTP warning prose, active-language/demand-driven narrative and overseas-warning translations, and warning push bundles. `0` or an invalid value disables generation.
   - `TRANSLATION_ACTIVE_WINDOW_DAYS`: optional, default `28` (integer `0..365`). Sliding window in days for `translation.active` pre-warming on KMA `forecastNarrative` and overseas official warnings (`0` disables pre-warming so only on-demand miss queuing runs; invalid values warn and fall back to `28`). Set matching values on `tw-svc` and `tw-gather`. Both require nonexpired rows with `lastSeenAt` strictly inside the current window and at or before the lookup time.
   - `TRANSLATION_SOURCE_ONLY=true`: service rollback mode. Bypass prose cache lookup, demand writes, prewarming and substitutions. Eligible narratives and overseas warning fields report `fallback`. KMA special keeps its existing HTML contract.
4. **Shared MongoDB collections.** No manual schema migration is required. The collector and service hosts share MongoDB collections `translation.cache`, `translation.active` (sliding-window active-language records refreshed fire-and-forget by `tw-svc` for `forecast-narrative` and `official-warning`), `translation.demand` (24-hour demand-driven queue written fire-and-forget by `tw-svc` and drained by `tw-gather`), `translation.usage`, and (when `PUSH_WARNING_FEED_ENABLED=true`) `warning.push.translations`.

## Deploy and post-deploy smoke

1. Before enabling revision-aware demand writes, confirm all old drainers have stopped and their in-flight writes have settled. A stale drainer can only populate the legacy cache namespace, but it can consume a receipt before the new drainer sees it.
2. Keep old readers out of traffic during the transition. Use a traffic switch to version-aware service instances or use source-only mode on the new instances while collectors warm active content. Deploy the updated `server/` checkout and keep `server/locales/` read-only. Confirm both hosts use the intended active window. Allow downstream response caches to expire before treating old responses as drained.
3. Wait for one warning collector cycle and check the startup log, invalid-attempt counts and validated cache hits. Keep legacy rows intact and let current demand and active content drive warming. The #3446 validator revision begins cold. Rewarming shares the existing UTC-day call limit, so monitor misses, invalid attempts and daily usage while translations recover.
4. **HTTP smoke:** request `/v000903/kma/special` in Korean and French against the service host:

   ```sh
   curl -sS -D - -H 'Accept-Language: ko' http://127.0.0.1:3000/v000903/kma/special | head -n 20
   curl -sS -D - -H 'Accept-Language: fr' http://127.0.0.1:3000/v000903/kma/special | head -n 40
   ```

   Confirm:
   - `Vary` includes `Accept-Language` on both responses (`Cache-Control: max-age=300`).
   - `ko` returns the unchanged Korean structure.
   - `fr` returns localized `name`, `situationList[].title`, and cached French `comment` lines preserving the Korean newline count (or Korean fallback if no active warning prose was collected yet).

5. Confirm that the edge forwards the five [physical unit choices](../architecture/mobile-api.md#units-in-cached-translated-prose-3446) and `Accept-Language` unchanged for personalized routes. Check prior URL and language variants through the edge and expire old responses. At the service boundary, check the same locale and source with two different unit choices. KMA Special with explicit units uses `Cache-Control: private, no-store`. Native and fallback lines keep their original units.

## Monitoring, usage and logs

1. **Daily usage and spend query** (Mongo shell against the production database):

   ```js
   db['translation.usage'].find().sort({_id: -1}).limit(1)
   ```

   Fields: `_id` (`YYYY-MM-DD` UTC), `calls` (reserved OpenAI requests across both HTTP warning prose and warning push), `failures`, `inputTokens`, `outputTokens`. All results and token counts use the day of the provider call reservation. Run diagnostics are separate fields `lastRunAt`, and `lastRunOutcome` (`idle`, `completed`, `failed`, `call-limit`, `deadline`, `daily-limit`, `quota`).
2. **Log prefixes** (warning-collector host, prefix `warning translation:`):
   - Startup armed (once per process): `warning translation: translation hook armed targets=en,es,ja,de,pt,fr model=<model> effort=<effort> dailyLimit=<limit>`
   - Startup disabled (once per process): `warning translation: translation disabled reason=<reason>` (e.g. `OPENAI_API_KEY-unset`, `daily-limit-0`, `invalid-model`, `invalid-reasoning-effort`)
   - Non-idle run summary: `warning translation: translation run outcome=<outcome> calls=<n> saved=<n> invalid=<n> failed=<n> pending=<n>`
   - Demand-driven / active-prewarm worker (prefix `demand translation:`): `worker armed model=<model> effort=<effort> dailyLimit=<limit> activeWindowDays=<days>`, `disabled reason=<reason>`, `drain run outcome=<outcome> calls=<n> saved=<n> prewarmed=<n> invalid=<n> failed=<n> removed=<n> pending=<n>`.
   - Warnings: `provider failed target=<lang> error=<code-slug>`, `provider failed pair=<src>-><dst> error=<code-slug>`, `skipped oversized segments=<n>`, `translation run expired`, `drain run expired`, `invalid-daily-limit-generation-disabled`, `invalid-active-window-days-using-default-28`.
3. **Model or effort change:** update `TRANSLATION_LLM_MODEL` or `TRANSLATION_LLM_REASONING_EFFORT` in the collector environment and run `pm2 restart <process> --update-env && pm2 save`. Existing cached lines stay immutable until manually purged; new Korean lines use the updated model/effort.

## Kill switch, manual cache purge and rollback

- **Kill switch (stop all outbound OpenAI calls immediately):** remove `OPENAI_API_KEY` from `server/.env` (or the PM2 environment) on the warning-collector host and reload the environment:

  ```sh
  unset OPENAI_API_KEY
  pm2 restart <process> --update-env && pm2 save
  ```

  Alternatively set `TRANSLATION_LLM_DAILY_LIMIT=0` and run `pm2 restart <process> --update-env && pm2 save`. Existing cached translations in `translation.cache` continue to be served by `/v000903/kma/special`; uncached lines fall back to Korean.
- **Manual cache purge (single stuck or superseded segment):** valid translations are immutable and lines that fail validation 3 times (`attempts >= 3`) stay Korean until removed. Inspect or delete a specific entry by `_id` (`validatedId(target, normalizedSegment, sourceLanguage)` from [the cache store](../../server/lib/translation/warningCacheStore.js)):

  ```js
  db['translation.cache'].find({attempts: {$gte: 3}})
  db['translation.cache'].deleteOne({_id: '<sha256-id>'})
  ```

  The next collector cycle re-translates the removed segment if it is still present in the latest type 1–4 KMA warning documents.
- **Source-only rollback:** enable `TRANSLATION_SOURCE_ONLY=true` on all
  revision-aware service instances and verify that a known cache hit now
  returns source prose. Use only a revision-aware reader when re-enabling
  translations. Keep legacy cache rows, usage, warning push translations, S3
  readiness objects, and push checkpoints for the existing retention paths.

## Release notes and operational caveats

- **Chinese locale fallback (`zh-CN` / `zh-TW` -> `en`):** `server/locales/` now contains exactly the 7 supported catalogs (`de, en, es, fr, ja, ko, pt`). Requests with `zh-CN`, `zh-TW`, or other unsupported `Accept-Language` values resolve to `en` (matching web and native clients).
- **Non-Korean warning push readiness dependency:** when `WARNING_PUSH_ENABLED=true` and `PUSH_WARNING_FEED_ENABLED=true`, non-Korean warning push delivery depends on both `OPENAI_API_KEY` on the warning-collector host and S3 readiness publication (`warning-feed/translations/head.json`). If `OPENAI_API_KEY` is unset or S3 publication is stalled, Korean warning pushes still deliver while non-Korean warning push jobs wait for ready bundles and expire as `waiting-translation` at the campaign deadline.
- **Daily budget consumption on persistent provider failures:** each outbound OpenAI attempt atomically reserves 1 call in `translation.usage` before sending the HTTP request. Persistent provider errors (for example, an invalid/revoked key returning HTTP 401 or repeated 5xx/timeouts) still consume daily reservation slots (`calls` and `failures` increment) until `TRANSLATION_LLM_DAILY_LIMIT` is reached; a `429` stops the current run immediately (`outcome=quota`). Monitor `translation.usage` and `provider failed` warnings after key or model changes.
