# 운영자 텔레그램 알림 시스템 (PR-G)

운영자가 직접 액션해야 하는데 까먹기 쉬운 항목들을 텔레그램으로 자동 알림.

## 채널 정책

운영자 보유 3개 봇 중 **A번 (메인 / COCOTRIPKR)** 만 사용. B/C 채널은 변경 X.

| 채널 | 환경변수 | 역할 |
|------|----------|------|
| **A. COCOTRIPKR (admin 본인)** | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | **운영자 액션 필요 알림 (PR-G 전부 여기)** |
| B. Driver_Chat (기사용) | `TELEGRAM_DRIVER_BOT_TOKEN` | 변경 X |
| C. InquiryCHAT_BOT | `TELEGRAM_INQUIRY_BOT_TOKEN` | 변경 X |

채널 라우터 (`api/_shared/notify.js`) 와는 별도로 운영자 본인 메인 채널은 무조건
`api/_shared/operator-alerts.js` 의 `notifyOperator()` 가 직접 `TELEGRAM_BOT_TOKEN` 으로
전송. 채널 분리 운영 중에도 메인 봇으로 들어와야 한다는 사용자 정책 반영.

## 알림 항목 종합

| # | 카테고리 | 트리거 | 빈도 | 메시지 prefix |
|---|----------|--------|------|---------------|
| 1 | 배차 미입력 D-3 | `bookings` status=CONFIRMED, tourDate ∈ [today, today+3], driver/driverChatId/acceptedAt 모두 비어있음 | 매일 KST 09:00 + 18:00 | `[운영자 알림 · 배차 미입력]` |
| 2 | 아침 요약 한 통 | 오늘 출발 · 어제 숫자 · 챙길 일 건수(아래 to-do) · 승인 대기 · SNS 초안 건수 | 매일 KST 08:30 | `☀️ 코코트립 아침 요약` |
| 3 | 환불 처리 | `cancelBooking.js` 환불 처리 직후 | 즉시 | `[운영자 알림 · 환불]` |
| 4 | 쿠폰 race 경고 | `capturePaypalOrder.js` 가 couponWarning 마킹 직후 | 즉시 | `[운영자 알림 · 쿠폰 경고]` |
| 5 | 뜻밖의 결제·환불 오류 (2026-12-25) | 결제 만들기·받기(단건, 장바구니)와 `cancelBooking.js` 의 예상 못 한 오류 — `_shared/payment-error-alert.js` 가 Sentry 와 함께 보낸다 | 즉시 (같은 주문은 5분에 1번, 청구 전 오류는 처리기마다 5분에 1번) | `🚨 결제를 받다가 오류가 났어요` 등 |
| 6 | 결제·환불 급한 알림 | 결제 결과를 모름, 예약 저장 실패, 금액 다름, 환불 실패, 확인 메일 결과 모름 등 | 즉시 | 무슨 일인지 한 문장 (`_shared/payment-alert-text.js`) |
| 7 | 답을 기다리는 문의 (2026-12-25) | 견적·회사 메일·왓츠앱·담당자에게 넘긴 사이트 채팅에 사람이 10분 동안 답하지 않음 (`_crons/inquiry-wait-reminder.js`) | 10분에 한 번, 60분에 한 번 더. 밤 10시~아침 8시 것은 8시에 한 통. 사고나 기사 문제(급한 문의)는 밤에도 10분, 60분에 울린다(2026-12-29) | 폰 알림 `왓츠앱 문의가 10분 넘게 답을 기다려요`. 폰에 못 보내면 이 채널 |
| 8 | 회사 메일 (2026-12-28) | 받을 때 `_shared/mail-sort.js` 가 규칙으로 한 번 나눈다(AI 없음). 손님 메일·로그인과 보안·결제 실패·판매 사이트 예약·고지서·되돌아온 메일, 그리고 모르겠는 것은 바로 울린다 | 즉시 | 폰 알림 `인스타그램 · 새 로그인, 본인이 맞나요?` |
| 9 | 급하지 않은 메일 모음 (2026-12-28) | 청구서·변경 안내·색인 문제·제휴 제안. 광고와 소식은 통수만. 볼 것이 없는 날은 없다 (`owner-notification-sweep.js`) | 매일 오전 9시 한 통 | 폰 알림 `급하지 않은 메일 4통` |

