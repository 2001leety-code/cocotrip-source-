#!/usr/bin/env bash
# Unit test for scripts/vercel-ignore.sh
# 회귀 가드: PR after #477 — VERCEL_GIT_PREVIOUS_SHA unreachable 케이스 (set -e + shallow clone)
# 실행: bash scripts/test-vercel-ignore.sh

set -u
# 부르는 쪽 환경의 Vercel 값이 새어 들어오면 결과가 달라진다 — 각 case 가 직접 정한다.
unset VERCEL_ENV VERCEL_GIT_COMMIT_REF VERCEL_GIT_COMMIT_MESSAGE VERCEL_GIT_PREVIOUS_SHA VERCEL_GIT_REPO_OWNER VERCEL_GIT_REPO_SLUG VERCEL_IGNORE_GITHUB_TOKEN
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
TARGET="$SCRIPT_DIR/vercel-ignore.sh"
PASS=0
FAIL=0
TOTAL=0

# 각 case 마다 임시 git repo 생성 → vercel-ignore.sh 실행 → exit code 확인
run_case() {
  local name="$1"
  local expected_exit="$2"
  local setup_fn="$3"
  TOTAL=$((TOTAL+1))

  local tmp
  tmp=$(mktemp -d)
  (
    cd "$tmp"
    git init -q -b main
    git config user.email t@t
    git config user.name t
    # setup_fn 정의된 환경 + 커밋 생성
    eval "$setup_fn"
    # vercel-ignore.sh 실행
    bash "$TARGET" >/tmp/vci-out 2>&1
    actual_exit=$?
    if [ "$actual_exit" = "$expected_exit" ]; then
      echo "  PASS: $name (exit=$actual_exit)"
      exit 0
    else
      echo "  FAIL: $name (expected=$expected_exit, actual=$actual_exit)"
      echo "    output: $(cat /tmp/vci-out)"
      exit 1
    fi
  )
  local rc=$?
  if [ "$rc" = "0" ]; then
    PASS=$((PASS+1))
  else
    FAIL=$((FAIL+1))
  fi
  rm -rf "$tmp"
}

echo "== vercel-ignore.sh unit tests =="

# Case 1: skip keyword in commit msg → exit 0
run_case "skip keyword [skip ci]" 0 '
  echo "x" > a.txt && git add . && git commit -q -m "fix [skip ci]"
'

# Case 2: WIP prefix → exit 0
run_case "WIP prefix" 0 '
  echo "x" > a.txt && git add . && git commit -q -m "WIP: refactor"
'

# NOTE (#1125): HEAD^ fallback 제거 후로는 base 를 못 구하면 무조건 build (fail-safe) 다.
# 따라서 "skip 이 나와야 하는" 케이스는 반드시 base 를 하나 쥐어줘야 한다 (origin/main 또는 PREV).
# base 없는 케이스가 build 로 통과하면 IGNORE_RE 로직이 아니라 fail-safe 를 테스트하는 셈이라
# 가드가 조용히 죽는다 → 아래 케이스들은 init 직후 origin/main 을 심어준다.

# Case 3: code change (src/) → exit 1 (build)
run_case "code change → build" 1 '
  mkdir -p src && echo "x" > src/foo.ts && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > src/foo.ts && git add . && git commit -q -m "code change"
'

# Case 4: docs-only change → exit 0 (skip)
run_case "docs-only change → skip" 0 '
  mkdir -p docs && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > docs/a.md && git add . && git commit -q -m "docs update"
'

# Case 5: VERCEL_GIT_PREVIOUS_SHA points to UNREACHABLE commit → exit 1 (build, fail-safe)
# 핵심 회귀 가드 — abandoned PR 또는 recreated branch 시나리오
run_case "VERCEL_GIT_PREVIOUS_SHA unreachable → build" 1 '
  echo "x" > a.txt && git add . && git commit -q -m "init"
  export VERCEL_GIT_PREVIOUS_SHA="deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
'

