---
description: push 전 무거운 검사(visual·PDF·PayPal SDK) — GitHub 이 PR 마다 돌리지 않으므로 클라우드·AI 세션이 push 전에 직접 돈다. 화면·PDF·결제 SDK 코드를 바꾸고 push 하기 전에.
paths:
  - "src/**"
  - "public/**"
  - "index.html"
  - "api/pdf/**"
  - "tests/visual/**"
  - "playwright.visual.config.ts"
---

# push 전 무거운 검사 (운영자 승인 2026-12-21)

GitHub Actions 사용 시간을 줄이려고 visual·pdf-golden 은 **미리보기 배포마다 돌지 않는다.**
GitHub 은 월요일에 main 기준으로 한 번(`pr-visual-regression.yml`·`pr-pdf-golden.yml` schedule) 돌아 빠진 것을 잡는다.
그 사이 PR 단계 확인은 **push 하는 세션의 몫**이다. 필수 검사(unit·bundle-size·mistake-lint·smoke)는 GitHub 에 그대로 있다.

## 무엇을 바꿨으면 무엇을 돌리나

| 바꾼 것 | push 전에 할 일 |
|---|---|
| 화면 (`src/` 의 페이지·컴포넌트·CSS, `public/`, `index.html`) | `bash scripts/visual-local.sh` (클라우드: 앞에 `PW_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium`) |
| PDF (`pdfGenerator.ts`, `api/pdf/**`, PDF 폰트·레이아웃) | `npx vitest run tests/unit/pdf-` 묶음 + PR 미리보기가 뜬 뒤(마지막 커밋 메시지에 `[preview]` 를 넣어야 뜬다) `pr-pdf-golden.yml` 을 그 주소로 수동 실행(`workflow_dispatch`, base_url) |
| PayPal SDK 주소 (`PayPalBookingButton.tsx`, `CartCheckout.tsx`, `scripts/sdk-urls-manifest.json`) | 할 일 없음 — `pr-sdk-preflight.yml` 이 그 파일이 바뀐 PR 에서 자동으로 돈다 (클라우드엔 PayPal client id 가 없어 SKIP 만 나온다) |
| 문서·시험·스크립트만 | 없음 |

pre-push 훅의 5개 검사(build·unit·size-limit·mistake-lint·hooks)는 언제나 그대로 돈다. 건너뛰기 표시(`SKIP_PREPUSH`, `--no-verify`)는 운영자가 그 push 에 대해 직접 말한 경우에만.

## visual 결과 읽는 법

- `scripts/visual-local.sh` 는 가짜 Firebase 값으로 빌드하고 127.0.0.1 에서만 서빙한다. `/api` 는 503 이라 운영으로 새는 요청이 없다. **화면 검사에 `vite`/`npm run dev` 를 쓰지 않는다** — dev 서버는 `/api` 를 운영으로 넘긴다.
- baseline PNG 는 GitHub Ubuntu 이미지에서 만들었다. 클라우드 컨테이너·PC 에선 글꼴만 달라 `landing … header-fold` 가 수 % 다르게 나온다(2026-12-21 실측 8%, 배치는 같음).
  - 그때는 `test-results/…/header-fold-diff.png` 와 `-actual.png` 를 열어 **배치(위치·크기·줄바꿈·넘침)** 가 같은지 본다. 글자 모양만 다르면 통과로 적고, 배치가 다르면 실패로 보고 고친다.
  - plan-detail 두 건은 글꼴을 막고 찍으므로 어디서든 통과해야 한다.
- baseline 을 새로 만들거나 바꾸지 않는다(`test:visual:update` 금지) — 운영자 절차는 `tests/visual/README.md`.

## 보고

PR 설명의 Test plan 에 실제로 돌린 것과 결과를 적는다: 예) `visual-local: plan-detail 2/2, landing 글꼴 차이만(배치 같음)`.
돌리지 못했으면 "미검증"이라고 쓴다. 돌리지 않고 통과라고 쓰지 않는다.

## 빠진 것을 잡는 장치

- 월요일 GitHub 실행은 `scripts/ci/find-main-preview.sh` 가 고른 "이미 main 에 들어간 커밋의 가장 최근 Preview 배포" 하나를 본다 — 보통 마지막으로 합쳐진 PR 이다.
  - **main 전체를 보는 게 아니다.** 그 PR 가지가 main 을 받아오지 않았으면, 같은 주에 먼저 합쳐진 다른 PR 의 화면·PDF 변경은 이 실행에 안 들어 있다. 그래서 push 전 검사가 빠지면 안 된다.
  - 실패하면 그 PR 부터 의심하고, 그 주에 합쳐진 화면·PDF PR 은 각 PR 미리보기 주소로 수동 실행해 좁힌다.
- 바로 확인이 필요하면 Actions 탭에서 `PR Visual Regression` 을 base_url 과 함께 수동 실행한다.
