#!/bin/sh
# Runs a command in a new network namespace that has only loopback (#3277
# CI-3296-1): browser tests can reach the local preview on 127.0.0.1 and
# nothing else, whatever a browser, a service worker or a route does.
#
#   scripts/web-e2e-offline.sh <command> [arguments...]
#
# Linux only. The Web app workflow uses it for every browser-test step; on
# Ubuntu 24.04 runners it first allows unprivileged user namespaces with
# `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. The
# environment passes through; the command runs as the namespace's root, mapped
# to the calling user.
set -eu
if [ "$#" -eq 0 ]; then
  echo "Usage: scripts/web-e2e-offline.sh <command> [arguments...]" >&2
  exit 2
fi
exec unshare --user --map-root-user --net -- \
  sh -c 'ip link set lo up && exec "$@"' web-e2e-offline "$@"
