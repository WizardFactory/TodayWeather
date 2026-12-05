#!/bin/sh
# Runs a command in a new network namespace that leads nowhere (#3277
# CI-3296-1): browser tests reach the local preview on loopback and nothing
# else, whatever a browser, a service worker or a route does.
#
#   scripts/web-e2e-offline.sh <command> [arguments...]
#
# Inside: loopback, and one dummy interface (documentation addresses
# 192.0.2.1 and 2001:db8::1) carrying the default routes. The dummy device
# drops everything sent to it, so it connects to nothing; it exists because
# browsers report themselves offline (navigator.onLine false) without a
# non-loopback interface and a default route, and the app then shows its
# offline state. Name resolution goes to the host's stub resolver on
# loopback, which does not exist in the namespace, so it fails at once.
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
exec unshare --user --map-root-user --net -- sh -c '
  set -eu
  ip link set lo up
  if ! ip link add tw0 type dummy 2>/dev/null; then
    # Without the dummy driver: a veth pair whose both ends stay here.
    ip link add tw0 type veth peer name tw1
    ip link set tw1 up
  fi
  ip addr add 192.0.2.1/24 dev tw0
  ip -6 addr add 2001:db8::1/64 dev tw0 nodad
  ip link set tw0 up
  ip route add default dev tw0
  ip -6 route add default dev tw0
  exec "$@"' web-e2e-offline "$@"
