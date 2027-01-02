# CocoTrip — Known Risks & Compromises

> 의도적으로 남겨둔 위험·타협 사항. 신규 세션이 이를 모르고 변경하면 prod 사고 가능.
> Generated 2026-05-04. 변경 시 갱신.

---

## 1. Two Booking Surfaces 공존 (Firestore)

### 현황
두 개의 booking 컬렉션 패턴이 동시에 존재:

| Surface | 경로 | 용도 | Auth |
|---------|------|------|------|
| **Top-level (current)** | `bookings/{bookingID}` | Braintree 결제 + Admin SDK 처리 | server-side write only |
| **Nested (legacy)** | `tours/{tourId}/bookings/{bookingId}` | 사용자 직접 생성 (구 시스템) | rules로 user 자기 booking write 허용 |

### 영향
- `cancelBooking.js`, `modifyBooking.js` 등은 top-level만 처리
- legacy nested booking은 어드민 수동 처리 필요
- `firestore.rules` 가 둘 다 허용하므로 신규 booking 잘못된 surface로 쓰면 문제

### 변경 시 주의
- 둘 다 사용 중인지 prod 데이터 확인 필요
- nested booking 이전 시 firestore.rules + 모든 query 일괄 마이그레이션 필요
- 단순 path 변경 X — 기존 데이터 마이그레이션 + dual-read fallback 기간 필요

### 향후 작업
- (P1) 신규 nested booking 생성 차단 (rules 강화)
- (P2) 기존 nested booking → top-level 마이그레이션 스크립트
- (P3) rules에서 nested write 제거

---

## 2. Firestore INTERNAL ASSERTION 글로벌 swallow

### 위치
`src/main.tsx` L15-28

### 현상
Firebase v12.11.0 의 `onSnapshot` 버그로 random `INTERNAL ASSERTION FAILED` 에러 발생. 사용자에게 영향 없지만 console 노이즈 + Sentry 알림 폭주 우려.

### 우회 코드
```ts
// main.tsx 상단
window.addEventListener('unhandledrejection', (event) => {
  if (event.reason?.message?.includes('INTERNAL ASSERTION FAILED')) {
    event.preventDefault(); // swallow
    console.warn('[firebase] INTERNAL ASSERTION swallowed:', event.reason.message);
  }
});
```

### 위험
- 이 에러가 **진짜 버그**인 케이스를 놓칠 수 있음 (silent failure)
- Firebase 업그레이드 시 패턴 안 맞으면 silent failure 추가 가능

### 모니터링
- Firebase 13.x 출시 시 onSnapshot 수정 여부 확인 → swallow 제거
- 현재는 console.warn으로 빈도 모니터 (Sentry 알림 X)
- 재발 빈도 폭증 시 user-facing 이슈 의심

### 변경 금지 (현재 상태 유지)
- swallow 패턴 자체 제거 시 dev console + Sentry 폭주
- Firebase 다운그레이드는 다른 회귀 위험

---

## 3. AI 플래너 stop 필드 스키마 (CLAUDE.md §C 참조)

### 현황
구 스키마 (`name_ko`, `name_en`, `tip_en`)와 신 스키마 (`name`, `display_name`, `tip`) 혼재.

### 폴백 패턴 (모든 코드에서 준수)
```js
stop.display_name || stop.name_en || stop.name || stop.name_ko
stop.name || stop.name_ko  // 한국어명 (네이버맵 검색)
stop.tip || stop.tip_en
```

### 변경 금지
- Gemini 프롬프트는 신 스키마 (`name`, `display_name`, `tip`)만 사용
- 코드는 폴백 패턴 유지 (Firestore 기존 plan 호환)
- 한쪽만 변경 시 prod plan 빈칸 노출

---

## 4. PayPal Legacy 분기 (Braintree 마이그레이션 후)

### 보존 영역
- `api/_shared/paypal.js` (token helper)
- `api/_ai_core/paymentGate.js` `detectProvider()` PayPal branch
- `api/cancelBooking.js` PayPal refund branch
- `PAYPAL_CLIENT_ID/SECRET` env vars

### 사유
PR #235에서 PayPal endpoints (createPaypalOrder, capturePaypalOrder) 삭제했지만, **기존 PayPal-direct booking의 환불 처리**를 위해 위 4개는 보존.

### 제거 시점
- 모든 PayPal-direct booking이 settled/refunded 상태로 확정된 후
- Firestore `bookings` 컬렉션에서 `provider: 'paypal'` 미해결 booking 0건 확인

---

## 5. Hardcoded admin email (3 곳)

