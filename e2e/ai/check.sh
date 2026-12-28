#!/bin/bash
# Checks what the AI features ask the model: `npm run ai-check` measures every request against the limit in
# shared/aiText.ts, and with a real model also asks it and checks the answers, as in
# LLM_URL=http://localhost:1234/v1 npm run ai-check            (all of them)
# LLM_URL=http://localhost:1234/v1 npm run ai-check -- 요약 주간  (those whose names have these words)
# The requests are in e2e/.out/ai/requests.json, the answers in e2e/.out/ai/answers.md.
set -o pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
OUT=$ROOT/e2e/.out/ai
PORT=4778
FAKE=4666
WORK=$(mktemp -d "${TMPDIR:-/tmp}/mira-ai.XXXXXX")
mkdir -p "$OUT"
cleanup() { kill $server $fake 2>/dev/null; wait $server $fake 2>/dev/null; rm -rf "$WORK"; }
trap cleanup EXIT

node e2e/fake-llm.mjs > "$OUT/fake.log" 2>&1 & fake=$!
LLM_URL=http://localhost:$FAKE/v1 PORT=$PORT DATA_DIR="$WORK/data" LABEL_DELAY=36000000 node server/index.ts > "$OUT/server.log" 2>&1 & server=$!
for _ in $(seq 1 50); do curl -sf "localhost:$PORT/api/me" >/dev/null && break; sleep 0.2; done

echo "== 프롬프트 모으기"
node e2e/ai/capture.mjs "$OUT/requests.json" $PORT $FAKE || exit 1
kill $server $fake 2>/dev/null; wait $server $fake 2>/dev/null

echo "== 검사"
node e2e/ai/judge.mjs "$OUT/requests.json" "$OUT" "$@"
