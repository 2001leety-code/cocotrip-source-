#!/usr/bin/env bash
# Vercel ignoreCommand — 빌드 스킵 결정 스크립트.
# vercel.json 의 ignoreCommand 가 256자 제한을 넘어 별도 파일로 분리 (PR after #243).
#
# 종료 코드:
#   0 = 빌드 스킵
#   1 = 빌드 진행
#
# 트리거 (2026-12-23 운영자 "바꿔.": 미리보기는 달라고 할 때만 만든다):
#   운영 (VERCEL_ENV=production = main)
#     - 커밋 메시지는 보지 않는다. squash 로 합치면 가지 커밋의 [skip vercel] 글자가 main 메시지로 따라와
#       운영 배포가 조용히 빠질 수 있기 때문이다. 바뀐 파일만 보고 정한다 (아래 2).
#   미리보기 (VERCEL_ENV=preview)
#     - 마지막 커밋 메시지에 [skip ci]·[skip vercel]·[no deploy]·WIP → 스킵 ([preview] 와 같이 있어도 스킵)
#     - 마지막 커밋 메시지에 [preview] → 빌드 (파일은 보지 않는다)
#     - 그 외 → 스킵 (push 마다 만들던 미리보기가 하루 100개를 넘었다)
#     - 여러 커밋을 한 번에 push 하면 Vercel 은 마지막 커밋만 본다 → [preview] 는 마지막 커밋에.
#   VERCEL_ENV 를 모를 때 → 예전 규칙 그대로 (키워드 → 파일 → 빌드)
#
# 필수 검사 smoke 는 GitHub 이 스스로 빌드한 화면에서 돈다 (2026-12-25). 합치기 전 [preview] 가 꼭 필요한 것은
# 빌드 설정·패키지 목록을 바꾼 PR 뿐이다 (아래 PREVIEW_ONLY_RE).
#
# `--classify`: 파일 목록을 stdin 으로 받아 "사이트와 무관한 파일뿐인가"만 답한다 (0 = 무관, 1 = 관련 있음).
# `--smoke-mode`: 같은 목록으로 smoke 를 어디서 돌릴지 한 단어로 답한다 (언제나 exit 0). pr-i18n-smoke.yml 이 쓴다.
#   마지막 커밋 메시지는 SMOKE_HEAD_MESSAGE 로 받는다.
#   none = 볼 화면이 없다 / github = GitHub 에서 빌드해 본다 / preview = Vercel 미리보기에서 봐야 한다
#   목록을 두 곳에 두면 어긋나므로 판단은 전부 이 파일에 둔다.
#
# Fail-safe 원칙: 어떤 비정상 상황에서도 exit 0/1 만 반환 (non-binary exit = Vercel "Error").
# set -e 사용 안 함 — 명시적 fallback 으로 BASE-unreachable 등 케이스 대응.
# 회귀 차단: scripts/test-vercel-ignore.sh + P94 lint + 메모리 (#PR after 477).

# 빌드 무관 패턴 (모든 변경이 이 패턴이면 스킵)
IGNORE_RE='^(docs/|\.github/|\.agent/|\.claude/|\.idx/|\.vscode/|tests/|scripts/|reports/|outputs/|food_data/|preview/)'
IGNORE_RE="${IGNORE_RE}|^(deploys\.txt|error\.log|\.gitignore|\.gitattributes|\.editorconfig|\.claudeignore)$"
IGNORE_RE="${IGNORE_RE}|.+\.md$"
IGNORE_RE="${IGNORE_RE}|.+\.(png|jpe?g|webp|svg|gif|ico|bmp|tiff?)$"
IGNORE_RE="${IGNORE_RE}|.+\.(txt|log)$"

# Vercel 에서 실제로 빌드해 봐야 아는 것: 빌드 설정, 패키지 목록, Vercel 빌드에서만 도는 스크립트.
PREVIEW_ONLY_RE='^(vercel\.json|\.vercelignore|package\.json|package-lock\.json|\.npmrc|\.nvmrc|\.node-version)$'
PREVIEW_ONLY_RE="${PREVIEW_ONLY_RE}|^(vite|postcss|tailwind)\.config\.[a-z]+$|^tsconfig[^/]*\.json$|^middleware\.[a-z]+$"
PREVIEW_ONLY_RE="${PREVIEW_ONLY_RE}|^scripts/(bundle-sentry-for-vercel|build-prerender|audit-prerender-artifacts)\.mjs$"
PREVIEW_ONLY_RE="${PREVIEW_ONLY_RE}|^scripts/lib/(prerender-strip|critical-css)\.mjs$|^api/_shared/sentry-sdk\.js$"