# Case 6: VERCEL_GIT_PREVIOUS_SHA valid + code change → exit 1 (build)
run_case "VERCEL_GIT_PREVIOUS_SHA valid + code → build" 1 '
  mkdir -p src && echo "x" > src/foo.ts && git add . && git commit -q -m "init"
  PREV=$(git rev-parse HEAD)
  echo "y" > src/foo.ts && git add . && git commit -q -m "change"
  export VERCEL_GIT_PREVIOUS_SHA="$PREV"
'

# Case 7: VERCEL_GIT_PREVIOUS_SHA valid + docs-only → exit 0 (skip)
run_case "VERCEL_GIT_PREVIOUS_SHA valid + docs → skip" 0 '
  mkdir -p docs && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  PREV=$(git rev-parse HEAD)
  echo "y" > docs/a.md && git add . && git commit -q -m "docs"
  export VERCEL_GIT_PREVIOUS_SHA="$PREV"
'

# Case 8: empty diff (HEAD == BASE) → exit 1 (fail-safe)
run_case "empty diff → build (fail-safe)" 1 '
  echo "x" > a.txt && git add . && git commit -q -m "init"
  PREV=$(git rev-parse HEAD)
  export VERCEL_GIT_PREVIOUS_SHA="$PREV"
'

# Case 9: no parent (initial commit, no origin) → exit 1 (build, fail-safe)
run_case "no parent, no origin → build (fail-safe)" 1 '
  echo "x" > a.txt && git add . && git commit -q -m "init"
'

# Case 10: image-only change → exit 0 (skip)
run_case "image-only change → skip" 0 '
  echo "x" > a.txt && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > pic.png && git add . && git commit -q -m "img"
'

# Case 11: mixed code + docs → exit 1 (build, code wins)
run_case "mixed code + docs → build" 1 '
  mkdir -p src docs && echo "x" > src/a.ts && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > src/a.ts && echo "y" > docs/a.md && git add . && git commit -q -m "mixed"
'

# Case 12: VERCEL_GIT_PREVIOUS_SHA unreachable + origin/main valid → fallback to merge-base → 정상 동작
run_case "VERCEL_GIT_PREVIOUS_SHA unreachable + origin/main valid → fallback" 1 '
  mkdir -p src && echo "x" > src/a.ts && git add . && git commit -q -m "init"
  git remote add origin "$PWD"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > src/a.ts && git add . && git commit -q -m "code"
  export VERCEL_GIT_PREVIOUS_SHA="deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
'

# Case 13: public/ 자산(이미지)-only change → exit 1 (build) — #954/#955 로고 회귀 가드.
# public/ 밑 자산은 배포돼야 prod 반영 → 이미지여도 빌드해야 함 (Case 10 루트 png 스킵과 대비).
run_case "public/ image-only change → build" 1 '
  mkdir -p public/images && echo "x" > public/images/logo.png && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > public/images/logo.png && git add . && git commit -q -m "logo update"
'

# Case 14: public/ 매니페스트/favicon 변경 → exit 1 (build)
run_case "public/ manifest change → build" 1 '
  mkdir -p public && echo "x" > public/favicon.png && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  printf "%s" "{}" > public/manifest.webmanifest && git add . && git commit -q -m "manifest"
'

# Case 15: public/ 변경 + 루트 잡png 섞임 → exit 1 (public 가 빌드 트리거, 루트 png 스킵에도 우선)
run_case "public/ asset + root png → build" 1 '
  mkdir -p public/icons && echo "x" > public/icons/icon.png && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > public/icons/icon.png && echo "z" > screenshot.png && git add . && git commit -q -m "mixed"
'

# Case 16: 멀티커밋 푸시 + origin/main unreachable + 마지막 커밋만 ignorable → exit 1 (build)
# 핵심 회귀 가드 — PR #1125 사고. Vercel shallow clone 에는 origin/main 이 없어서
# merge-base 경로가 불발하고 HEAD^ 로 떨어졌다. 그 결과 PR 전체(api/·src/ 35파일)가 아니라
# 마지막 tests/ 커밋 하나만 보고 빌드를 통째로 스킵 → 프리뷰 URL 소실 → sandbox 결제 e2e 차단.
# HEAD^ 는 "이번 푸시의 새 커밋 전체"를 대표하지 못하므로 스킵 근거가 될 수 없다.
run_case "multi-commit + origin/main unreachable + last commit ignorable → build" 1 '
  mkdir -p src tests && echo "x" > src/a.ts && git add . && git commit -q -m "init"
  echo "y" > src/a.ts && git add . && git commit -q -m "feat: code change"
  mkdir -p tests && echo "t" > tests/a.test.ts && git add . && git commit -q -m "test: add coverage"
