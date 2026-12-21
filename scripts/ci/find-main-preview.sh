#!/usr/bin/env bash
# 주 1회 main 기준 visual·pdf-golden 검사용 (2026-12-21, Actions 사용 시간 줄이기).
# main 코드는 운영(Production)으로만 배포되고, 운영엔 Preview 전용 시험 계정이 통하지 않는다
# (운영 자격증명을 쓰지 않는다 — docs/FIREBASE-ENV-SEPARATION.md). 그래서 "이미 main 에 들어간 커밋"의
# 가장 최근 성공 Preview 배포를 찾아 그 주소에서 검사한다 = 보통 가장 최근에 합쳐진 PR 의 마지막 미리보기.
# 출력: GITHUB_OUTPUT 에 url, sha. 최근 50개 Preview 배포 중 없으면 exit 1 (조용한 통과 금지).
# 필요: gh CLI, GH_TOKEN (deployments: read, contents: read), GITHUB_REPOSITORY.
set -u
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY unset}"
OUT="${GITHUB_OUTPUT:-/dev/stdout}"
rows=$(gh api "repos/$REPO/deployments?environment=Preview&per_page=50" --jq '.[] | "\(.id) \(.sha)"') || {
  echo "::error::deployments API failed"; exit 1; }
while read -r id sha; do
  [ -n "$id" ] || continue
  # compare/<sha>...main: ahead|identical = sha 가 main 의 조상(이미 합쳐짐).
  st=$(gh api "repos/$REPO/compare/${sha}...main" --jq .status 2>/dev/null) || continue
  case "$st" in ahead|identical) ;; *) continue ;; esac
  url=$(gh api "repos/$REPO/deployments/$id/statuses?per_page=20" \
    --jq '[.[] | select(.state == "success")][0] | (.target_url // .environment_url // "")' 2>/dev/null) || continue
  case "$url" in https://*) ;; *) continue ;; esac
  echo "url=$url" >> "$OUT"
  echo "sha=$sha" >> "$OUT"
  echo "[find-main-preview] $sha (deployment $id) -> $url" >&2
  exit 0
done <<< "$rows"
echo "::error::no successful Preview deployment of a commit already in main among the newest 50"
exit 1