# smoke 검사 자신을 이루는 파일. 사이트 코드가 아니어도, 바꾸면 검사를 실제로 돌려 봐야 한다.
SMOKE_SELF_RE='^\.github/workflows/pr-i18n-smoke\.yml$|^scripts/vercel-ignore\.sh$|^scripts/ci/(static-serve\.mjs|smoke-[a-z-]+\.sh)$'
SMOKE_SELF_RE="${SMOKE_SELF_RE}|^playwright\.config\.ts$|^tests/(playwright-base-url|global-setup)\.ts$|^tests/e2e/fixtures/"
SMOKE_SELF_RE="${SMOKE_SELF_RE}|^tests/e2e/(i18n-locale-smoke|nav-link-transitions|analytics-guard|charter-entry-friction|charter-funnel-probe)\.spec\.ts$"

# needs_build <줄바꿈으로 나눈 파일 목록> — 빌드가 필요하면 0, 전부 빌드 무관이면 1.
needs_build() {
  # public/ 정적 자산(로고·아이콘·favicon·매니페스트 등)은 빌드+배포돼야 prod 에 반영됨.
  # 이미지(.png 등)여도 public/ 밑이면 스킵하면 안 됨 — 스킵하면 CDN 이 옛 자산을 계속 서빙해서
  # 변경이 영영 prod 에 안 뜸. 회귀: #954/#955 (공식 로고·아이콘 교체)가 .png-only 라 위
  # IGNORE_RE 이미지 규칙에 걸려 4회 연속 빌드 스킵(CANCELED) → prod 미반영 → 이 가드 추가.
  # (루트의 잡다한 스크린샷 png 는 여전히 스킵 — public/ 밑만 빌드.)
  if echo "$1" | grep -qE '^public/'; then
    echo "[ignore] public/ asset changed → build (deploy needed)"
    return 0
  fi
  if echo "$1" | grep -qvE "$IGNORE_RE"; then
    echo "[ignore] code changes detected → build"
    return 0
  fi
  echo "[ignore] all changes ignorable → skip build"
  return 1
}

# 미리보기를 달라는(preview_asked) / 만들지 말라는(build_unwanted) 커밋 메시지인가. 둘 다 있으면 만들지 않는다.
build_unwanted() { echo "$1" | grep -qiE '\[skip ci\]|\[skip vercel\]|\[no deploy\]|^WIP'; }
preview_asked() { echo "$1" | grep -qiF '[preview]'; }

if [ "${1:-}" = "--classify" ]; then
  FILES=$(cat)
  # 빈 목록은 "모른다" 이므로 미리보기 필요로 답한다 (fail-safe).
  if [ -z "$FILES" ] || needs_build "$FILES"; then exit 1; fi
  exit 0
fi

if [ "${1:-}" = "--smoke-mode" ]; then
  FILES=$(cat)
  # 빈 목록은 "모른다" 이므로 가장 엄한 쪽(미리보기)으로 답한다.
  if [ -z "$FILES" ] || echo "$FILES" | grep -qE "$PREVIEW_ONLY_RE"; then echo "preview"
  elif echo "$FILES" | grep -qE "$SMOKE_SELF_RE" || needs_build "$FILES" >/dev/null; then
    # 미리보기를 달라고 한 PR 은 그 미리보기의 결과가 필수 검사를 맡는다. GitHub 결과가 먼저 `smoke` 로 통과하면
    # Vercel 빌드가 실패해도 합칠 수 있게 된다 (Astra #1691).
    if preview_asked "${SMOKE_HEAD_MESSAGE:-}" && ! build_unwanted "${SMOKE_HEAD_MESSAGE:-}"; then echo "preview"; else echo "github"; fi
  else echo "none"
  fi
  exit 0
fi
if [ "${1:-}" = "--smoke-self" ]; then
  # 0 = 검사 자신이 바뀌었다 (망가뜨린 화면으로 검사를 시험한다)
  if grep -qE "$SMOKE_SELF_RE"; then exit 0; fi
  exit 1
fi

