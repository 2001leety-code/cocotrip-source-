#!/usr/bin/env bash
# smoke 검사가 망가진 화면을 정말 잡는지 보인다. 검사 자신을 바꾼 PR 에서만 돈다 (pr-i18n-smoke.yml).
#
#   bash scripts/ci/smoke-proof.sh <dist> <멀쩡한 사이트 주소> <새 port>
#
# 빌드 결과를 복사해 /charter 와 /tours 화면 파일만 일부러 망가뜨리고 같은 검사를 돌린다.
#   1) 멀쩡한 사이트에서는 통과해야 한다 (검사 이름이 틀려 "검사 0개"로 실패하는 가짜 증거를 막는다)
#   2) 망가진 사이트에서는 실패해야 한다
#   3) 망가뜨리지 않은 /about 은 망가진 사이트에서도 통과해야 한다 (실패 까닭이 서버가 아니라 그 화면이라는 증거)
set -u
cd "$(dirname "$0")/../.."
DIST="$1"; GOOD="$2"; PORT="$3"
BROKEN="${DIST%/}-broken"
rm -rf "$BROKEN"; cp -r "$DIST" "$BROKEN"
for page in CharterNewPage ToursPage; do
  found=0
  for file in "$BROKEN"/assets/"$page"-*.js; do
    [ -f "$file" ] || continue
    echo 'throw new Error("broken on purpose: smoke-proof.sh");' > "$file"; found=1
  done
  if [ "$found" = 0 ]; then echo "::error::$page 파일을 찾지 못함. 화면 파일 이름이 바뀌었으면 이 목록도 고친다."; exit 1; fi
done
bash scripts/ci/smoke-site.sh serve "$BROKEN" "$PORT" || exit 1
BAD="http://127.0.0.1:$PORT"

run() { # <site> <spec> <test name>
  BASE_URL="$1" npx playwright test "tests/e2e/$2.spec.ts" -g "$3" --project='Desktop Chrome' \
    --retries=0 --reporter=line --output test-results/smoke-proof >/tmp/smoke-proof.log 2>&1
}
bad=0
expect_result() { # pass|fail <site> <spec> <test name> <label>
  local got=fail
  if run "$2" "$3" "$4"; then got=pass; fi
  if [ "$got" = "$1" ]; then echo "ok    $5: $got"
  else echo "::error::$5: expected $1, got $got"; tail -40 /tmp/smoke-proof.log; bad=1; fi
}
check() { # <spec> <test name> <label>
  expect_result pass "$GOOD" "$1" "$2" "$3 (good site)"
  expect_result fail "$BAD" "$1" "$2" "$3 (broken page)"
}
check i18n-locale-smoke 'i18n: ko /charter page title' '/charter title in Korean'
check nav-link-transitions 'home → /tours via nav Link' 'home to /tours'
check charter-funnel-probe '견적 첫 입력에 도달한다' 'first box of the charter quote'
expect_result pass "$BAD" i18n-locale-smoke 'i18n: ko /about page heading' '/about, not broken (broken site)'
exit "$bad"
