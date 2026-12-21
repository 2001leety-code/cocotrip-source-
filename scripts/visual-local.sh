#!/usr/bin/env bash
# 클라우드 세션의 push 전 시각 회귀 검사 (2026-12-21, .claude/rules/pre-push-heavy-checks.md).
# GitHub 은 visual 을 이제 주 1회(main 기준)만 돌린다. PR 단계 확인은 이 스크립트로 한다.
#
#  1) 가짜 Firebase 값으로 빌드 — 진짜 키를 쓰지 않는다. 셸 env 가 .env 파일보다 우선이라 PC 에서도 가짜 값이 이긴다.
#  2) 빌드 결과를 127.0.0.1 에서만 서빙, /api 는 503 (운영으로 새는 요청 0 — dev 서버 금지 이유).
#  3) playwright.visual.config.ts 를 그 주소로 실행. 추가 인자는 playwright 에 그대로 넘긴다.
#
# 클라우드 컨테이너: PW_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium 을 준다 (재설치 금지).
# 판정: baseline PNG 는 GitHub Ubuntu 이미지에서 만들었다. 다른 OS·폰트에선 글자 모양만 달라
#   landing header-fold 가 수 % 차이 날 수 있다 → diff PNG 를 열어 배치(위치·크기·넘침)가 같은지 본다.
#   배치가 다르면 실패로 보고 고친다. 최종 픽셀 판정은 GitHub 주 1회 실행과 수동 실행(workflow_dispatch).
set -u
cd "$(dirname "$0")/.."
PORT="${VISUAL_LOCAL_PORT:-5299}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/cocotrip-visual-local-XXXXXX")"
echo "[visual-local] build → $WORK/dist"
if ! VITE_FIREBASE_API_KEY=offline-dummy-key \
     VITE_FIREBASE_AUTH_DOMAIN=offline.local \
     VITE_FIREBASE_PROJECT_ID=offline-dummy \
     VITE_FIREBASE_APP_ID=1:1:web:1 \
     VITE_FIREBASE_STORAGE_BUCKET=offline.local \
     VITE_FIREBASE_MESSAGING_SENDER_ID=1 \
     npx vite build --outDir "$WORK/dist" >"$WORK/build.log" 2>&1; then
  echo "[visual-local] build failed:"; tail -30 "$WORK/build.log"; exit 1
fi
node scripts/ci/static-serve.mjs "$WORK/dist" "$PORT" >"$WORK/serve.log" 2>&1 &
SRV=$!
trap 'kill "$SRV" 2>/dev/null; rm -rf "$WORK"' EXIT
up=""
for _ in $(seq 1 30); do
  if curl -fs -o /dev/null "http://127.0.0.1:$PORT/"; then up=1; break; fi
  sleep 0.5
done
if [ -z "$up" ]; then
  echo "[visual-local] local server did not start on 127.0.0.1:$PORT:"; cat "$WORK/serve.log"; exit 1
fi
BASE_URL="http://127.0.0.1:$PORT" npx playwright test --config=playwright.visual.config.ts --trace off "$@"