# 1) 어디로 가는 배포인지 + 마지막 커밋 메시지
COMMIT_MSG=$(git log -1 --pretty=%B 2>/dev/null || true)
[ -n "$COMMIT_MSG" ] || COMMIT_MSG="${VERCEL_GIT_COMMIT_MESSAGE:-}"

if [ "${VERCEL_ENV:-}" = "production" ] || { [ -z "${VERCEL_ENV:-}" ] && [ "${VERCEL_GIT_COMMIT_REF:-}" = "main" ]; }; then
  echo "[ignore] production deploy → commit message keywords are not read"
else
  if build_unwanted "$COMMIT_MSG"; then
    echo "[ignore] commit message has skip keyword → skip build"
    exit 0
  fi
  if [ "${VERCEL_ENV:-}" = "preview" ]; then
    if [ -z "$COMMIT_MSG" ]; then
      echo "[ignore] preview: commit message unreadable → build (fail-safe)"
      exit 1
    fi
    if preview_asked "$COMMIT_MSG"; then
      echo "[ignore] preview: requested with [preview] → build"
      exit 1
    fi
    echo "[ignore] preview: not requested → skip build. 필요하면 마지막 커밋 메시지에 [preview] 를 넣으세요."
    exit 0
  fi
fi

# 2) 변경 파일 diff base — Vercel 멀티커밋 푸시 + 신규 PR 정확도.
# Preference order:
#   a) VERCEL_GIT_PREVIOUS_SHA (Vercel 이 직전 deploy 기준 비교용으로 제공)
#      직전 배포 시점 프리뷰가 이미 존재하고, 그 이후 커밋을 "누적" 으로 보므로
#      멀티커밋 푸시에서도 앞 커밋을 놓치지 않는다.
#      ⚠️ abandoned/recreated PR 의 경우 shallow clone 에 없을 수 있음 → 도달 가능성 검증 후 사용 (#477)
#   b) main 머지 base (신규 PR — 전체 PR diff 평가)
#   c) base 를 못 구하면 build (fail-safe)
#
# ⚠️ HEAD^ fallback 은 의도적으로 제거됨 (#1125). HEAD^ 는 "이번 푸시로 들어온 새 커밋 전체"를
# 대표하지 못한다 — 멀티커밋 푸시면 마지막 커밋 하나만 보게 된다. 실제 사고:
# feat/payment-p0-capture-integrity 가 api/·src/·firestore.rules 35파일을 바꿨는데
# 마지막 커밋이 tests/ 하나뿐이라 IGNORE_RE 에 걸려 PR 전체 빌드가 스킵 → 프리뷰 URL 소실 →
# 운영자 sandbox 결제 e2e(머지 게이트) 차단. base 불명이면 스킵하지 말고 빌드해야 한다.
BASE=""
BASE_SRC=""

# is_commit_reachable <sha> — 로컬 (shallow) clone 에 commit object 있는지 확인. set -e 없이도 안전.
is_commit_reachable() {
  git rev-parse --verify --quiet "$1^{commit}" >/dev/null 2>&1
}