2026-12-22: 모닝 리포트(07:00)·콘텐츠 초안(08:00)·일일 to-do(10:00)를 따로 보내지 않고 2번 한 통에 모았다.
환불은 사이트가 먼저 끝낸다 (2026-12-25): 취소를 누르면 예약에 요청(`refundRequest`)을 함께 남기고 `refundOpen: true` 로 연다. 답이 끊기거나 함수가 죽으면 `refund-settle-sweep`(5분마다)이 PayPal 에 환불이 있는지 묻고,
없으면 **같은 멱등키·같은 본문**으로 다시 보내고, 예약·자리·배차 취소·손님 메일을 마저 끝낸다. 20분 안에 못 끝낸 것(처리 중인 환불은 7일)만 알린다. 알린 뒤에는 보내지 않고 보기만 한다.
스윕이 멈추면 아침 요약에 "아직 끝나지 않은 환불 N건"이 나온다.
결제도 사이트가 먼저 끝낸다 (2026-12-25): PayPal 에 청구를 보내기 직전 시도 기록(`used_paypal_orders`)을 `settleOpen: true` 로 연다. 답이 끊기거나 함수가 죽으면 `payment-settle-sweep`(5분마다)이 PayPal 에 **조회만** 해서,
냈으면 저장해 둔 입력으로 예약·자리·확인 메일을 마저 끝내고, 안 냈으면 손님 승인이 끝나는 3시간 15분 뒤에 주문을 닫는다. 청구와 환불은 보내지 않는다. 20분 안에 결과를 못 알아내거나 예약을 못 끝낸 것만 알리고, 그 뒤엔 한 시간마다 다시 해 본다.
스윕이 멈추면 아침 요약에 "아직 확인 중인 결제 N건"이 나온다.

응답 뒤에 끊기지 않게: `notify`·`notifyOperator`·`throttledTelegramAlert` 로 보내는 알림은 `_shared/owner-alerts.js` 의 `withOwnerAlert()` 에서 Vercel `waitUntil` 에 맡긴다(`_telegram.js`·`telegram-bot.js`·`inquiry-submit.js` 는 텔레그램을 직접 부르므로 아니다). 결제·환불 응답 바로 앞에서는 `settleAlert()` 로 감싼다(맡겼으면 안 기다리고, 못 맡기면 3초까지).
건별 목록과 초안 글 전체는 `/admin/decisions` 에서 본다. **예약·결제·취소/환불·오류·손님 문의 즉시 알림은 이 요약으로 옮기지 않는다**
(`tests/unit/telegram-one-morning-digest.test.ts` 가 잠근다).

### 일일 to-do 카테고리 (2번의 "챙길 일")

| 항목 | 검출 조건 | 운영자 액션 |
|------|-----------|--------------|
| a) 수동 환불 (couponWarning) | bookings.couponWarning 존재, status≠REFUNDED | PayPal 대시보드 수동 환불 |
| b) 미답변 CS 티켓 24h+ | cs_tickets.status='open', createdAt 24h 경과 | /admin → CS 탭 답변 |
| c) 미응답 plan 신고 24h+ | plan_complaints.status='open', createdAt 24h 경과 | Firestore plan_complaints 검토 |
| d) 가입 쿠폰 0건 회원 | users.createdAt 1h~7d, onboardingCouponsIssued≠true, coupons subcoll 0건 | `/admin/claims` 또는 admin-coupon-fix endpoint 호출 |
| e) booking-processor 처리 누락 24h+ | bookings.status=CONFIRMED, createdAt 24h+, bookingRef 비어있음 | `/api/admin-replay-booking-notifications` 재실행 |
| f) 환불 요청 미처리 24h+ | bookings.refundRequestedAt 존재, refundedAt 없음 | `/admin/all-bookings`(모든 예약)에서 취소·환불 |