### 위치
- `firestore.rules` `isAdminEmail()` — `'2001leety@gmail.com'`
- `src/pages/AdminClaims.tsx:60` (PR #240으로 env 폴백 변경 가능)
- `src/pages/AdminReviews.tsx:31` (동일)

### 유효한 env 사용 위치
- `src/AdminRoute` — `VITE_ADMIN_EMAIL`
- `api/_shared/auth.js` `verifyAdminToken` — `ADMIN_EMAIL`

### 신규 admin 추가 시
1. `firestore.rules` `isAdminEmail()` 에 새 email 추가 (rules는 env 못 읽음 — 코드 변경 + deploy 필요)
2. `VITE_ADMIN_EMAIL` env 갱신 (Vercel UI)
3. `ADMIN_EMAIL` env 갱신
4. 위 2개 .tsx 하드코드 fallback도 같이 봐야 함 (env 누락 시 single email만 동작)

### 향후 개선
- Firestore `admins/{email}` 컬렉션으로 동적 관리 → rules + 코드 모두 collection lookup 패턴
- 현재는 1인 admin이라 over-engineering 회피

---

## 6. USD_TO_KRW = 1380 hardcoded (3 → 1 with helper)

### Before (5/4 이전)
3 곳 매직 넘버 중복:
- telegram /sales 명령
- AdminAnalytics.tsx
- booking-processor 기본값

### After (PR #240 이후)
- `api/_shared/exchange-rate.js` (백엔드)
- `src/lib/exchange-rate.ts` (프론트엔드)
- `USD_TO_KRW = 1380` 상수 + `usdToKrw/krwToUsd` 헬퍼

### 변경 시 영향
- 환율 변경 시 prod 표시 가격 즉시 변동 (booking-processor 기본 가격, /sales 보고서, AdminAnalytics 매출)
- 실제 결제는 Braintree/Firestore에 저장된 KRW 그대로 — 환율 변경이 retroactive 적용 안 됨

### 향후 개선
- 외부 환율 API 연동 (현재 정적 1380 고정)
- 캐시 + 일일 갱신 패턴

---

## 7. cs_tickets 필터 시 orderBy drop (Telegram /cs_list)

### 위치
`api/telegram-webhook-admin.js` `handleCsList`

### 현상
`/cs_list pending` 같이 status 필터 + orderBy createdAt 조합 시 Firestore composite index 필요. 인덱스 없어서 코드가 의도적으로 orderBy drop.

### 영향
- 필터된 ticket 목록이 날짜순 정렬 X
- `/cs_list all` (필터 없음)은 정상 정렬

### 향후 개선
- composite index 추가: `cs_tickets (status ASC + createdAt DESC)`
- `firestore.indexes.json` 갱신 + deploy
- 그 후 `handleCsList` 의 orderBy drop 제거

---

## 8. AdminCalendar status cycle (PR #240으로 confirm 추가)

### Before
status 클릭 → 즉시 다음 상태로 전환 (cancelled → pending → confirmed → cancelled cycle). 실수 클릭 시 데이터 손실 가능.

### After (PR #240 이후)
destructive 전환 (특히 → cancelled) 에 confirm 추가.

---

## 9. 결제 plan 발급 멱등성 robustness (P311 후속, 2026-06-03 자율 감사)

### 배경
P311(2026-05-30)로 capture 멱등성(`used_paypal_orders`)과 plan 발급 멱등성(`plan_issued_orders`)을 분리 → 출시 blocker 해소. 회귀 테스트 `tests/unit/payment-plan-idempotency-b3.test.ts` 존재. **실 PayPal e2e 0건**(전 트래픽 admin-bypass).

### ✅ 이중청구(double-charge) 없음 — 확인됨
capture 는 `used_paypal_orders` Firestore 트랜잭션 락(status pending→captured + 30s stale, `capturePaypalOrder.js:118-139,238`) + **PayPal 서버측이 완료(COMPLETED) 주문 재-capture 거부** → 이중청구 불가. (외부 딥서치의 "PayPal-Request-Id 없어서 이중청구 CRITICAL" 은 **과장** — PayPal 자체 enforcement + 우리 락으로 막힘.)

### robustness gap (영향 = **돈 이중청구 아님**, plan **중복발급** = Gemini 비용 + 중복 doc)

1. ✅ **RESOLVED (PR #791, 2026-06-03)** — fire-and-forget 마킹 → **await** 로 변경. `planPersister.js` `markPlanIssued()` 헬퍼 추출 + `await` (serverless freeze 전 persist 보장). 회귀 가드 `tests/unit/plan-issued-mark-p790.test.ts`.
2. ⏳ **OPEN (운영자 트레이드오프 결정 대기)** — check-then-set race: `paymentGate.js:225` 읽기 ↔ `planPersister` 쓰기 사이(plan 생성 ~수십초) 동시 같은 orderId 요청 둘 다 통과 가능 → 중복 plan.
   - 미해결 이유: 해결책(plan 생성 전 pre-claim + stale-TTL)은 **실패한 gen 의 즉시-재시도를 차단**하는 트레이드오프(race 안전 ↔ 재시도 즉시성). 페이먼트 retry 의미 변경 = 운영자 결정 사안.
   - 제안 패턴: capturePaypalOrder 의 used_paypal_orders 락(pending→captured + 30s stale + 실패 시 delete) 미러링.
3. ✅ **RESOLVED (PR #791)** — `PayPal-Request-Id` 헤더 추가(`capturePaypalOrder.js`, orderID 기반 키). defense-in-depth. 🔴 운영자 실 PayPal e2e 로 검증 권장.

### 향후 개선 (운영자 우선순위)
- 상용 결제 전 동시성 부하 테스트(같은 orderId 동시 ai-planner-full 주입) — 특히 #2 race 검증.
- #2 는 plan 중복(비용)만 영향 → 출시 blocker 아님. 실 결제량 늘면 트레이드오프 결정 + 우선순위 상향.
- ①③ 머지됨 — 실 PayPal e2e(운영자) 로 capture 헤더 동작 최종 확인.

---

## 10. 러닝 zone_course 블록 block_type 불일치 (2026-06-03 자율 감사 발견)

### 현상 / 진행 (2026-06-03 #794 부분 정정)
`src/data/zone_courses/*_running.json` 16개 중 원래 14개가 `block_type=city_day` 오타이핑이었음.
- ✅ **6개 정정됨**(#794, running_route + running_meta): seoul_jamsil, daegu_sincheon, gangneung_gyeongpo, gyeongju_bomun, busan_gwangalli, busan_haeundae (대도시 평지 urban — eligibility 안전 + 난이도 평가 명확).
- ⏳ **8개 보류**(여전히 city_day): **igidae_10km**(해안·지형 위험 → 운영자 실측 필요) + **소도시 7**(gwangju/incheon/jeonju/pohang/sokcho/suncheon/yeosu — retype 시 city_day < 3 → block_mode ineligible).
- (기존 정상 2: jeju_olle, seoul_hangang_mangwon. 따릉이 3/3 city_day=의도된 정상. 트레킹=정상.)
- 가드: `tests/unit/running-block-type-p794.test.ts` (정정/보류 분류 잠금).

### 영향
- 14개 러닝 블록이 **running 활동으로 미감지** → #786 활동가이드 러닝 how-to 안 뜸 + #784 취미day 핀 안 됨 + buildActivityMeta 러닝 SAFETY 메타(난이도/위험) 누락.
- FEATURE_ACTIVITY_BLOCKS OFF(현 prod)는 city_day 만 사용 → 14개 러닝이 **일반 관광 플랜에 day 로 leak**(안 시킨 "5km 러닝"이 sightseeing day 로 노출 — 특히 블록 적은 소도시에서 빈도↑).

### 🔴 fix = 운영자 결정 (트레이드오프, 단독 수정 보류)
14개 → `running_route` retype 시: ✅ 러닝 정상 감지 + 일반 플랜 leak 제거. ⚠️ **소도시 eligibility 위험** — city_day 풀에서 빠짐 → suncheon(총 2블록), yeosu/pohang/gwangju/incheon/jeonju/sokcho(총 3블록)가 너무 얇아져 block_mode ineligible → legacy 폴백(느림·P321 품질저하).
- 권장 경로: (a) 대도시(seoul 22 / busan 13 / jeju 9 / daegu 5 / gangneung 7 / gyeongju 5)는 retype 안전 → 먼저 적용 가능. (b) 소도시는 **real city_day 블록 추가 시드 후** retype.
- 선행 확인: block_mode min-block eligibility 임계값(shouldUseBlockMode).

---

## 11. mobility 화이트리스트 'normal' trap (2026-06-04 자율 — fix 완료)

### 현상 / root cause
`fetchAvailableBlocks` mobility 안전 가드가 `limited = mobility && mobility !== 'ok' && mobility !== 'none'` →
**'ok'/'none' 외 모든 값을 거동제약(limited)으로 오판**. limited=true 면 `unsuitable_for` 에 `wheelchair_user`/
`severe_mobility_limitation` 가진 활동 블록(트레킹·러닝) 제외. 따릉이 블록은 `unsuitable_for=['mobility_impaired']`
(UNSAFE set 밖)라 통과 → "따릉이만 나오고 트레킹/러닝은 0" 비대칭 발생.

### prod 영향 = **없음** (latent only)
prod 위저드는 `mobility='ok'` 하드코딩([WizardForm/index.tsx:213](../src/components/WizardForm/index.tsx#L213),
handlers 디폴트도 `|| 'ok'`) → 실사용자는 항상 'ok' → 가드 정상(limited=false). **'normal' 은 검증 스크립트만
보내던 값** → 활동블록 검증이 거짓 음성(false negative)이었을 뿐, 실사용 plan 은 정상.

### ✅ fix (2026-06-04)
`isLimitedMobility(mobility)` 추출 + 화이트리스트 `{ok,none,normal,good,full,fine}` 확장 → benign 값 보존,
미지의 값은 보수적으로 limited 유지. 가드: `tests/unit/activity-blocks-pre.test.ts` (normal/good/빈값 → 유지,
wheelchair/severe → 제외). prod 동작 byte-identical(항상 'ok').

### 메타 lesson (효율적 자율 검증)
**검증 스크립트는 prod 와 동일 input 을 보내야 한다.** 임의 값('normal')으로 검증 시 prod 엔 없는 코드 경로를
타 거짓 음성/양성 발생. 신규 검증 dispatch 작성 시 프론트가 실제 보내는 값(grep WizardForm/handlers)을 확인 후 사용.

### mobility 가드 자체는 prod 에서 dead (참고)
위저드가 mobility 를 수집하지 않고 'ok' 고정 → 가드는 prod 에서 한 번도 fire 안 함(휠체어 손님 트레킹 제외 SAFETY
의도가 미작동). 실제 mobility 수집 UI 추가는 운영자 기능 결정(별건).

---

## 12. 장바구니를 켜기(FEATURE_CART) 전에 꼭 고칠 일 (2026-12-21 결제 빈틈 검토)

### 현황
- 장바구니 결제는 운영에서 꺼져 있다: `FEATURE_CART` 가 `'true'` 가 아니면 `api/createCartOrder.js` 와 `api/captureCartOrder.js` 가 404 로 답한다. 그래서 아래 길은 지금 손님에게 열려 있지 않다.

### 위험 — 화면을 바꿔 두 번 결제
1. 손님이 단건 화면에서 결제한다. 예약은 저장됐지만 답이 손님에게 오지 않는다(연결 끊김, 새로고침).
2. 같은 손님이 장바구니에서 같은 상품을 다시 결제한다. 반대 방향도 같다.
3. 막는 것이 없다. 서버(`isCheckoutUnresolved`)는 예약이 저장된 주문을 "끝남"으로 본다. 화면은 열릴 때 자기 쪽 기록(`readPaymentRecovery(flow)`)만 읽는다.

### 고칠 때 지킬 것 (해 보고 뺀 방법 두 가지)
- 서버가 "예약은 됐지만 안 끝난 주문이면 막기": 끝날 수 없는 주문이 그 브라우저의 결제를 계속 막고, 확정을 이미 본 손님도 막고, 답만 사라진 경우는 못 막는다. 서버는 손님이 답을 받았는지 모른다.
- 다른 화면이 새 주문 직전에 그 주문을 자동으로 확인하고 기록을 고쳐 쓰기: 확인 요청이 옛 주문을 실제로 청구할 수 있고, 늦게 온 답이 새 주문의 기록을 덮고, 안내를 못 본 손님이나 다른 회원 때문에 기록이 지워진다.
- 남은 방향: 다른 쪽 화면의 기록이 있으면 "같은 주문 확인" 화면을 보여 주기만 한다. 확인은 손님이 직접 누를 때만 한다. 다른 화면은 기록을 지우거나 고쳐 쓰지 않는다. 답이 끝나지 않는 주문(202 반복, 403, 404) 뒤에도 새 예약을 할 길을 둔다.

### 장바구니에서 같이 볼 것
- (2027-01-02 고침) **한 사람에게 살아 있는 장바구니 주문은 하나** — `api/_shared/cart-checkout.js`, 문서 `cart_checkouts/{회원 또는 브라우저의 해시}` = 지금 주문과 이미 낸 줄의 표. 새 주문을 저장하는 트랜잭션에서 앞 주문을 닫거나(청구 전), 새 주문을 거절하거나(청구 중·결과 모름), 앞 주문의 줄을 "낸 것"으로 적는다. 옛 창이 늦게 승인해도 닫힌 주문은 청구되지 않는다(`ORDER_REPLACED`). **청구 직전에 상품마다 따로 묻는 방식으로 돌아가지 말 것** — 2027-01-02 검수 네 번에서 계속 틈이 나와 뺐다.
- 낸 줄은 예약이 나중에 취소되거나 환불돼도 그 표로는 다시 못 낸다. 다시 사려면 새로 담는다(표는 담을 때마다 새로 붙는다).
- 시간대 자리가 있는 투어는 장바구니로 팔지 않는다(서버 `BOOK_DIRECTLY`, 예약창은 담기 단추를 안 보인다). 그래서 장바구니는 자리를 잡지 않는다.
- 화면은 장바구니를 비우지 않는다. 돈을 받았다는 서버 답에 적힌 줄(`lines`)만 빼고, 표를 적어 두고 가린다(`src/lib/cartPaid.ts`). 아무 말이 없으면 아무것도 빼지 않는다.
- 바로 예약으로 낸 같은 종류가 있으면 장바구니도 한 번 묻는다(§14 와 같은 물음). 반대 방향(장바구니로 낸 뒤 단건)도 묻는다(2027-01-02 운영자 "한 번 물어보기": `createPaypalOrder` 의 `flows: ['single', 'cart']`). 장바구니 쿠키가 없는 브라우저에서는 단건 결제가 읽는 것도, 답도 전과 같다. 장바구니로 낸 뒤 장바구니에 새로 담은 것은 묻지 않는다(손님이 새로 고른 것). 두 창을 미리 열어 둔 채 둘 다 결제하는 것은 주문을 만들 때 묻는 이 물음으로 못 막는다.
- 회원이 폰과 PC 에서 서로 다른 장바구니를 동시에 결제하면 먼저 연 창이 멈춘다(돈은 안 나간다). 결과를 모르는 결제가 있으면 그 회원은 결제 스윕이 끝낼 때까지 다른 기기에서도 장바구니로 못 낸다.
- 로그인 전에 낸 주문의 결과를 모르면 그 줄은 회원 장바구니로 옮기지 않는다. 비회원으로 만든 주문은 로그인한 요청이 청구하지 않는다.
- 적어만 둔 드문 것 둘: (1) PayPal 이 DECLINED 로 답해 사람이 확인하는 주문은, 운영자가 끝낸 뒤에도 그 브라우저의 확인 화면이 풀리지 않는다(서버는 새 주문을 받는다). (2) PayPal 이 붙잡아 둔 돈을 나중에 거절했는데 그사이 다른 주문을 만들었으면, 그 줄은 "이미 낸 것"으로 남아 새로 담아야 살 수 있다.
- 표가 다른 같은 여행(휴대폰과 PC 에서 비회원으로 따로 담기)은 서로 다른 상품으로 본다. 일부러 두 번 사는 손님과 가를 수 없어 막지 않는다.
- 결제를 기다리다 창을 닫으면 늦게 온 확정 답이 장바구니 쪽 기록을 지운다. 단건 화면도 같다(§14).
- 켰다가 다시 끄면, 결과를 모르는 장바구니 주문이 남은 브라우저는 단건 결제도 409 로 막힌다(확인 요청은 404).
- 편명·내릴 곳 칸: `docs/FEATURE-FLAGS-CHECKLIST.md` 의 `FEATURE_CART` 줄.
- (2027-01-02 고침) 항공편 조회가 채운 도착 시각·터미널은 결제를 누를 때와 PayPal 을 누를 때 기한을 다시 본다(`src/lib/cartFlightLookup.ts`). 이 고침 전에 담은 줄은 기한 표시가 없어 옛 값이 그대로 나간다.
- (2027-01-02 고침) 계정이 바뀌면 결제 화면을 통째로 새로 만든다(`CartCheckout` 의 `key`). 앞 사람의 예약 내용이 남지 않고 그 주문은 청구하지 않는다.

---

## 13. 투어 좌석(시간대 정원) — 운영에 있는 위험 (2026-12-21 결제 빈틈 검토, 다음 PR)

### 위치
- `api/_shared/slot-capacity.js`, 부르는 곳: `api/createPaypalOrder.js`, `api/capturePaypalOrder.js`(`api/captureCartOrder.js` 에도 확정 코드가 남아 있지만 2027-01-02 부터 장바구니는 시간대 자리를 팔지 않는다)

### 현상
- 임시 좌석은 10분이면 풀린다. 주문 뒤 10분이 지나 결제하거나 예약 저장이 늦게 끝나면, 돈을 낸 손님이 마지막 자리를 잃을 수 있다(긴급 알림은 간다).
- 확정할 때 자기 임시 좌석이 아니라 가장 오래된 임시 좌석을 쓴다. 다른 손님의 임시 좌석이 먼저 사라질 수 있다.
- 확정 시작 기록을 못 적으면 좌석 확정을 건너뛴다.
- 확정할 때 운영자가 그 사이에 닫은 날짜(`blackout`, `fully_booked`)를 다시 보지 않는다.
- 만들어진 주문이 거절되거나 닫혀도, 할인 코드 한도 초과로 자동 환불돼도 좌석을 바로 풀지 않는다.
- 같은 1000분의 1초에 만든 두 주문은 임시 좌석 번호가 같다.

### 고칠 방향
- 청구 직전에 자리를 먼저 확정하고, 안 낸 것이 확실할 때만 푼다. 자리에 "청구 중" 표시를 붙였다 떼는 방식은 검토 네 번에서 계속 틈이 나와 뺐다.

---

## 14. 브라우저에 남는 결제 기록 — 두 번 결제할 수 있는 길 4개 (단건 화면, 2026-12-21 발견 · 2026-12-22 고침)

### 위치
- 서버: `api/_shared/payment-fulfillment-recovery.js`(`findPaidSameProduct`, `paidSameAck`), `api/createPaypalOrder.js`(안 끝난 결제 막기 다음, 판매 중단 검사 다음)
- 화면: `src/lib/paymentRecovery.ts`(`nextPointer`, `shownOrderID`, `usePaymentRecovery`), `src/components/PayPalBookingButton.tsx`(`handleBookClick`, 확인 화면)

### 고침 (2026-12-22)
- **서버가 한 번 묻는다, 막지 않는다.** 이 브라우저의 확인 쿠키가 증명하는 주문 가운데 같은 상품을 이미 결제한 예약(결제 번호 있음, 환불·취소 완료 아님)이 있으면, 새 화면(`askPaidSame`)에는 PayPal 주문을 만들지 않고 409 `ALREADY_PAID_SAME` 으로 묻는다. 답에는 확인값(`ack`)과, 그 주문의 회원이 로그인해서 물을 때만 이용일·환불 확인 중이 들어간다. 비회원 주문은 증명할 주인이 없어서 누가 물어도 안 나간다(Astra 1번). 주문 번호는 안 나간다. "한 번 더 예약"은 확인값을 붙여 다시 보내고, 그사이 다른 결제가 끝났으면 확인값이 달라져 다시 묻는다. 안 끝난 결제 막기가 언제나 먼저다.
- **기록 쓰는 규칙(`nextPointer`):** 다른 주문의 기록을 바꿀 수 있는 것은 청구 시작뿐이다. "모름"은 같은 주문의 "결제됨"·"담당자 확인 중"을 낮추지 못한다. 확인 거절(403)은 거절 표시만 더하고 청구 시작 시각(`startedAt`)은 그대로 둔다. 상품이 없는 옛 기록에 이 화면의 상품을 적지 않는다(Astra 6번).
- **저장 공간이 꽉 차면** 기록을 그 페이지 메모리에 남긴다. 예약창을 닫았다 열어도 확인 화면이 나온다. 메모리 기록이 저장된 옛 기록보다 새것이면 메모리 기록을 읽는다(Astra 7번).
- **확인할 수 없는 손님(403):** 확인 버튼을 켜 두고 "결제한 계정으로 로그인 뒤 다시 확인", "PayPal 앱·메일 확인, 모르면 WhatsApp 문의"를 보여 준다. 주문 번호는 끝 4자리만 보인다(Astra 3번, 단건·장바구니 둘 다). 이 기록을 손님이 지우는 버튼은 없다.
- **Astra 검토(2026-12-22, 커밋 `685ecd74`) 뒤 뺀 것:** 403 화면의 "결제 내역이 없어요. 새로 예약할게요" 버튼(청구 시작 10분 뒤). 403과 시간만으로는 옛 주문이 더 청구되지 않는다는 증거가 안 되고(4번: 늦게 처리되는 첫 결제와 새 결제가 둘 다 청구), 다른 탭에서 막 결제된 기록을 지울 수 있었다(5번). 운영자가 빼기로 정했다.
- **계정이 바뀐 뒤 도착한 "이미 결제" 답**은 화면에 그리지 않는다. 저장 전과 그리기 전에 회원과 예약 입력값을 대조한다(Astra 2번). 요청을 보내기 직전에도 대조하고, 요청 중 계정이 한 번이라도 바뀌면(A→B→A 포함) 그 답은 버린다(재검토 2번).
- **Astra 재검토(커밋 `fa3b8a4b`) 뒤 고친 것(2026-12-22):**
  - 확인 화면의 주문 번호는 언제나 끝 4자리만 보인다. 통신이 끊긴 재확인 같은 "모름" 답은 거절 표시(403)를 지우지 못한다. 서버가 답한 확인 중(본인 증명됨)이나 새 청구만 지운다(재검토 1번).
  - **주문별 기록:** 공용 자리(`cocotrip:payment-recovery:single`) 옆에 주문마다 자기 자리(`…:single:주문번호`)를 둔다. 한 탭은 자기 주문의 기록만 지운다. 어느 주문을 보여 줄지는 마지막에 쓴 순서가 아니라 청구를 시작한 순서(가장 새 청구)로 정하고, 다른 탭의 변경 알림에도 같은 규칙을 쓴다(재검토 3·4번). 새 청구가 옛 주문의 자기 자리를 지우지 않으므로, 새 주문이 끝나면 아직 안 풀린 옛 주문의 확인 화면이 다시 나온다.
  - 비회원 주문(주인 없음)의 결제자·예약자 이름과 이메일은 청구한 첫 응답에만 나간다. 뒤에 오는 복구·확인 응답에는 안 나간다(단건·장바구니, 공연 밴과 같은 규칙, 재검토 5번).
  - 상품이 없는 옛 기록은 서버 답이 알려 주는 상품으로 판단한다(같은 주문 확인 답에 `productType`을 실어 준다). 서버도 모르면 다른 화면에서 지우지 않는다(AI 플랜 발급 대기일 수 있음, 재검토 6번).
- **Astra 3차 검토(커밋 `12b8fb83`) 뒤 고친 것(2026-12-22):**
  - **나중에 결제된 주문이 있으면 옛 주문은 조회만 한다.** 같은 예약(단건은 같은 상품, 장바구니는 장바구니)의 다른 주문이 이 주문을 만든 뒤 결제 확인되었으면(확인 쿠키 안의 주문, 시각이 없으면 나중으로 본다, 읽기 실패도 나중으로 본다), 같은 주문 확인은 PayPal 조회만 하고 청구를 보내지 않는다. PayPal에서 이미 결제된 주문이면 평소대로 기록한다. 승인만 된 주문은 "확인 중"으로 남고 운영자 알림에 나중 주문 번호가 함께 간다(3차 1번).
  - **결과 화면:** 이 페이지에서 만든 주문만 전체 번호·금액·이용일을 보여 준다. 이용일은 주문을 만들 때 적힌 날짜다(지금 예약창 날짜가 아니다). 기록에서 돌아온 주문은 끝 4자리 번호만, 금액·날짜 없이 보여 준다. 담당자 확인 화면도 같다. 계정이 바뀌면 물은 회원이 아닌 사람에게는 번호·금액·날짜·픽업이 가려진다(3차 2·3번, 재검토 2번 남은 부분). 서버도 비회원 주문의 뒤 응답(복구·재확인)에는 금액을 싣지 않는다.
  - **이전 결제 기록 확인 실패(503 `RECOVERY_CHECK_UNAVAILABLE`):** 다시 시도와 문의만 보인다. QR 송금 길은 숨긴다(3차 4번).
  - **시작 시각:** 같은 주문의 늦은 답은 시작 시각을 그대로 둔다. 시작 시각이 없는 옛 기록은 마지막 답 시각을 시작으로 본다(3차 5번).
  - **쓰는 순서:** 주문 자기 자리를 먼저 쓰고, 그게 된 뒤에만 공용 자리를 쓴다. 자기 자리를 못 쓴 주문은 공용 자리에 넣지 않고 페이지 메모리(주문마다 따로)에만 둔다. 다른 탭이 공용 자리를 지워도 그 주문을 지울 수 없다. 탭을 닫으면 메모리 기록은 사라지고, 그때는 서버 쿠키가 막거나 묻는다(길 2와 같음)(3차 6번).
  - **상품:** 서버 답이 알려 주는 상품이 기록의 상품보다 우선한다. 기록의 상품이 틀렸으면 기록을 서버 상품으로 고쳐 두고 지우지 않는다(3차 7번).
- **Astra 마지막 전체 검토(커밋 `c25073c`) 뒤 고친 것(2026-12-22):** 같은 주문 확인이 세 번째로 같은 뿌리에서 걸려, 덧대지 않고 아래 표로 정리했다.

  | 같은 주문 확인을 누른 주문 | 서버가 하는 일 |
  |---|---|
  | 이 페이지에서, 지금 묻는 사람이 만든 주문 | 이어서 청구할 수 있다(답을 잃은 첫 청구). 단, 같은 예약을 나중에 결제한 다른 주문이 있으면 조회만 |
  | 기록에서 돌아온 주문(새로고침·다른 탭·다른 사람이 로그인) | 화면이 `lookupOnly`를 보내고 서버는 조회만 한다. 장바구니 확인은 언제나 조회만 |
  | 조회만 하는데 PayPal 결제 완료 | 평소대로 예약 기록 |
  | 조회만 하는데 PayPal 승인만, 청구를 보낸 적 없음 | 주문을 닫는다(돈 안 나감). 다시 결제할 수 있다 |
  | 조회만 하는데 PayPal 승인만, 청구를 보낸 적 있음 | "확인 중"으로 남기고 운영자 알림 |

  - 나중 결제 찾기: 결제 시도 기록이 없으면 예약(단건)이나 장바구니 주문의 결제 번호도 본다(마지막 1번).
  - 비회원 주문의 뒤 응답(다시 보내는 확정 응답, 기록에서 읽은 응답, 복구 요청의 환불 응답)은 모두 한 함수(`guestLaterAnswer`)를 거친다. 금액·이름·이메일·환불 번호·환불 문구를 빼고, 환불로 끝난 주문은 "끝난 주문, 메일 확인이나 문의" 한 줄로 끝낸다(마지막 5·6번).
  - 이 페이지에서 만든 주문인지는 주문을 만든 회원과 그때의 계정 변경 횟수로 본다. 같은 창에서 다른 사람이 로그인하면 번호·이용일·픽업·공연 정보가 가려진다(마지막 4번).
  - 확정 답은 그 답의 주문 기록과 대조한다. 그 사이 화면이 다른 주문으로 바뀌어도 상품 대조를 건너뛰지 않는다(마지막 3번).
  - 이전 결제 확인 실패(503) 뒤의 QR 숨김은 새 주문이 만들어질 때까지 유지한다(마지막 2번).
  - 옛 화면이 공용 자리에만 둔 기록은 새 주문이 그 자리를 쓰기 전에 자기 자리로 옮긴다(마지막 7번). 끝난 주문의 자기 자리 기록은 화면이 다른 주문을 보여 줘도 지운다(마지막 8번).
- **Astra 추가 검토(커밋 `36fd979`) 뒤 고친 것(2026-12-22):** 주문의 상세(결제자·예약자 이름과 이메일, 금액, 환불 번호·문구)를 볼 수 있는 사람을 한 규칙(`mayShowOrderDetails`)으로 정했다. 회원이 만든 주문(비로그인으로 만들고 로그인한 회원이 결제한 주문 포함, 12/20 규칙)은 그 회원이 로그인해 물을 때만, 회원이 전혀 없는 주문은 그 주문을 청구한 첫 응답에서 아무도 로그인하지 않았을 때만 보인다. 결제 요청 전에 남이 그 창에서 로그인하면 서버는 그 사람을 결제한 회원으로 보지만, 화면은 그 사람에게 앞 손님의 결과를 가린다. 그 밖의 응답은 모두 `withoutOrderDetails`를 거친다(다른 회원이 같은 브라우저에서 확인해도 금액·환불이 안 넘어간다). 화면도 같다. 이 페이지에서 만든 비회원 주문의 결과는 누가 로그인하면 가려지고, 그 확정 화면에서 바로 가입한 손님만 계속 본다.
- **Astra 확인(커밋 `6ac3833`) 뒤 고친 것(2026-12-22):** "그 확정 화면에서 가입한 손님은 계속 본다" 예외를 뺐다. 가입한 계정이 그 손님인지 증명할 수 없어서, 가입 버튼만 누르고 다음 사람이 로그인하면 앞 손님 정보가 보였다. 같은 이유로 로그아웃하면 다시 보였고, 담당자 확인 화면은 누가 로그인해도 전체 주문 번호를 보였다. 덧대지 않고 규칙 하나로 바꿨다.

  | 결제한 사람 | 화면이 떠 있는 동안 | 보이는 것 |
  |---|---|---|
  | 비회원 A | 아무도 로그인하지 않음 | 전부(번호·이름·이메일·금액·이용일) |
  | 비회원 A | 누가 로그인·가입(A 자신 포함) | 그 순간 화면이 A의 상세를 잊는다. 번호는 끝 4자리. 확인 메일은 그대로 |
  | 비회원 A | 로그인했다가 로그아웃 | 이미 잊었으니 다시 안 보인다 |
  | 회원 A | 계속 A | 전부 |
  | 회원 A | B로 바뀜, 다시 A, 로그아웃 | B로 바뀌는 순간 잊는다. A는 내 예약에서 본다 |
  | 담당자 확인 화면 | 계정이 바뀜 | 전체 번호를 가리고 끝 4자리만 |

  다른 방문자에게 가는 서버 답에서는 PayPal 결제 번호(`captureID`)도 뺀다. 주문 번호(브라우저가 보낸 값이고 답을 주문에 맞추는 데 쓴다)와 `closed`(새 결제를 열어도 된다는 표시)는 화면에 필요해서 남긴다.
- **담당자 확인 중 답(2026-12-22):** 이 답(`buildPaymentReviewResponse`)만 위 규칙을 거치지 않고 있었다. 화면이 쓰지 않는 값이라 묻는 사람을 가리지 않고 PayPal 결제 번호를 아예 싣지 않는다(단건·장바구니, 첫 답과 뒤 답 모두). 운영자는 `payment_reviews` 문서와 알림에서 본다.
- 남은 길(드묾): 이전 결제 확인 실패(503) 뒤 예약창을 닫았다 열고, 다른 오류가 나면 QR 송금 길이 다시 보인다. QR은 서버 확인 없이 운영자가 손으로 입금을 확인한다.

| 길 | 막는 것 |
|---|---|
| 1. 승인 뒤 창 닫기 | 서버 질문 |
| 2. 저장 공간 꽉 참 | 서버 질문 + 페이지 메모리 |
| 3. 최소화 중 확정 | 서버 질문 |
| 4. 옛 주문 확인이 새 기록을 덮음 | 기록 쓰는 규칙 1 |

1~3번은 브라우저에 확인 쿠키가 남아 있어야 막힌다.

### 남은 길 (안 막힘)
- 쿠키를 막은 비회원, 다른 기기.
- 두 탭에서 PayPal 창을 둘 다 연 뒤 차례로 승인(각 창의 첫 청구는 그대로 간다. 막는 것은 나중에 돌아온 옛 주문의 다시 청구뿐이다).
- 나중 주문이 환불됐어도 옛 주문은 조회만 한다(운영자가 손으로 정리).
- 저장 공간이 꽉 찬 채 다른 탭이나 새로고침한 화면에서, 첫 청구가 서버에 기록되기 전에 새 주문을 만듦(서버가 모르는 유일한 순간).
- 쿠키에서 낸 주문이 밀려남(최근 5개만 담는다. 두 탭에서 동시에 주문하면 더 빨리 사라질 수 있다).
- 시도 기록과 예약이 모두 없고 검토 문서만 남은 주문.
- 장바구니(운영에서 꺼짐)와 QR 송금(운영자가 손으로 확인)은 묻지 않는다.
- 확인할 수 없는 손님(쿠키가 사라진 비회원, 결제한 계정이 아닌 회원)은 그 브라우저에서 같은 단건 예약이 막힌 채 남는다. 결제 계정으로 로그인하거나 WhatsApp 문의로 푼다. 주문이 더 청구될 수 없다는 증거로 기록을 푸는 길은 아직 없다.

### 고칠 때 지킬 것 (해 보고 뺀 방법, 커밋 `6754b1f2`)
- "창이 닫혀 있으면 기록을 남기기"만 넣으면, 확인 쿠키가 없는 비회원은 결제된 뒤 그 브라우저에서 예약이 막힌다. 확인할 수 없는 손님이 갈 길을 먼저 정한다.
- AI 플래너는 결과를 부모 화면이 보여 주고 자기 보류 규칙이 있다. 서버 질문 대상이 아니다.
- 손님이 화면을 봤는지 알아맞히지 않는다(최소화를 못 잡는다). 서버가 막지 않는다(12차에서 정상 손님을 막았다).

---

## 15. PayPal 이 심사하던 결제를 예약 확정 뒤에 거절하면 — 원래 있던 위험 (2026-12-25 발견, 다음 PR)

### 위치
- `api/capturePaypalOrder.js`·`api/captureCartOrder.js`(PENDING 이면 예약을 진행), `api/paypal-webhook.js`(거절 소식 `PAYMENT.CAPTURE.DENIED` 를 읽지 않음)

### 현상
- PayPal 이 결제를 심사 중(PENDING)이라고 하면 예약은 평소처럼 확정되고 운영자에게 "PayPal 이 결제를 잡아 뒀다"는 알림이 한 번 간다. 그 뒤 PayPal 이 거절해도 사이트는 모른다. 돈을 받지 않은 예약이 확정으로 남는다.
- 결제 스윕(`payment-settle-sweep`)은 **아직 안 끝난** 결제만 본다. 확정까지 끝난 예약은 보지 않는다.

### 고칠 방향
- `paymentPending: true` 인 확정 예약을 한 시간마다 PayPal 에서 조회해, 거절됐으면 한 번 알린다. 예약을 스스로 취소하지 않는다.

---

## 16. 저장소가 한 결제에서 거듭 실패할 때의 안내 말 — 그대로 둔다 (2026-12-26)

- "자리 없음" 표시를 세 번 모두 못 적었고, 같은 때에 결제 스윕도 멈춰 있으면, 운영자 알림을 보내는 몇 초 동안 다른 탭은 "예약을 저장하는 중"이라고 답한다. 알림이 끝난 뒤 다시 물으면 "담당자가 확인 중"이다.
- 확정·청구·메일은 잘못되지 않는다. 적을 곳이 없는 동안의 말이라, 적는 곳을 늘리지 않고 그대로 둔다.

---

## 변경 시 이 문서도 갱신
새 risk/compromise 추가하거나 기존 사항 해소되면 이 문서 갱신 필수. CLAUDE.md 와 함께 코드베이스 메타 룰의 source of truth.