'

# Case 17: 멀티커밋 + origin/main reachable + 마지막 커밋만 ignorable → exit 1 (build)
# merge-base 경로가 살아있으면 PR 전체 diff(code 포함)를 보므로 당연히 build.
run_case "multi-commit + origin/main reachable + last commit ignorable → build" 1 '
  mkdir -p src && echo "x" > src/a.ts && git add . && git commit -q -m "init"
  git remote add origin "$PWD"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > src/a.ts && git add . && git commit -q -m "feat: code change"
  mkdir -p tests && echo "t" > tests/a.test.ts && git add . && git commit -q -m "test: add coverage"
'

# Case 18: 과잉수정 방지 — PR 전체가 ignorable 이면 여전히 skip 해야 한다 (비용).
# 목표는 "항상 빌드" 가 아니라 "PR 전체 diff 로 판단".
run_case "multi-commit docs-only PR + origin/main reachable → skip" 0 '
  mkdir -p docs && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  git remote add origin "$PWD"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > docs/a.md && git add . && git commit -q -m "docs: update"
  echo "z" > docs/b.md && git add . && git commit -q -m "docs: more"
'

# Case 19~21: origin/main 없는 Vercel clone + github.com 에서 main 을 fetch 하는 경로 (2026-12-21 비공개 대비).
# 실제 github.com 대신 GIT_CONFIG_GLOBAL 의 url.insteadOf 로 로컬 bare 저장소를 가리킨다 (네트워크 0).
# fake_github <dir> — 현재 저장소 main 을 bare 로 복사하고 https://github.com/o/r.git 을 그쪽으로 돌린다.
FAKE_GH_SETUP='
  fake_github() {
    git clone -q --bare . "$1/r.git"
    printf "[url \"file://%s/r.git\"]\n\tinsteadOf = https://github.com/o/r.git\n" "$1" > "$1/gitconfig"
    export GIT_CONFIG_GLOBAL="$1/gitconfig" VERCEL_GIT_REPO_OWNER=o VERCEL_GIT_REPO_SLUG=r
  }
'

# Case 19: 토큰 있음 + main fetch 성공 + docs-only → skip (토큰 경로로 base 를 찾았다)
run_case "token fetch main + docs-only → skip" 0 "$FAKE_GH_SETUP"'
  GH="$PWD/.git/fake-gh"; mkdir -p "$GH"
  mkdir -p docs && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  fake_github "$GH"
  echo "y" > docs/a.md && git add . && git commit -q -m "docs"
  export VERCEL_IGNORE_GITHUB_TOKEN="tok-SHOULD-NOT-LEAK-19"
'
# 19 가 익명 fallback 이 아니라 토큰 경로로 통과했는지, 그리고 토큰이 출력에 없는지 (출력은 다음 case 가 덮어쓴다).
if grep -q "token main fetch failed" /tmp/vci-out || grep -q "SHOULD-NOT-LEAK" /tmp/vci-out; then
  echo "  FAIL: case 19 used the anonymous fallback or leaked the token"; TOTAL=$((TOTAL+1)); FAIL=$((FAIL+1))
else
  echo "  PASS: case 19 took the token path, token not in output"; TOTAL=$((TOTAL+1)); PASS=$((PASS+1))
fi

# Case 20: 토큰 없음 (지금 운영과 같음) + 익명 fetch 성공 + code → build
run_case "anonymous fetch main + code → build" 1 "$FAKE_GH_SETUP"'
  GH="$PWD/.git/fake-gh"; mkdir -p "$GH"
  mkdir -p src && echo "x" > src/a.ts && git add . && git commit -q -m "init"
  fake_github "$GH"
  echo "y" > src/a.ts && git add . && git commit -q -m "code"
  unset VERCEL_IGNORE_GITHUB_TOKEN