0건인 항목은 요약에 쓰지 않는다. 조회에 실패한 항목은 "못 불러온 것" 줄에 이름이 남는다.

## 결제·환불 급한 알림 글 (2026-12-25)

글은 모두 `api/_shared/payment-alert-text.js` 한 곳에 있다. 부르는 곳은 이름과 값만 넘긴다: `paymentAlertText('refundUnknown', { ref, trip, facts, tech })`.

1. 첫 줄 = 무슨 일인지 한 문장
2. 예약번호·상품·날짜·금액 (아는 것만)
3. 손님 결제(환불) · 손님 화면 — 코드가 아는 것만, 모르면 "아직 몰라요"
4. 지금 하실 일 한두 가지. "하실 일 없어요" 는 코드가 끝난 것을 확인한 알림만
5. 맨 끝 "우리용" 줄 = 오류 코드·결제 번호

새 알림을 넣을 때: 운영자가 읽는 줄에 영어·코드 이름을 쓰지 않는다(PayPal·AI 만 예외), 손님 정보나 변수를 글에 넣지 않는다, 관리자 화면은 `ADMIN_SCREENS` 의 진짜 화면만 적는다.
이 글 줄은 디스코드 사본에도 그대로 나간다. `tests/unit/payment-alert-text-20261225.test.ts` 가 이 약속을 모두 본다.

## Vercel cron 스케줄

```
배차 미입력 (오전):    0 0 * * *   → UTC 00:00 = KST 09:00
배차 미입력 (저녁):    0 9 * * *   → UTC 09:00 = KST 18:00
아침 요약 한 통:       30 23 * * *  → UTC 23:30 = KST 08:30
```

vercel.json `crons` 배열에 등록됨. 다음 배포부터 자동 활성.

## 환경변수 요구사항

| 변수 | 필수 | 미설정 시 동작 |
|------|------|---------------|
| `TELEGRAM_BOT_TOKEN` | 필수 | 알림 silent skip (console.error) |
| `TELEGRAM_CHAT_ID` | 필수 | 알림 silent skip (console.error) |
| `FIREBASE_PROJECT_ID` / `_CLIENT_EMAIL` / `_PRIVATE_KEY` | 필수 | cron 503 응답 |
| `CRON_SECRET` | 자동 크론 필수 | 미설정 시 예약 실행은 401로 차단됨. 수동 실행은 운영자 Firebase 토큰만 허용 |

## 운영자 manual trigger

테스트용 dryRun 호출 (`CRON_SECRET`은 URL이 아닌 Bearer 헤더로 전달):
```
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://cocotripkr.com/api/cron-runner?job=dispatch-reminder&dryRun=1"
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://cocotripkr.com/api/cron-runner?job=operator-todo-reminder&dryRun=1"
```
응답에 매칭된 항목 + 메시지 미리보기 포함, Telegram 발송 안 함.

실제 발송:
```
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://cocotripkr.com/api/cron-runner?job=dispatch-reminder"
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://cocotripkr.com/api/cron-runner?job=operator-todo-reminder"
```

`x-vercel-cron`, `x-vercel-cron-signature`, URL의 `token`, `x-cron-token`은 인증으로 인정하지 않는다.
어드민 화면의 수동 실행은 로그인한 운영자 Firebase 토큰을 사용할 수 있다.

## 환불 요청 경로 검증 (PR-G 작업 결과)

검토 결과:
- **사용자 self-cancel** → `POST /api/cancelBooking` → 즉시 PayPal/Braintree 환불
  처리 + bookings.status='CANCELED'. 이 경로에 `notifyOperator('refund', ...)` 추가됨
  (PR-G).
