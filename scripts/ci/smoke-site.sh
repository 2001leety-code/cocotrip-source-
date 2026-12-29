#!/usr/bin/env bash
# 필수 검사 smoke 가 볼 사이트를 이 컴퓨터(GitHub 러너)에서 빌드하고 연다. pr-i18n-smoke.yml 이 쓴다.
#
#   bash scripts/ci/smoke-site.sh build <dist>         타입 검사 + 빌드
#   bash scripts/ci/smoke-site.sh static <dist>        운영처럼 공개 쪽을 굽기까지 한 빌드 (색인 확인 seo-check.mjs 가 본다)
#   bash scripts/ci/smoke-site.sh serve <dist> <port>  127.0.0.1:<port> 로 열고 응답할 때까지 기다린다
#
# 진짜 키를 쓰지 않는다: Firebase 는 가짜 값, PayPal·지도·분석 키는 비어 있다.
# /api 는 static-serve.mjs 가 전부 503 으로 막는다. 운영으로 넘어가는 요청은 없다
# (vite dev·vite preview 는 /api 를 운영으로 넘기므로 여기 쓰지 않는다).
set -eu
cd "$(dirname "$0")/../.."
build_site() { # <dist>
  # 켜고 끄는 값은 운영에서 켜진 화면과 같게 둔다 (docs/FEATURE-FLAGS-CHECKLIST.md, 홈 V3·콘서트 밴은 2026-12-25 운영 화면에서 확인). 비밀이 아니다.
  VITE_FIREBASE_API_KEY=offline-dummy-key \
  VITE_FIREBASE_AUTH_DOMAIN=offline.local \
  VITE_FIREBASE_PROJECT_ID=offline-dummy \
  VITE_FIREBASE_APP_ID=1:1:web:1 \
  VITE_FIREBASE_STORAGE_BUCKET=offline.local \
  VITE_FIREBASE_MESSAGING_SENDER_ID=1 \
  VITE_FEATURE_HOME_V3=true \
  VITE_FEATURE_REFINED_UI=true \
  VITE_FEATURE_DISCOUNT_V2=true \
  VITE_FEATURE_GUEST_ANON_AUTH=true \
  VITE_FEATURE_TRANSFER_CHECKOUT=true \
  VITE_FEATURE_MULTIDAY_CHECKOUT=true \
  VITE_FEATURE_TOUR_HOURLY=true \
  VITE_FEATURE_CHARTER_WAYPOINTS=true \
  VITE_FEATURE_ACTIVITY_GUIDE=true \
  VITE_FEATURE_CONCERT_VAN=true \
    npx vite build --outDir "$1" --emptyOutDir
}
case "${1:-}" in
  build)
    # tsc: 전에는 Vercel 미리보기 빌드만 타입 오류를 잡았다. 미리보기 없이 합치는 PR 은 여기서 잡는다.
    npx tsc -b
    build_site "$2"
    ;;
  static)
    # 화면 검사(build)와 따로 만든다: 구운 쪽은 코드가 고장 나도 글이 남아서, 거기서 보면 고장 난 화면을 놓친다.
    # 굽는 동안 여는 크롬은 이 컴퓨터 밖으로 못 나간다 (앱이 운영 주소로 보내는 요청을 끊는다).
    chrome=$(node --input-type=module -e "import p from 'puppeteer'; console.log(await p.executablePath())")
    printf '#!/usr/bin/env bash\nexec "%s" --proxy-server=direct:// --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1" "$@"\n' "$chrome" > "${2%/}.chrome.sh"
    chmod +x "${2%/}.chrome.sh"
    PRERENDER=1 PUPPETEER_EXECUTABLE_PATH="${2%/}.chrome.sh" build_site "$2"
    ;;
  serve)
    log="${2%/}.serve.log"
    nohup node scripts/ci/static-serve.mjs "$2" "$3" >"$log" 2>&1 &
    for _ in $(seq 1 40); do
      if curl -fs -o /dev/null "http://127.0.0.1:$3/"; then echo "serving $2 on http://127.0.0.1:$3"; exit 0; fi
      sleep 0.5
    done
    echo "::error::the local site did not start:"; cat "$log"; exit 1
    ;;
  *) echo "usage: smoke-site.sh build <dist> | static <dist> | serve <dist> <port>"; exit 2 ;;
esac