'

# Case 21: 토큰 있음 + fetch 전부 실패 (비공개인데 토큰 틀림·GitHub 장애) → build (fail-safe)
run_case "token set + fetch fails → build (fail-safe)" 1 '
  mkdir -p docs && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  echo "y" > docs/a.md && git add . && git commit -q -m "docs"
  printf "[url \"file:///nonexistent-vci/r.git\"]\n\tinsteadOf = https://github.com/o/r.git\n" > "$PWD/.git/gc-21"
  export GIT_CONFIG_GLOBAL="$PWD/.git/gc-21" VERCEL_GIT_REPO_OWNER=o VERCEL_GIT_REPO_SLUG=r
  export VERCEL_IGNORE_GITHUB_TOKEN="tok-SHOULD-NOT-LEAK-21"
'
if grep -q "SHOULD-NOT-LEAK" /tmp/vci-out; then
  echo "  FAIL: token leaked into vercel-ignore output"
  TOTAL=$((TOTAL+1)); FAIL=$((FAIL+1))
else
  echo "  PASS: token not in vercel-ignore output"
  TOTAL=$((TOTAL+1)); PASS=$((PASS+1))
fi

# Case 22 이후 (2026-12-23): 미리보기는 마지막 커밋이 [preview] 로 달라고 할 때만, 운영은 메시지와 상관없이.
# CODE <메시지> — main 을 심고 src/ 를 바꾸는 커밋을 만든다.
CODE_SETUP='
  CODE() {
    mkdir -p src && echo "x" > src/a.ts && git add . && git commit -q -m "init"
    git update-ref refs/remotes/origin/main HEAD
    echo "y" > src/a.ts && git add . && git commit -q -m "$1"
  }
'
run_case "preview: code change, not requested → skip" 0 "$CODE_SETUP"'
  CODE "feat: code"; export VERCEL_ENV=preview
'
run_case "preview: [astra-ready] alone is not a request → skip" 0 "$CODE_SETUP"'
  CODE "feat: code [astra-ready]"; export VERCEL_ENV=preview
'
run_case "preview: [preview] in subject → build" 1 "$CODE_SETUP"'
  CODE "feat: code [preview]"; export VERCEL_ENV=preview
'
run_case "preview: [Preview] in body, any case → build" 1 "$CODE_SETUP"'
  CODE "feat: code

please [Preview]"; export VERCEL_ENV=preview
'
run_case "preview: the plain word preview is not a request → skip" 0 "$CODE_SETUP"'
  CODE "fix preview mail"; export VERCEL_ENV=preview
'
run_case "preview: [preview] with [skip vercel] → skip" 0 "$CODE_SETUP"'
  CODE "feat: code [preview] [skip vercel]"; export VERCEL_ENV=preview
'
run_case "preview: request on an older commit only → skip" 0 "$CODE_SETUP"'
  CODE "feat: code [preview]"
  echo "z" > src/a.ts && git add . && git commit -q -m "fix: after preview"
  export VERCEL_ENV=preview
'
run_case "preview: requested on an empty commit → build" 1 "$CODE_SETUP"'
  CODE "feat: code"; git commit -q --allow-empty -m "chore: last check [preview]"; export VERCEL_ENV=preview
'
run_case "preview: unreadable commit message → build (fail-safe)" 1 '
  export VERCEL_ENV=preview
'
run_case "production: code change → build" 1 "$CODE_SETUP"'
  CODE "feat: code"; export VERCEL_ENV=production VERCEL_GIT_COMMIT_REF=main
'
run_case "production: squash message carries [skip vercel] → build" 1 "$CODE_SETUP"'
  CODE "feat: code (#1)

* wip [skip vercel]
* WIP: more [skip ci]"; export VERCEL_ENV=production VERCEL_GIT_COMMIT_REF=main
'
run_case "production: docs-only → skip as before" 0 '
  mkdir -p docs && echo "x" > docs/a.md && git add . && git commit -q -m "init"
  git update-ref refs/remotes/origin/main HEAD
  echo "y" > docs/a.md && git add . && git commit -q -m "docs [preview]"
  export VERCEL_ENV=production VERCEL_GIT_COMMIT_REF=main