- **CS / InquiryForm** 으로 들어오는 환불 문의는 별도 `refunds` 컬렉션 없음 — 운영자가
  cs_tickets / inquiry 채팅에서 manual cancelBooking 호출. cs_tickets 24h+ 미답변은
  일일 to-do 알림에 포함됨.
- **쿠폰 race fix** (PR #285) 로 자동 환불 못한 케이스 → `bookings.couponWarning`
  플래그. capturePaypalOrder.js 에 즉시 알림 추가됨 (PR-G).

`refunds` 컬렉션은 코드베이스에 존재하지 않음. 향후 환불 요청 큐를 별도 컬렉션으로
분리 시 `operator-todo-reminder.js` 의 `fetchUnprocessedRefunds()` 함수 시그니처
재사용 가능. 현재는 `bookings.refundRequestedAt` 필드 기반 (manual-payment-request
등에서 향후 추가 가능).

## 컬렉션 이름 검증

코드베이스 grep 결과:
- `cs_tickets` (lowercase) — 정확. status enum: `'open' | 'closed' | 'in_progress'`
- `plan_complaints` — 정확. status enum: `'open' | 'reviewed' | 'resolved'`
- `bookings` — 정확. status enum: `'CONFIRMED' | 'CANCELED' | 'REFUNDED' | 'PENDING'` (대문자)
- `users` 와 서브컬렉션 `coupons` — 정확
- `refunds` — **존재하지 않음**. 환불은 bookings 안에 통합됨.

## silent fail 방지

모든 알림 발송 호출은:
1. `notifyOperator()` 자체가 `console.error` 로 실패 로깅
2. 호출자가 `.catch()` 로 추가 로깅
3. 함수 결과는 `{ ok, category, error? }` 객체 반환 (호출자가 추적 가능)
4. 응답 뒤에도 끝까지 보내기: `_shared/after-response.js`. Vercel 요청 정보를 못 찾으면 실행 기록에 `[after-response] no Vercel request context` 가 한 번 남는다. 이 줄이 보이면 `waitUntil` 이 안 붙은 것이니 먼저 고친다

throw 발생시키지 않음 — booking-processor 같은 핵심 흐름이 알림 실패로 중단되면 안 됨.

## 결제·환불 알림 글의 알려진 한계 (2026-12-25)

- 장바구니에서 여러 건이 멈추면 금액은 멈춘 예약을 모두 더한 값이다. 그 가운데 이미 환불한 것이 있을 수 있으니 PayPal 거래 내역을 먼저 본다.
- 할인 코드가 다 쓰여 환불해야 하는 주문을 손님이 나중에 다시 확인하면, 두 번째 알림은 "할인 코드 횟수를 맞추지 못했다"로 올 수 있다. 앞 알림(환불)이 맞다.
- 뜻밖의 오류 알림에는 상품·날짜·금액이 들어간다(운영자가 어느 예약인지 알 수 있게). Sentry 에는 안 보낸다.

## 추후 작업 후보 (PR-G 범위 외)

- [ ] InquiryForm 환불 키워드 자동 분류 → 즉시 운영자 알림
- [ ] 알림 메시지에 inline keyboard 추가 (예약 화면 직접 링크 등)
- [ ] `refunds` 별도 컬렉션 도입 시 fetchUnprocessedRefunds 활성화
- [ ] manual-payment-request 의 환불 요청 케이스 모니터링

## 운영 앱(CocoTrip Control) 알림 글 (2026-12-25)

폰 알림에 무엇에 대한 것인지 보인다. 글은 `api/_shared/owner-alert-view.js` 한 곳에서 만들고, `owner-notification-sweep` 이 5분마다 보낸다.

| 종류 | 제목 예 | 글 예 |
|---|---|---|
| 예약 | 새 예약 · 공항 픽업/이동 | 12월 30일(수) · 인천국제공항 → 서울 을지로 · 4명 / $89.00 |
| 견적 문의 | 견적 문의 · 대형버스 | 2027년 1월 5일(화) · 강릉까지 · 25명 / 물은 것: 요금·견적, 짐 |
| 왓츠앱 | 왓츠앱 문의 · 공항 픽업 | 함께 물은 것: 카시트 |
| 결제·환불 문제 | 환불이 됐는지 아직 몰라요 | 상품 · 날짜 · 금액 / 하실 일: … |
| 배차 | 기사님 미정 · 공항 픽업/이동 | 12월 30일(수) · … / 다시 배차해 주세요 |

- 알림은 잠금 화면에 뜨고 구글(FCM)을 거친다. **손님 이름·전화·메일·주소·예약번호·손님이 쓴 글은 싣지 않는다.** 손님 글에서는 우리 이름표(공항 픽업, 카시트 …)만 고른다.
- 왓츠앱은 이름표만 싣는다. 처리방침 제1조가 "그 알림에는 글, 전화번호, 사용자 번호를 넣지 않습니다"라고 약속하기 때문이다. 글을 싣고 싶으면 처리방침부터 고친다.
- 손님이 자유롭게 쓴 글(메일, 채팅, 왓츠앱)의 날짜는 싣지 않는다. 생년월일일 수 있어서다. 날짜는 예약 기록과 견적 신청서의 날짜 칸에서만 온다.
- 예약번호·문의 번호는 기록(`owner_alerts.note`, 알림 장부 `view.ref`)에 잠근 값으로만 남고(`api/_shared/owner-alert-ref.js`), 관리자가 "방금 온 알림"을 열 때만 풀린다.
- 앱 알림을 꺼 두어도 이미 남은 기록은 한 시간마다 `owner-alert-retention-sweep` 이 보관 기간(`OWNER_NOTIFICATION_RETENTION_DAYS`, 없으면 30일) 뒤에 지운다. 시간이 모자라 남으면 `RETENTION_INCOMPLETE` 로 남기고 다음 번에 이어서 지운다.
- 자세한 것을 2.5초 안에 못 읽으면 예전 고정 문구로 제때 보낸다. 모르는 칸은 빼고 지어내지 않는다.
- 설치된 앱 1.1.0 은 어느 알림을 눌러도 운영센터 첫 화면을 연다. 그래서 그 화면 맨 위의 "방금 온 알림"(`src/components/OwnerRecentAlerts.tsx`)에서 누르면 그 건이 열린다.
- 잘 가는지 보는 법: Vercel 로그에서 `owner-notification-sweep` 이 5분마다 200, `owner-alert-retention-sweep` 이 매시 11분, `owner-telegram-fallback` 이 5분마다 200 인지 본다. 본문은 개수와 코드뿐이다.
- 되돌리기: 이 고침 앞의 배포로 돌리면 예전 고정 문구로 간다. 옛 코드는 `note`·`view` 칸을 읽지 않으므로 알림은 멈추지 않는다. 이미 남은 기록은 그때도 5분 점검이 보관 기간 뒤에 지운다.
- 시험: `tests/unit/owner-alert-view-20261225.test.ts`, `tests/unit/owner-recent-alerts-20261225.component.test.tsx`

## 앱과 겹치는 텔레그램 알림은 보내지 않는다 (2026-12-26, 운영자 "겹치는 것만 끄기")

앱이 같은 일을 알리면 텔레그램 글은 보내지 않고 잠가서 `owner_held_telegrams` 에 맡겨 둔다. 앱이 못 알리면 그 글이 그대로 텔레그램으로 간다. 코드는 `api/_shared/owner-app-first.js` 한 곳이다.

| 알림 | 앱 | 텔레그램 |
|---|---|---|
| 새 예약 결제 영수증, MOOD 새 예약, 입금 확인 필요 | 온다 | 앱이 못 알릴 때만. MOOD 외상·메모·경유지, 입금 신고의 ⚠️ 경고가 있으면 함께 |
| 견적 문의(버스·맞춤 투어·AI 일정 차량) | 온다 | 앱이 못 알릴 때만. 한국어 번역에 실패했으면 함께 |
| 손님 취소·환불, MOOD 취소 | 온다 | 앱이 못 알릴 때만 |
| 결제·환불 문제(`payment-alert-text.js`) | 온다. "방금 온 알림"에서 전체 글을 펼치고 복사한다 | 앱이 못 알릴 때만. "이 알림이 하나뿐인 기록"인 것과, 앱 한 줄에 빠지는 말(안 간 메일·배차 취소, 다른 예약 번호)이 있는 것은 함께 |
| 사이트 채팅 | 온다 | **그대로 온다.** 한국어 번역과 답장 번역이 텔레그램에만 있다. 앱에 번역이 들어간 뒤에 끈다 |
| 왓츠앱, 예약 변경, 기사 미배정 | 온다 | 그대로 온다(바뀐 내용·예약 목록이 앱에 다 안 나온다) |
| 배차 봇 글(신규 배차 요청·배차 취소·수락·거절), 서버 오류, AI 비용, PayPal 에서 직접 한 환불, 아침 요약 | 안 온다 | 그대로 온다 |

- **맡기는 조건(모두 맞을 때만):** 앱 알림이 켜져 있다 · Control 앱이 직접 받고 있다(크롬 알림은 폰에 떴는지 답이 없어 안 맡긴다) · 앱 점검이 12분 안에 돌았다 · 마지막 앱 알림이 실패하지 않았다 · 그 원천을 읽는 데 실패하고 있지 않다 · 앱이 이번에 새로 울린다 · 2초 안에 확인됐다. 하나라도 아니면 예전처럼 텔레그램이 바로 간다.
- **앱이 못 알렸을 때:** `owner-telegram-fallback` 이 5분마다(앱 점검 3분 뒤) 본다. **폰이 띄웠다고 답해야만**(`owner-app-answer` → 알림 장부 `shownAtMs`) 맡아 둔 글을 지운다. 구글이 받은 것만으로는 안 지운다: 폰이 꺼져 있어도 구글은 받는다. 못 보냈거나, 갔는지 모르거나, 고정 문구만 갔으면 바로, 12분이 지나도 폰의 답이 없으면 그때 "폰에 앱 알림이 뜬 것을 확인하지 못해 텔레그램으로 보내요"를 붙여 보낸다. 폰을 늦게 켜면 앱 알림도 와서 두 번 볼 수 있다. 앱 점검과 따로 도는 일이라 그쪽이 멈춰도 나간다.
- 부른 쪽에는 `{ ok: true, delivery: 'sent', held: true }` 로 돌아온다. 디스코드 사본과 `error_log` 기록은 그대로다.
- 맡아 둔 글에는 손님 정보가 있을 수 있어 서버 열쇠로 잠근다. 보통 15분 안에 지운다. 텔레그램이 거절하면 5분마다, 갔는지 모르면 점점 띄엄띄엄(길어도 한 시간마다) 다시 보내고, 긴 글은 끊긴 조각부터 이어 보낸다. 열쇠가 바뀌어 못 읽으면 못 읽었다고 한 번 알리고 글은 둔다. 22시간이 되면 보내지 않고 지우며 `ALERT_DROPPED` 를 서버 오류로 남긴다. 그 일이 멈춰도 한 시간마다 도는 `owner-alert-retention-sweep` 이 지워서 하루(24시간)를 넘기지 않는다.
- 앱 점검은 5분마다라 앱 알림은 텔레그램보다 최대 5분쯤 늦다.
- **되돌리기:** 이 고침 앞의 배포로 돌리면 모든 텔레그램이 바로 간다. 되돌리는 순간 맡아 둔 글은 옛 코드가 보내지 않으므로, 앱 알림이 왔는지 그 몇 분만 확인한다.
- 시험: `tests/unit/owner-app-first-20261226.test.ts`
