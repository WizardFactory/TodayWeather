#!/bin/sh
# The forecast harness injects the provider and in-memory storage.
set -eu
cd "$(dirname "$0")/../.."

version=$(node -p 'process.version')
if [ "$version" != v16.20.2 ]; then
    printf '%s\n' "Select Node 16.20.2 before running the server1 wire checks (found $version)." >&2
    exit 1
fi

export TZ=UTC TW_VC_LIVE=0
node server/test/offline/overseas-hourly-evidence.test.js
node server/test/offline/overseas-uv.test.js
node server/test/offline/vc-weather.test.js