'
run_case "main without VERCEL_ENV: [skip vercel] text → build" 1 "$CODE_SETUP"'
  CODE "feat: code [skip vercel]"; export VERCEL_GIT_COMMIT_REF=main
'

# --classify: pr-i18n-smoke.yml 이 "미리보기 없이 통과시켜도 되는 PR 인가"를 묻는 길.
classify_case() {
  TOTAL=$((TOTAL+1))
  printf "$3" | bash "$TARGET" --classify >/tmp/vci-out 2>&1
  local actual=$?
  if [ "$actual" = "$2" ]; then PASS=$((PASS+1)); echo "  PASS: classify $1 (exit=$actual)"
  else FAIL=$((FAIL+1)); echo "  FAIL: classify $1 (expected=$2, actual=$actual)"; fi
}
classify_case "docs, tests, scripts only → not needed" 0 'docs/a.md\ntests/unit/a.test.ts\nscripts/x.sh\n'
classify_case "tests + src → needed" 1 'tests/unit/a.test.ts\nsrc/a.ts\n'
classify_case "public/ svg → needed" 1 'public/icons/a.svg\n'
classify_case "empty list → needed (fail-safe)" 1 ''

# --smoke-mode: 필수 검사 smoke 를 어디서 돌릴지 (none / github / preview).
smoke_case() {
  TOTAL=$((TOTAL+1))
  local actual
  actual=$(printf "$3" | bash "$TARGET" --smoke-mode 2>&1)
  if [ "$actual" = "$2" ]; then PASS=$((PASS+1)); echo "  PASS: smoke-mode $1 ($actual)"
  else FAIL=$((FAIL+1)); echo "  FAIL: smoke-mode $1 (expected=$2, actual=$actual)"; fi
}
smoke_case "docs, tests, scripts only" none 'docs/a.md\ntests/unit/a.test.ts\nscripts/x.sh\n'
smoke_case "page code" github 'src/pages/A.tsx\ntests/unit/a.test.ts\n'
smoke_case "server code" github 'api/chat.js\n'
smoke_case "public/ picture" github 'public/icons/a.svg\n'
smoke_case "the check itself: workflow" github '.github/workflows/pr-i18n-smoke.yml\ndocs/a.md\n'
smoke_case "the check itself: spec" github 'tests/e2e/nav-link-transitions.spec.ts\n'
smoke_case "another workflow" none '.github/workflows/pr-tests.yml\n'
smoke_case "another e2e spec" none 'tests/e2e/map-editorial.spec.ts\n'
smoke_case "package list next to page code" preview 'src/a.ts\npackage-lock.json\n'
smoke_case "package.json alone" preview 'package.json\n'
smoke_case "vercel.json" preview 'vercel.json\n'
smoke_case "vite config" preview 'vite.config.ts\nsrc/a.ts\n'
smoke_case "tsconfig.app.json" preview 'tsconfig.app.json\n'
smoke_case "script that runs only in the Vercel build" preview 'scripts/bundle-sentry-for-vercel.mjs\n'
smoke_case "a package.json in another folder" github 'android-owner/package.json\n'
smoke_case "empty list (fail-safe)" preview ''
# [preview] 로 부른 PR 은 그 미리보기의 결과가 필수 검사를 맡는다.
export SMOKE_HEAD_MESSAGE="fix: payment

[astra-ready] [preview]"
smoke_case "server code, last commit asks for a preview" preview 'api/capturePaypalOrder.js\n'
smoke_case "docs only, last commit asks for a preview" none 'docs/a.md\n'
export SMOKE_HEAD_MESSAGE="fix: page [preview] [skip vercel]"
smoke_case "preview word next to a skip word (no preview is built)" github 'src/a.ts\n'
unset SMOKE_HEAD_MESSAGE

# Summary
echo
echo "== Summary =="
echo "Total: $TOTAL, Pass: $PASS, Fail: $FAIL"

if [ "$FAIL" = "0" ]; then
  exit 0
else
  exit 1
fi
