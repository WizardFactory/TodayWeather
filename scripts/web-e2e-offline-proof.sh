#!/bin/sh
# Run inside scripts/web-e2e-offline.sh by the Web app workflow (#3277
# CI-3296-1, CODEX-3296-10): proves that the browser-test network reaches no
# external host. Each target must fail without a connected peer, with one of curl's connection failures
# (6: host not resolved, 7: could not connect, 28: timed out). A success fails
# the proof, and so does any other exit status (curl missing, a bad option, a
# TLS or protocol error after a connection), because that proves nothing.
set -u
status=0
for url in https://pagead2.googlesyndication.com/ https://1.1.1.1/ "https://[2606:4700:4700::1111]/"; do
  remote_ip=$(curl -sS --max-time 5 -o /dev/null --write-out "%{remote_ip}" "$url")
  code=$?
  case "$code:$remote_ip" in
    6: | 7: | 28:) echo "unreachable as required: $url (curl exit $code)" ;;
    0:* | *:?*)
      echo "::error::$url was reachable inside the browser-test network"
      status=1
      ;;
    *)
      echo "::error::curl exited $code for $url, which is not a connection failure"
      status=1
      ;;
  esac
done
exit "$status"
