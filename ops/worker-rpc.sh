#!/usr/bin/env bash
# Fixed worker-side RPC shim. The supervisor sends one JSON-RPC object on
# stdin and receives the raw HTTP response on stdout. This is the only
# command the host runs inside the worker for RPC; no shell expansion is
# performed on the payload.
set -euo pipefail
body="$(cat)"
length="$(printf '%s' "$body" | wc -c | tr -d ' ')"
exec 3<>"/dev/tcp/127.0.0.1/${RPC_PORT:?RPC_PORT is required}"
printf 'POST / HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' \
  "$length" "$body" >&3
cat <&3
