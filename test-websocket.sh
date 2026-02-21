#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
WS_URL="${WS_URL:-ws://localhost:8080/ws}"

if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required"
  exit 1
fi

if ! command -v websocat >/dev/null 2>&1; then
  echo "websocat is required. Install from https://github.com/vi/websocat"
  exit 1
fi

echo "Creating document..."
CREATE_RESPONSE=$(curl -sS -X POST "$BASE_URL/api/documents" \
  -H "Content-Type: application/json" \
  -d '{"title":"OT Test","content":"abc"}')

DOC_ID=$(printf '%s' "$CREATE_RESPONSE" | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')

if [[ -z "$DOC_ID" ]]; then
  echo "Failed to create document: $CREATE_RESPONSE"
  exit 1
fi

echo "Document ID: $DOC_ID"

tmpdir=$(mktemp -d)
pipeA="$tmpdir/pipeA"
pipeB="$tmpdir/pipeB"
logA="$tmpdir/clientA.log"
logB="$tmpdir/clientB.log"
mkfifo "$pipeA" "$pipeB"

cleanup() {
  set +e
  [[ -n "${A_PID:-}" ]] && kill "$A_PID" >/dev/null 2>&1
  [[ -n "${B_PID:-}" ]] && kill "$B_PID" >/dev/null 2>&1
  rm -rf "$tmpdir"
}
trap cleanup EXIT

echo "Starting websocket clients..."
(cat "$pipeA" | websocat "$WS_URL" > "$logA" 2>&1) &
A_PID=$!
(cat "$pipeB" | websocat "$WS_URL" > "$logB" 2>&1) &
B_PID=$!

sleep 1

echo '{"type":"JOIN","documentId":"'"$DOC_ID"'","userId":"u1","username":"Alice"}' > "$pipeA"
echo '{"type":"JOIN","documentId":"'"$DOC_ID"'","userId":"u2","username":"Bob"}' > "$pipeB"

sleep 1

echo "Sending concurrent operations..."
(
  echo '{"type":"OPERATION","documentId":"'"$DOC_ID"'","userId":"u1","operation":{"type":"insert","position":0,"text":"X"},"clientVersion":0}' > "$pipeA"
) &
(
  echo '{"type":"OPERATION","documentId":"'"$DOC_ID"'","userId":"u2","operation":{"type":"insert","position":3,"text":"Y"},"clientVersion":0}' > "$pipeB"
) &
wait

sleep 2

echo "\n--- Client A messages ---"
cat "$logA"

echo "\n--- Client B messages ---"
cat "$logB"

echo "\nFinal document state:"
curl -sS "$BASE_URL/api/documents/$DOC_ID"
echo
