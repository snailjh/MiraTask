#!/bin/bash
# Browser tests: `npm run e2e` runs all of them, `npm run e2e -- over sub` some of them.
# Each test gets a fresh server on port 4555 with empty data. Google Chrome has to be installed.
# Tests that judge the answers of a real model are skipped unless LLM_URL says where one is, as in
# LLM_URL=http://localhost:1234/v1 npm run e2e -- search
set -o pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
PORT=4555
OUT=$ROOT/e2e/.out
WORK=$(mktemp -d "${TMPDIR:-/tmp}/mira-e2e.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT"

# What a test was written for: no model, the fake one (with what it is to answer), or a real one.
mode_of() {
  case $1 in
    boardimport|run|sub|color|files|drop|fix|trash|vers|proc|mine|edit|talk|prio|follow|sym|given|dates|pages|nobody|pdf|slack|parts|comphol|bplace|diag|own|reord|tog|members|find|brand|otp|loginkey|settings|security|mailcode|jiraexport|invitation-tree|external-invite|retired-documents|sso|apitoken|move|docs|confluence|pastetable|stars|align|pagestars|closeboard|myai|assignlive|pastesvg|pastdone|guard|desknotice|restore|skiplink|smtpadmin|sound|updprog|adminfit|tablesize|logout|insecure) echo none ;;
    search|guide|autolabel|delay|tidyreal|translation-real) echo real ;;
    *) echo fake ;;
  esac
}
SUMMARY=$'전체 상황은 좋으며 박준호님의 결제 오류가 급합니다.\n- #1 랜딩 문구: 김서연님이 첫 문장을 다듬고 있습니다. 두 번째 문장만 남았습니다.\n- #2 결제 오류: 담당자 박준호가 원인을 찾고 있습니다. 다음은 배포입니다.'
fake_env() {
  case $1 in
    auto) echo "SUM BAD=0" ;;
    stream) echo "SUM BAD=2" ;;
    prog) echo "LEAK=0" ;;
    leakui) echo "LEAK=1" ;;
  esac
}

# Tests whose server sends mail, to the fake mail server.
mail_env() { [ "$1" = mailcode ] && echo "SMTP_HOST=127.0.0.1 SMTP_PORT=4668 SMTP_SECURE=0 SMTP_USER=team@example.com SMTP_PASS=test"; }
# Tests whose server logs in with the fake OpenID Connect provider.
oidc_env() { [ "$1" = sso ] && echo "OIDC_ISSUER=http://localhost:4670 OIDC_CLIENT_ID=mira OIDC_CLIENT_SECRET=secret OIDC_NAME=Company"; }
# Tests whose webhooks go to a receiver on this computer.
hook_env() { [ "$1" = apitoken ] && echo "WEBHOOK_LOCAL=on"; }

# 도움말 opens by itself for who is new, which only its own test is about.
greeting_env() { [ "$1" = help ] && echo on || echo off; }

# How long the AI leaves a new card alone before it gives it labels. Only one test waits for that.
label_delay() { [ "$1" = autolabel ] && echo 1500 || echo 36000000; }

if [ $# -gt 0 ]; then tests=("${@%.mjs}"); else tests=($(ls e2e/tests | sed 's/\.mjs$//')); fi

echo "== 빌드"
npx vite build --outDir "$WORK/app/dist" --logLevel error || exit 1
cp -R server shared package.json "$WORK/app/" && ln -s "$ROOT/node_modules" "$WORK/app/node_modules"
# Files too large to keep in git.
cp -R e2e/fixtures "$WORK/files"
head -c 110100481 /dev/zero > "$WORK/files/huge.bin"
head -c 30000000 /dev/zero > "$WORK/files/영상.mp4"

passed=0; failed=0; skipped=(); broken=()
for t in "${tests[@]}"; do
  [ -f "e2e/tests/$t.mjs" ] || { echo "== $t: 그런 시험이 없습니다"; broken+=("$t"); continue; }
  mode=$(mode_of "$t")
  if [ "$mode" = real ] && [ -z "${LLM_URL:-}" ]; then skipped+=("$t"); continue; fi
  echo "== $t ($mode)"
  rm -rf "$WORK/data"
  fake=; llm=http://127.0.0.1:9/v1
  # The test is told too what the fake model is to answer.
  env=(E2E_APP="$WORK/app" E2E_FILES="$WORK/files" E2E_DATA="$WORK/data")
  if [ "$mode" = fake ]; then
    for e in $(fake_env "$t"); do [ "$e" = SUM ] && env+=("SUM=$SUMMARY") || env+=("$e"); done
    env "${env[@]}" node e2e/fake-llm.mjs & fake=$!
    llm=http://localhost:4666/v1
  fi
  [ "$mode" = real ] && llm=$LLM_URL
  smtp=; mail=($(mail_env "$t"))
  # smtpadmin gives the server the fake mail server in the page, not in .env.
  if [ ${#mail[@]} -gt 0 ] || [ "$t" = smtpadmin ]; then node e2e/fake-smtp.mjs & smtp=$!; fi
  mail+=($(oidc_env "$t") $(hook_env "$t"))
  if [ "$t" = sso ]; then node e2e/fake-oidc.mjs & smtp="$smtp $!"; fi
  # The Jira that the bookmarklet reads.
  if [ "$t" = jiraexport ]; then node e2e/fake-jira.mjs & smtp="$smtp $!"; fi
  if [ "$t" = confluence ]; then node e2e/fake-confluence.mjs & smtp="$smtp $!"; fi
  (cd "$WORK/app" && HELP_GREETING=$(greeting_env "$t") AI_SETUP_CHECK=off UPDATE_CHECK=off LABEL_DELAY=$(label_delay "$t") LLM_URL=$llm PORT=$PORT DATA_DIR="$WORK/data" exec env "${mail[@]}" node server/index.ts) > "$OUT/$t.server.log" 2>&1 &
  server=$!
  for _ in $(seq 1 50); do curl -sf "localhost:$PORT/api/me" >/dev/null && break; sleep 0.2; done
  (cd "$OUT" && env "${env[@]}" node --import "$ROOT/e2e/korean-ui.mjs" "$ROOT/e2e/tests/$t.mjs") > "$OUT/$t.txt" 2>&1
  code=$?
  kill $server $fake $smtp 2>/dev/null; wait $server $fake $smtp 2>/dev/null
  grep -E '^(ok|FAIL)' -A4 "$OUT/$t.txt" | grep -vE '^ok|^--$' | sed 's/^/   /'
  ok=$(grep -c '^ok' "$OUT/$t.txt"); bad=$(grep -c '^FAIL' "$OUT/$t.txt")
  if [ "$bad" -gt 0 ] || [ $code -ne 0 ] || grep -q "^console errors: \[.\+PAGE" "$OUT/$t.txt"; then
    failed=$((failed + 1)); broken+=("$t")
    [ $code -ne 0 ] && [ "$bad" -eq 0 ] && tail -5 "$OUT/$t.txt" | sed 's/^/   /'
  else
    passed=$((passed + 1))
  fi
  echo "   단계 ${ok}개 통과, ${bad}개 실패"
done

echo
echo "== 시험 ${passed}개 통과, ${failed}개 실패${skipped:+, 실제 모델이 없어 건너뜀: ${skipped[*]}}"
[ ${#broken[@]} -gt 0 ] && echo "   실패: ${broken[*]}"
echo "   기록과 화면: e2e/.out/"
[ ${#broken[@]} -eq 0 ]