# resolve_main_ref — main 을 가리키는 사용 가능한 ref 를 stdout 으로 반환. 없으면 비어있음.
#
# 2026-07-15 Vercel 빌드 환경 실측 (#1125 진단 배포):
#   shallow=true / `git remote` = 빈 값 / refs/remotes/* = 없음
# → Vercel clone 에는 remote 자체가 없어서 origin/main 이 영영 안 잡히고, `git fetch origin` 은
#   exit 128 로 죽는다. 그래서 owner/slug 로 URL 을 직접 만들어 익명 fetch 한다 (public repo).
# repo 가 private 로 바뀌거나 GitHub 장애면 fetch 실패 → base 없음 → build (fail-safe).
# private 에서도 스킵 판단을 살리려면 VERCEL_IGNORE_GITHUB_TOKEN (아래) 을 Vercel 에 넣는다.
resolve_main_ref() {
  if git rev-parse --verify --quiet origin/main >/dev/null 2>&1; then
    echo "origin/main"
    return 0
  fi
  # stdout 은 ref 이름 전용 — 진단은 stderr 로 (Vercel 빌드 로그에 같이 남는다).
  if [ -n "$VERCEL_GIT_REPO_OWNER" ] && [ -n "$VERCEL_GIT_REPO_SLUG" ]; then
    local url="https://github.com/${VERCEL_GIT_REPO_OWNER}/${VERCEL_GIT_REPO_SLUG}.git"
    # 2026-12-21 비공개 대비 (Actions 사용 시간 줄이기 PR): 운영자가 Vercel 환경변수
    # VERCEL_IGNORE_GITHUB_TOKEN (이 저장소 Contents 읽기 전용 토큰) 을 넣어 두면 그 토큰으로 fetch 한다.
    # 없으면 지금처럼 익명 fetch. 토큰은 argv·URL·로그에 남기지 않는다 — git 의 GIT_CONFIG_* 환경변수로
    # extraheader 만 건네고, 출력은 전부 버린다. 실패하면 아래 익명 → 그것도 실패하면 build (fail-safe).
    # GIT_TERMINAL_PROMPT=0: 비공개 저장소에 익명 fetch 할 때 자격 증명 입력을 기다리며 멈추지 않게 한다.
    if [ -n "$VERCEL_IGNORE_GITHUB_TOKEN" ]; then
      local basic
      basic=$(printf 'x-access-token:%s' "$VERCEL_IGNORE_GITHUB_TOKEN" | base64 | tr -d '\n')
      if GIT_TERMINAL_PROMPT=0 GIT_CONFIG_COUNT=1 \
          GIT_CONFIG_KEY_0="http.https://github.com/.extraheader" \
          GIT_CONFIG_VALUE_0="Authorization: Basic ${basic}" \
          git fetch --quiet --depth=50 "$url" main >/dev/null 2>&1; then
        echo "FETCH_HEAD"
        return 0
      fi
      echo "[ignore] token main fetch failed → 익명 fetch 시도" >&2
    fi
    # --depth=50: PR 분기점이 main 최근 50커밋 안에 있으면 merge-base 성립.
    # 그보다 오래된 브랜치면 merge-base 불발 → build (fail-safe) 로 떨어진다.
    if GIT_TERMINAL_PROMPT=0 git fetch --quiet --depth=50 "$url" main >/dev/null 2>&1; then
      echo "FETCH_HEAD"
      return 0
    fi
    echo "[ignore] main fetch failed (repo private/GitHub 장애?) → base 불명" >&2
  else
    echo "[ignore] VERCEL_GIT_REPO_OWNER/SLUG unset → main ref 복원 불가" >&2
  fi
  return 1
}

if [ -n "$VERCEL_GIT_PREVIOUS_SHA" ] && is_commit_reachable "$VERCEL_GIT_PREVIOUS_SHA"; then
  BASE="$VERCEL_GIT_PREVIOUS_SHA"
  BASE_SRC="VERCEL_GIT_PREVIOUS_SHA"
else
  MAIN_REF=$(resolve_main_ref)
  if [ -n "$MAIN_REF" ]; then
    MB=$(git merge-base HEAD "$MAIN_REF" 2>/dev/null)
    if [ -n "$MB" ] && is_commit_reachable "$MB"; then
      BASE="$MB"
      BASE_SRC="merge-base($MAIN_REF)"
    fi
  fi
fi

if [ -z "$BASE" ]; then
  echo "[ignore] no PR-wide diff base resolvable → build (fail-safe)"
  exit 1
fi

# 어느 base 로 판단했는지 항상 남긴다 — #1125 때 이 로그가 없어서 (a)/(c) 중 무엇을 탔는지
# 빌드 로그만으로 알 수 없었고 원인 추정에 시간이 갈렸다.
echo "[ignore] diff base=$BASE (via $BASE_SRC)"

# git diff 가 실패하면 (BASE 가 갑자기 unreachable 되는 등) build (fail-safe).
# command substitution + set -e 미사용 패턴이라 git diff 실패 시 CHANGED 가 빈 문자열로 떨어지고 아래 분기에서 build 진행.
# (P94: || true 는 의도된 fail-safe — BASE unreachable 시 non-binary exit 방지. GIT_DIFF_EXIT 분기가
#  사실상 -z "$CHANGED" 와 겹쳐도 그대로 둠. 버그헌트 '데드코드' 지적은 P94 규칙상 false positive.)
CHANGED=$(git diff --name-only "$BASE" HEAD 2>/dev/null || true)
GIT_DIFF_EXIT=$?

if [ "$GIT_DIFF_EXIT" -ne 0 ] || [ -z "$CHANGED" ]; then
  echo "[ignore] git diff failed or empty (BASE=$BASE) → build (fail-safe)"
  exit 1
fi

if needs_build "$CHANGED"; then
  exit 1
fi
exit 0
