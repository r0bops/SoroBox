#!/usr/bin/env bash
# Fixed raw HTTP shim used only for containment probes. It sends stdin to a
# named host/port inside the worker's network namespace.
set -euo pipefail
body="$(cat)"
length="$(printf '%s' "$body" | wc -c | tr -d ' ')"
exec 3<>"/dev/tcp/${TARGET_HOST:?TARGET_HOST is required}/${TARGET_PORT:?TARGET_PORT is required}"
printf 'POST / HTTP/1.1\r\nHost: %s\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' \
  "$TARGET_HOST" "$length" "$body" >&3
cat <&3
