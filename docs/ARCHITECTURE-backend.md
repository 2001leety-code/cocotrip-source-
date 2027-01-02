# CocoTripKR Backend Architecture (READ-ONLY MAP)

> Generated 2026-05-04. Sourced from `api/`, `vercel.json`, `firestore.indexes.json`, `firestore.rules`, `CLAUDE.md`.
> This file is a static map for future Claude sessions. Re-generate if `api/` structure changes substantially.
>
> ⚠️ **2026-07-20 부분 갱신**: 결제 관련 기술(§1 Tech Stack, §2.1/2.3/2.6, §4, §5, §7, §8, §9)만 현재 코드 기준으로
> 교정했다 — Braintree 는 커밋 `a091e19a` / `40b4e96f` (2026-05-06~07) 에서 전량 제거됐고 결제 경로는 PayPal 단일이다.
> **결제 외 섹션은 여전히 2026-05-04 스냅샷**이라 drift 가 있다 (예: §2 "53 files" → 실제 119, §2.2 admin endpoint 7개 →
> 실제 26개). 개수·목록은 코드가 진실 — 이 문서 수치를 그대로 믿지 말고 재확인할 것.

---

## 1. Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Vercel Serverless (Node.js, ESM) |
| Database | Firebase Firestore (Admin SDK) |
| AI | Google Gemini 2.5 Flash (`@google/generative-ai`) |
| Payments | **PayPal 단일** — Smart Buttons 캡처 (`createPaypalOrder` → `capturePaypalOrder` / `captureCartOrder`) + paypal.me QR 수동 신고 (`manual-payment-request` → `pending_bookings` → admin [입금 확인]) + PayPal Webhook 자동 매칭 (`paypal-webhook`). Braintree 는 2026-05-06~07 (`a091e19a`/`40b4e96f`) 전량 제거. |
| Maps / Transit | Naver Maps NCP (Geocoding/Directions) + ODsay (대중교통) |
| Email | Gmail SMTP via `nodemailer` |
| Sheets / Wallet | Google Sheets API + Google Wallet (issuer pass) |
| Notifications | 3 Telegram bots (admin/driver/inquiry) + Web Push (VAPID) |
| Observability | Sentry (`@sentry/node`) |
| Plan | Vercel Pro (max function duration 300s on `ai-planner-full`) |

Project root: `E:\ai에이젼시만들기\홈페이지 클로드ai\홈페이지 사이트 최근`
Canonical Vercel project: `cocotrip-source_2026` → `cocotripkr.com`

---

## 2. API Endpoints

Total `.js` files in `api/` root: **53** (excludes subdirs `_ai_core/`, `_shared/`, `_crons/`, `_data/`, `pdf/`).

### 2.1 Public — User-facing

| Endpoint | Purpose |
|---|---|
| `api/ai-planner-full.js` | Full AI planner pipeline (Gemini + DB matcher + RouteAgent + persist). `maxDuration=800`, `memory=768`. P270 (2026-05-29). |
| `api/ai-planner-quick.js` | Quick/preview planner. `maxDuration=60`, `memory=512`. |
| `api/translate-plan.js` | Per-language translation cache for stored plans. |
| `api/recalc-transit.js` | Re-run Naver+ODsay enrichment on an existing plan. |
| `api/plan-status.js` | Polling status for async plan generation. |
| `api/submit-plan-complaint.js` | User-submitted plan complaint → `plan_complaints`. |
| `api/booking-processor.js` | Post-payment booking creation pipeline. `maxDuration=60`. |
| `api/createPaypalOrder.js` | 서버 가격 재계산(`_pricing_spec.json` SSOT) + PayPal order 생성 + slot lock. |
| `api/capturePaypalOrder.js` | 단건 PayPal 캡처 → capture 무결성 검증 → booking + `booking-processor` 트리거. |
| `api/captureCartOrder.js` | 장바구니(멀티상품) 캡처 → `cart_orders` 스냅샷 기준 라인별 child booking fan-out. `FEATURE_CART` flag OFF 시 404. |
| `api/manual-payment-request.js` | paypal.me QR 결제 후 사용자 [결제 완료 신고] → `pending_bookings/{bookingRef}` + 텔레그램 알림. |
| `api/applyPromoCode.js` | Validate + redeem promo/coupon. |
| `api/loyalty.js` | Points / coupons / share & review rewards. |
| `api/my-bookings.js` | User booking list (auth scoped). |
| `api/cancelBooking.js` | User cancel + refund routing. |
| `api/modifyBooking.js` | User edit booking. |
| `api/voucher.js` | Booking voucher data. |
| `api/refundPolicy.js` | Refund policy quote. |
| `api/shared-tour-dates.js` | 같이 타는 투어(나이트투어)의 48시간 안 날짜 중 이미 3명이 확정돼 예약을 받는 날. 인원 수는 내보내지 않는다. 한 팀이 3명 이상이면 그 밖의 날도 받는다. 규칙 = `_shared/shared-tour.js`(createPaypalOrder·createCartOrder·modifyBooking 이 같은 검사로 거절). |
| `api/reviews.js` | Create / list / moderate reviews. |
| `api/notify-claim.js` | "Already booked → free plan" claim notification. |
| `api/chat.js` | One-shot chat. Order: fixed answer (`_shared/support-faq.js`: the whole message is one frequent question, no AI call) > AI > team. Answers only from the guest manual (`_shared/support-manual.js` via `_shared/support-chat.js`): the model picks entry ids, code sends the exact sentences. Only when the manual has no answer (`gap`) and `learned_answers_enabled` is on, `_shared/learned-answers.js` looks for an answer the operator taught (same for `booking-chat` and WhatsApp). Anything else goes to the team. |
| `api/chat-poll.js` | Customer ChatWidget poll (avoids exposing Firestore). |
| `api/booking-chat.js` | Booked guest messenger (`/messages`): `open`, `poll`, `send`, `person`, `alerts`. Answer hours shown here come from `_shared/messenger-hours.js` (only the messenger). Off (404) unless `guest_messenger_enabled`. Opens only with the owner's login, the manage link, the link in our reply mail, or this browser's cookie for that one conversation (`_shared/guest-messenger.js`). |
| `api/admin-teach.js` | Admin only: teach the bot. `GET` lists unanswered questions with the operator's own later reply and the learned answers; `POST` `make` (writes four languages + Korean meaning, stores nothing), `save`, `switch`, `edit`, `delete`, `skip`, `try`. Checks in `_shared/teach-checks.js` run on `make` and again on `save`. Stored in `learned_answers/{LEARN-…}` (server only, no guest text, name or conversation id). |
| `api/place-photo.js` | 과거 클라이언트 호환용 정적 SVG fallback. 외부 호출 없음. Vercel은 `/brand/icon.svg`로 먼저 redirect. |
| `api/og-image.js` | OG image renderer. `maxDuration=30`, `memory=256`. |
| `api/pdf/generate.js` | Server-side PDF (uses `_data/*.afm` fonts). |
| `api/testEmail.js` | Gmail SMTP smoke test. |

### 2.2 Admin — Auth-gated via `_shared/admin-auth.js`

| Endpoint | Purpose |
|---|---|
| `api/admin-bookings.js` | Booking list / filter / export. |
| `api/admin-plan-lookup.js` | Plan + complaints inspection. |
| `api/admin-sales.js` | Sales aggregation. |
| `api/admin-replay-booking-notifications.js` | Re-fire booking emails / Telegram. |
| `api/admin-scan-suspect-bookings.js` | Detects suspicious / orphan bookings. |
| `api/admin-posthog-funnel.js` | PostHog funnel proxy (uses `POSTHOG_PERSONAL_API_KEY`). |
| `api/admin-test-push.js` | Web Push smoke test for an admin. |

### 2.3 Webhooks

| Endpoint | Purpose |
|---|---|
| `api/telegram-webhook-admin.js` | Admin bot — `/dispatches`, `/drivers`, `/cs`, `/claims` etc. Most complex (~1000L). Verifies `TELEGRAM_WEBHOOK_SECRET`. |
| `api/telegram-webhook-driver.js` | Driver bot — accept/decline dispatch, status updates. |
| `api/telegram-webhook-inquiry.js` | Customer inquiry bot — relays to `chat_sessions` via `_shared/chat-relay.js`. |
| `api/paypal-webhook.js` | PayPal Business webhook. `PAYMENT.CAPTURE.COMPLETED` / `PAYMENT.SALE.COMPLETED` → memo 의 `bookingRef` (CT-YYYYMMDD-XXX) 로 `pending_bookings` 자동 매칭 = admin 클릭 0건 확정. `PAYMENT.CAPTURE.REFUNDED` / `PAYMENT.SALE.REFUNDED` → 자동 환불 반영. 서명 검증 = PayPal verify-webhook-signature API + `PAYPAL_WEBHOOK_ID` (미설정 시 전 이벤트 거부). 멱등 = `paypal_webhook_log/{eventId}`. |

### 2.4 Cron — Routed through `api/cron-runner.js`

`vercel.json` cron entries (all hit `/api/cron-runner?job=<name>`):

| Schedule | Job | Handler |
|---|---|---|
| — (manual only since 2026-12-22) | `daily-report` | `api/_crons/daily-report.js` — Stats from `api_stats/{YYYY-MM}/daily/{YYYY-MM-DD}`, totals from `users` + `plans`, sends Telegram digest. |
| `30 23 * * *` | `morning-briefing` | `api/_crons/morning-briefing.js` — the single daily operator digest (08:30 KST): today's departures, yesterday's numbers, to-do counts, pending decisions. Zero rows are omitted, failed lookups are always listed. |
| `0 23 * * *` | `refund-reminder` | `api/_crons/refund-reminder.js` — Scans `bookings` due-soon refunds, Telegram alert. |
| `*/5 * * * *` | `dispatch-timeout-sweep` | `api/_crons/dispatch-timeout-sweep.js` (calls `_shared/dispatch-sweep.js`) — Re-broadcasts unanswered dispatches. |
| `*/5 * * * *` | `guest-reply-mail` | `api/_crons/guest-reply-mail.js` (calls `_shared/guest-reply-alert.js`) — Tells a booked guest by email that an answer from our team is waiting, once, if they have not seen it. Does nothing unless `guest_messenger_enabled`. |

`cron-runner.js` `maxDuration=60`. Disabled (commented-out) crons in `_crons/`: `traffic-alert`, `content-generator`, `competitor-monitor`, `retarget-scheduler`, `review-scheduler`, `reddit-monitor`, `weather-check`, `blog-publisher` — files exist but unwired since 2026-04-10.

### 2.5 Internal Helpers (`_*.js` — not routable as webhooks; called via import)

| File | Role |
|---|---|
| `api/_ai-planner-legacy.js` | Pre-modularization fallback. |
| `api/_booking-templates.js` | Email + Telegram booking message templates. |
| `api/_create-wallet-pass.js` | Google Wallet JWT for boarding pass. |
| `api/_email-renderer.js` | ⚠️ **DEAD (2026-07-25 확인) — importer 0.** 실제 확인메일 렌더·발송은 `api/_send-email.js`. 여기를 고쳐도 손님 메일은 안 바뀐다. |
| `api/_exchange-rate.js` | KRW/USD helper. |
| `api/_food_helper.js` | Loads `_food_index.json`, builds `getFoodContext` for prompt injection. |
| `api/_food_index.json` | ⚠️ 1.2MB DO NOT DELETE. Built by `scripts/build-food-index.js`. |
| `api/_korea_spots.json` | Spot DB. |
| `api/_spots_helper.js` | Spot context for prompt. |
| `api/_odsay_helper.js` | ODsay transit + subway realtime (`SUBWAY_REALTIME_KEY`). |
| `api/_transit_localization.js` | Transit text → ko/en/ja/zh. |
| `api/_refund-policy.js` | 24시간 환불 규칙. 시작 시각은 언제나 `api/_shared/refund-start-time.js` 의 `refundStartTime(booking)` 로 넘긴다. |
| `api/_pricing_spec.json` | Pricing matrix. |
| `api/_send-email.js` | nodemailer wrapper (Gmail SMTP). |
| `api/_send-push.js` | Web Push (`web-push` lib + VAPID). |
| `api/_plan-ready-push.js` | Pushes "your plan is ready". |
| `api/_telegram.js` | Legacy Telegram helper (single-bot). |
| `api/_google-sheets.js` | Sheets append/lookup for leads/feedback/audit. |
| `api/_generate-voucher.js` | Voucher PDF/image. |

### 2.6 Shared Modules (`api/_shared/`)

| File | Role |
|---|---|
| `admin-auth.js` | Verifies admin Firebase ID token; matches `ADMIN_EMAIL`. |
| `paypal.js` | PayPal 자격증명 + access token. `resolveIsSandbox()` 이중 가드 — `VERCEL_ENV !== 'production'` (HARD) **and** `PAYPAL_ENV === 'sandbox'` (SOFT). prod 는 코드상 무조건 live. |
| `cart-checkout.js` | 💰 장바구니: 한 사람(회원·브라우저)에게 살아 있는 주문은 하나 — 새 주문을 저장하는 트랜잭션에서 앞 주문을 닫거나 새 주문을 거절하고, 이미 낸 줄을 기억한다(`cart_checkouts`). 단건 결제는 쓰지 않는다. `docs/KNOWN-RISKS.md` §12. |
| `paypal-capture-verify.js` | 💰 capture 무결성 SSOT (순수 함수) — amount(통화 최소단위 **정수** 비교, float 금지) + currency + 개별 capture status + purchase-unit/capture cardinality. 단건·cart 공통. |
| `paypal-refund.js` | PayPal capture 환불 헬퍼. `idempotencyKey` **필수** (cart 는 자식 N개가 captureID 공유 → captureID 를 키로 쓰면 안 됨). user cancelBooking + admin mark-refunded 공용. |
| `payment-review.js` | capture 검증 실패 시 durable 격리 (`payment_reviews`) + 202 응답 작성. |
| `firebase-admin.js` | Admin SDK init (handles `FIREBASE_PRIVATE_KEY` `\n` decode + `GOOGLE_SERVICE_ACCOUNT_KEY` base64 fallback). |
| `pricing.js` | Charter / tour pricing. |
| `notify.js` | Multi-bot Telegram dispatch (admin/driver/inquiry tokens). |
| `telegram-bot.js` | Webhook secret verification + send helpers. |
| `dispatch-helpers.js` | Driver lookup, dispatch send, message logging to `dispatch_messages`. One text for every dispatch path. Stop notes come from a fixed table, so they never block or delay a dispatch. |
| `stop-notes.js` · `stop-notes-data.js` | 들르는 곳마다 주차·내려 줄 곳·쉬는 날(기사 배차 글, 수락한 기사님의 링크 화면). 정해진 표의 글자만 나간다. |
| `dispatch-sweep.js` | Closes unanswered dispatch requests after 10 minutes, then retries `dispatch-wipe.js` (cron + webhooks). |
| `driver-guest-text.js` | Text a guest typed (name, phone, messenger, places, lodging) reaches the driver only when the operator ticked it while making the link: `guestTexts` lists it with a hash, the ticked hashes are stored on the offer (`shown`), and a text edited later no longer matches, so it is hidden. Nothing is filtered by pattern, because the guest's price must not leak. |
| `dispatch-wipe.js` | Removes guest details from drivers' Telegram messages (`wipePending`), retried until Telegram confirms; stale-button check. |
| `chat-relay.js` | Two-way bridge `chat_sessions` ↔ Telegram inquiry bot. |
| `guest-messenger.js` | Booked guest messenger: who may open a conversation, when it closes (7 days after the trip), whose turn it is (the AI rests 24 hours after our answer). |
| `guest-reply-alert.js` | Alert and mail to the guest when our team answers. Neither holds a name or a word of the message. |
| `response.js` | Standard JSON response shape. |
| `sentry.js` | Sentry init + `captureError(err, context)` helper. |
| `log.js` | Production-aware logger. |

### 2.7 AI Core (`api/_ai_core/`) — 18 modules

| Module | Role |
|---|---|
| `buildPrompt.js` | Assembles Gemini system prompt + logs prompt metrics. |
| `responseValidator.js` | Validates language, dietary restrictions, required fields. |
| `dbMatcher.js` | Maps Gemini output to `_food_index.json` entries. |
| `sanitizeName.js` | Strips `"대한민국 "` / `"KR "` address prefixes. |
| `geminiPipeline.js` | Legacy 1-pass call + JSON parse + repair. |
| `threePassPipeline.js` | New 3-pass mode (`PLANNER_MODE=3pass`). |
| `routeEnrichment.js` | Calls RouteAgent (Naver Geocoding + ODsay). |
| `planPersister.js` | T-money calc + Firestore `plans` write. |
| `paymentGate.js` | PayPal order 검증 + revision counter + `used_paypal_orders` 중복 차단. orderId prefix 분기: 실 PayPal(17자) / `ADMIN-BYPASS-`(admin token 검증) / `MANUAL-{bookingRef}`(pending_bookings CONFIRMED 매칭) / `TEST-`(2026-07-20 폐지 — 항상 403). |
| `vehicleAndPrice.js` | `selectVehicle`, `calcPrice`, `VEHICLE_LABELS`. |
| `recommendedRestaurants.js` | `pickRecommendedRestaurants`. |
| `avoidListQuery.js` | `buildAvoidClause` for user avoid list. |
| `emailNotifier.js` | `sendNotificationEmail`, `recordLeadToSheets`. |
| `firestoreAdmin.js` | `initAdminDb()` singleton. |
| `orchestrator.js` / `.ts` | Top-level pipeline orchestrator. |
| `models.js` / `.ts` | Type defs. |
| `config.js` / `.ts` | Constants. |
| `constants.js` | Static lookups. |
| `agents/RouteAgent.js` (+ `.ts`) | Naver geocoding + ODsay transit + time stitching. |
| `agents/QAAgent.js` (+ `.ts`) | Plan QA pass. |
| `agents/SimpleAgents.js` (+ `.ts`) | Lightweight composable agents. |
| `agents/BaseAgent.js` (+ `.ts`) | Abstract base. |

> Both `.js` and `.ts` exist for several core modules — runtime imports `.js`; `.ts` are reference / source-of-truth.

---

## 3. Firestore Schema

### 3.1 Collections (from rules + `db.collection(` grep)

| Collection | Owner | Notes |
|---|---|---|
| `plans` | server-write, owner-update | AI planner output. Has subcollection `translations/{lang}`. |
| `plan_complaints` | server | User complaints. Indexed `(planId, userEmail, createdAt)`. |
| `bookings` | server-write, admin-update | Top-level. Indexed `(userEmail, createdAt)`, `(status, createdAt)`, `(provider, status, createdAt)`. |
| `booking_costs/{bookingId}` | admin-only | ProfitSettlement: driver/fuel/toll/parking/meal/other/overtime. |
| `tours/{tourId}/bookings/{bookingId}` | user-create | Per-tour booking subcollection (legacy/parallel). |
| `tour_availability/{tourId}/dates/{YYYY-MM-DD}` | admin-write, public-read | `available` / `fully_booked` / `blackout`. |
| `tours` | admin-write, public-read | Catalog. |
| `users/{uid}` | owner | Subcollections: `plans`, `pointHistory`, `coupons`, `wishlist`, `itineraries`, `shareRewards`, `reviewRewards`. |
| `push_subscriptions/{uid_subId}` | owner | VAPID Web Push for the site's own alerts. The rules refuse deletes, the owner's too: turning alerts off unsubscribes the browser and overwrites the record without its address, and `_send-push.js` deletes it at the next send. Dispatch alerts do not use it: their phones are kept on the invitation (`dispatch_members.phones`). |
| `earlybird/{docId}` | public-read | Counter. |
| `reviews` | server-create, admin-mod | Public read. Schema validated in rules. |
| `deposit_quotes` | server-only | 견적 손님의 이름, 메일, 보증금, 날마다의 현장 잔금 (`api/admin-quotes.js`), 링크로 내는 결제의 상태 `pay` (`api/quote-pay.js`, `api/_shared/quote-pay.js`), 들어온 돈과 환불의 장부 `pay.money` (`api/_shared/quote-money.js`) |
| `charter_inquiries` | public-create, admin-mod | "전세차량 견적 요청" email-scoped. |
| `pending_free_claims` | public-create, admin-mod | Free-plan claims. |
| `calendar_blocks` | admin-only | Vehicle/driver downtime. |
| `cs_tickets` | admin-only | CS Kanban: `open`/`in_progress`/`resolved`, priority `low`–`critical`. |
| `drivers/{telegramChatId}` | admin-only | Registered drivers (Telegram chat_id as doc ID). |
| `dispatch_messages` | server (Admin SDK) | Dispatch requests, one per booking + driver. Indexed `(status, expiresAt)`. `wipePending`/`wipeIds` = messages still to be erased, `extraMessageIds` = messages of the accepted ride. |
| `driver_offers/{sha256(token)}` | server-only | Driver accept links (`/driver/offer#t=…`, `api/driver-offer.js`, made by `api/admin-driver-offers.js`). No guest data, only hashes of the guest texts the operator ticked (`shown`). Guest data is sent only in the answer to `action: "guest"`, which re-reads the booking each time. That answer also carries `stops`: parking notes for the fixed stops of the tour, never for places a guest picked or typed. Links keep no trip dates (except `stepsDate`, the ride date the status buttons were pressed for, and `reminded`, the date and time of reminders already sent; both are only compared): every request and the clean-up read `tourDate` and `tourEndDate` from the booking (`tourEndDate` is written when the operator makes a link, only if the dates the operator saw (`trip`) still match, and `modifyBooking` moves it with `tourDate`); deleted 7 days after the trip by `dispatch-timeout-sweep`. |
| `dispatch_members/{random id per invitation}` | server-only | Drivers the operator invited to the dispatch shortcut (`/driver`): `listNo` on an operator (goes up each time their driver list changes; a hand-entered driver needs a check against the current one), email, name, and once they agree to the privacy text on `/driver` (`agreedAtMs`, `agreedText` = its version, `CONSENT_TEXT`) the Firebase uid, `who` (a hash, different per invitation, of the Google account that agreed: if the email address passes to someone else, they are refused with `OTHER_ACCOUNT` until the operator invites again) and `sessions` (hashes of the HttpOnly `cc_dispatch` cookie, 30 days, one per browser; `ended` = Google sign-ins that signed out, which can never get a new one). Inviting the same email again makes a new id, so nothing of the earlier person carries over. Email and name are unique. `company` = an operator who may post dispatches, `from` = the operators a driver takes dispatches from. No phone number, no pay. Edited through `api/admin-dispatch-members.js`, read by `api/driver-home.js`. Nothing opens while the runtime flag `dispatch_app_enabled` is off. Before that agreement nothing is written and no dispatch is shown; `declinedAtMs` = chose KakaoTalk links instead, so operators send that driver a link. The first answer (agree or decline, while there is no `who`) also needs the six-digit number the admin page shows once when inviting (`codeHash`, `wrongCodes`; five misses lock it until the operator makes a new one), because an email address may pass to someone else before the driver ever signs in. Until then the page gets no name. `phones` = the browsers that turned dispatch alerts on (push address and keys, up to 10; Google and Apple push services only), written by `api/driver-home.js` (`alerts`, `quiet`) and used by `sendPushToPhones`; they go with the invitation, a decline or a switch of accounts in the same write, and a new invitation starts with none. Signing out drops the phones turned on under that sign-in in the same write and refuses its late requests, a shared browser belongs to whoever turned alerts on last, and the list is read again right before sending. A phone counts only while its sign-in (`loginAt`) still has a live entry in `sessions` (`livePhones`; 30 days without use ends it, opening a dispatch from an alert counts as use); others get nothing and are dropped at the next send, visit or sign-out, judged again inside that write. Each use pushes the sign-in (30 days) and `endsAtMs` forward in place; the cookie value stays. Removing an operator deletes their `partner_dispatches` except accepted rides, which stay (`ownerGone`) until the driver presses 끝났어요 (the page asks twice, since it can't be undone; a press before the ride starts counts as a slip) or the ride's hours are over; from that moment the addresses are no longer given, and the next sweep deletes the record. `endsAtMs` is a year after the invitation, after a decline, or after the last visit of someone who agreed; `dispatch-timeout-sweep` removes the invitation when it passes. |
| `partner_dispatches/{sha256(token)}` | server-only | Dispatches posted by invited operators of other companies (`dispatch_members.company`) through `api/partner-dispatch.js`; never mixed with `bookings`. Opened on the same page as `driver_offers`. Only jobs whose car and driver come from the same rental, charter-bus or taxi company, confirmed by the operator on every post (`confirmedAtMs`); no guest name or contact. Area fields hold only names from our own tables (`areaOf`), never the typed text. An invited driver (`memberId`) gets no link and answers only in the shortcut; other drivers get a link bound to their number. The token is derived from a key the operator's page makes, so a retried post returns the same dispatch. `ride` ties re-posts of one ride together: only one of them may be waiting or accepted, and every post also writes `dispatch_members.postedAtMs` so two screens cannot post at once. Drivers' phone numbers and link texts are kept nowhere, not on the operator's phone either. `viaApp` = accepted in the shortcut; otherwise the address stays on the KakaoTalk link. `nextAtMs` drives `dispatch-timeout-sweep`: 10-minute notice, close at 30 minutes, addresses erased 7 days after the ride, record deleted after 30. `steps` = when the driver pressed 출발/도착/태움/끝 (`api/_shared/ride-day.js`, times only, never a location). `remindAtMs` drives the reminders the evening before and 2 hours before, sent only to drivers who accepted in the shortcut; `driver_offers` uses the same two fields, plus `stepsDate`: a moved ride starts the buttons over. Needs both `dispatch_app_enabled` and `partner_dispatch_enabled`. |
| `driver_offer_passes/{sha256(pass)}` | server-only | 12-hour pass that opens one driver's own `driver_offers` link from the shortcut or its push alert, without the phone number or the same-device check. The pass alone opens nothing: the request must also carry the `cc_dispatch` cookie of a browser signed in as that driver. Flag, invitation, agreement to the current privacy text and owner are checked again on every request. Expired ones are deleted by `dispatch-timeout-sweep`. |
| `driver_pay_rates/current` | server-only | Driver pay table: Incheon Airport to an area, one way, fuel and tolls included. Edited only through `api/admin-driver-offers.js`; never put amounts in this public repo. |
| `driver_pay_records/{offerId}` | server-only | Pay the driver saw and accepted. Written once, except `tourDate` (the ride's last day), which the daily check moves with the booking while the link is kept; deleted by `dispatch-timeout-sweep` from April 1 of the sixth year after the ride's year (5 years after that year's tax filing deadline). Not on `bookings`: guests can read their own booking document. |
| `chat_sessions/{sessionId}/messages/{msgId}` | admin-only / server | Two-way customer chat. |
| `chat_sessions/{sess_b…}` | server-only | One conversation per booking (`kind: 'booking'`, id = hash of the booking id). `staffTurnAtMs` = our team is answering, `staffReplyAtMs`/`guestSeenAtMs` = unread, `guestMailDueAtMs` = reply mail to send, `guestPhones` = browsers that turned reply alerts on (up to 5). Deleted by `privacy-retention-sweep` a month after the later of the end of the trip (`keepFromMs`) and the last message. |
| `inquiry_messages/{telegramMsgId}` | server-only | Telegram message_id ↔ session mapping. |
| `availability/{date}` | server-only | Slot inventory. |
| `reservations/{id}` | server-only | Slot holds. |
| `used_paypal_orders/{orderId}` | server-only | PayPal idempotency. |
| `pending_bookings/{bookingRef}` | server-only | paypal.me QR 결제 신고 큐 (`CT-YYYYMMDD-XXX`). admin [입금 확인] 또는 PayPal Webhook 이 CONFIRMED 로 전환. |
| `paypal_webhook_log/{eventId}` | server-only | PayPal webhook 멱등 마커. |
| `api_stats/{YYYY-MM}/daily/{YYYY-MM-DD}` | server-only | Usage stats (daily-report cron consumer). |
| `chat_rate_limits/{key}` | server-only | Chat rate limit. |

### 3.2 Composite Indexes (`firestore.indexes.json` — 6 total)

1. `bookings` — `userEmail` ASC, `createdAt` DESC
2. `bookings` — `status` ASC, `createdAt` DESC
3. `bookings` — `provider` ASC, `status` ASC, `createdAt` DESC
4. `plan_complaints` — `planId` ASC, `userEmail` ASC, `createdAt` DESC
5. `plans` — `userEmail` ASC, `createdAt` DESC
6. `dispatch_messages` — `status` ASC, `expiresAt` ASC

### 3.3 Rules summary

- Admin gate: `request.auth.token.email == '2001leety@gmail.com'`.
- `plans` create/delete is **server-only** (Admin SDK). Owner can update (but not change `uid`).
- `bookings` top-level: read for owner-by-email or admin; create only by admin server (with `createdBy == 'admin'`); user bookings created via Admin SDK from `booking-processor.js`.
- Public reads: `tours`, `tour_availability`, `earlybird`, `reviews`, public/anonymous `plans` (via `isPublic` or null `uid`).
- Default-deny — no catch-all `allow`.

---

## 4. External Integrations

| Service | Env Vars | Purpose | Files |
|---|---|---|---|
| Gemini AI | `GEMINI_API_KEY` | Plan generation, chat, content | `_ai_core/*`, `chat.js`, `translate-plan.js` |
| PayPal (**유일한 결제 수단**) | `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` + `PAYPAL_SANDBOX_CLIENT_ID` / `PAYPAL_SANDBOX_SECRET`, `PAYPAL_ENV` (preview 에서만 `sandbox` 유효), `PAYPAL_WEBHOOK_ID`, frontend `VITE_PAYPAL_ME_USERNAME` | 주문 생성·캡처·환불·webhook 자동매칭 | `_shared/paypal.js`, `_shared/paypal-capture-verify.js`, `_shared/paypal-refund.js`, `createPaypalOrder.js`, `capturePaypalOrder.js`, `captureCartOrder.js`, `paypal-webhook.js`, `manual-payment-request.js`, `_ai_core/paymentGate.js` |
| Firebase Admin | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (or `GOOGLE_SERVICE_ACCOUNT_KEY` base64 fallback) | Firestore admin | `_shared/firebase-admin.js`, `_ai_core/firestoreAdmin.js` |
| Naver Maps NCP | `NCP_CLIENT_ID` / `_SECRET` (legacy) **and** `NAVER_CLIENT_ID` / `_SECRET` | Geocoding, directions | `_ai_core/agents/RouteAgent.js`, `recalc-transit.js`, `_crons/traffic-alert.js` |
| ODsay | `ODSAY_API_KEY` + `SUBWAY_REALTIME_KEY` | Public transit | `_odsay_helper.js`, `_ai_core/routeEnrichment.js` |
| Google Places | 운영 runtime 비활성 | 사진·좌표 자동 호출 금지. 수동 데이터 보강만 명시 승인+최대 100회 하드캡 | `scripts/enrich-*.mjs`, `scripts/_paid-google-places-guard.mjs` |
| Google Sheets | `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` (or `GOOGLE_SERVICE_ACCOUNT_KEY` base64), `GOOGLE_SHEETS_SPREADSHEET_ID` | Leads, feedback, audit | `_google-sheets.js`, `_ai_core/emailNotifier.js`, `admin-bookings.js` |
| Google Wallet | `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_CLASS_ID` (+ service account) | Boarding pass JWT | `_create-wallet-pass.js` |
| Gmail SMTP | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Confirmation + admin emails | `_send-email.js`, `_ai_core/emailNotifier.js`, `testEmail.js` |
| Resend SMTP (선택, 2026-12-10) | `RESEND_API_KEY` (Vercel Production 만, 처리방침 시행 뒤 운영자가 넣음) | 예약 안내 자동 메일을 `booking@cocotripkr.com` 에서 보냄(Reply-To = 회사 Gmail). 키가 없으면 Gmail SMTP, 이탈 메일은 늘 Gmail(`gmailOnly`) | `_send-email.js`, `_crons/preview-lead-recovery.js` |
| Telegram (3 bots) | `TELEGRAM_ADMIN_BOT_TOKEN` (or legacy `TELEGRAM_BOT_TOKEN`), `TELEGRAM_DRIVER_BOT_TOKEN`, `TELEGRAM_INQUIRY_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET` | 3-way bot split (admin/driver/inquiry) | `telegram-webhook-*.js`, `_shared/notify.js`, `_shared/telegram-bot.js`, `_telegram.js` |
| Web Push (VAPID) | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Browser push | `_send-push.js`, `_plan-ready-push.js`, `admin-test-push.js` |
| Sentry | `SENTRY_DSN` | Error capture | `_shared/sentry.js` |
| PostHog | `POSTHOG_HOST`, `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID` | Funnel analytics (admin) | `admin-posthog-funnel.js` |
| Blogger (disabled) | `BLOGGER_BLOG_ID` | Cron-disabled blog publisher | `_crons/blog-publisher.js` |
| Misc | `KRW_USD_RATE` (default 1380), `AUTO_DISPATCH_BROADCAST` (`'1'` flag), `ADMIN_EMAIL` (or `VITE_ADMIN_EMAIL`), `PLANNER_MODE` (`legacy` / `3pass`), `VERCEL_URL`, `VERCEL_ENV`, `NODE_ENV` | Tuning / runtime | various |

---

## 5. AI Planner Pipeline

Per `CLAUDE.md` D 절. `api/ai-planner-full.js` (307L) is now thin — branches on `PLANNER_MODE`.

```
WizardForm (frontend)
  → POST /api/ai-planner-full
    1. paymentGate.js              — Verify PayPal order (or ADMIN-BYPASS-/MANUAL- prefix), count revisions
    2. avoidListQuery.js           — buildAvoidClause from user avoid list
    3. _food_helper.js             — getFoodContext from _food_index.json
    4. _spots_helper.js            — Spot context
    5. buildPrompt.js              — Assemble Gemini system prompt
    6. geminiPipeline.js           — Gemini 2.5 Flash call + JSON parse + repair
       (or threePassPipeline.js when PLANNER_MODE='3pass')
    7. sanitizeName.js             — Strip "대한민국 " / "KR " prefixes
    8. responseValidator.js        — validateResponse (language, dietary)
    9. dbMatcher.js                — Map restaurants to _food_index.json
   10. recommendedRestaurants.js   — pickRecommendedRestaurants
   11. routeEnrichment.js          — RouteAgent: Naver Geocoding + ODsay Transit
   12. vehicleAndPrice.js          — selectVehicle + calcPrice + T-money
   13. planPersister.js            — Firestore write (plans/{planId})
   14. emailNotifier.js            — Gmail SMTP confirmation + Sheets lead
  → response (planId)
PlanDetailPage.tsx → render + html2pdf
```

`maxDuration = 800s` (Vercel Pro Fluid Compute, P270 2026-05-29). Sentry `captureError` wraps the handler.

---

## 6. Cron Jobs (Active)

| Name | Schedule | Job |
|---|---|---|
| `daily-report` | not scheduled since 2026-12-22 (manual only) | Aggregates `api_stats` + `users`/`plans` totals → Telegram digest |
| `morning-briefing` | `30 23 * * *` (08:30 KST) | The single daily operator digest |
| `refund-reminder` | `0 23 * * *` (23:00 KST) | Scans `bookings` for upcoming refund deadlines → Telegram |
| `dispatch-timeout-sweep` | `*/5 * * * *` | Re-broadcasts unanswered `dispatch_messages` |

Disabled jobs (files retained, not wired in `cron-runner.js`): `traffic-alert`, `content-generator`, `competitor-monitor`, `retarget-scheduler`, `review-scheduler`, `reddit-monitor`, `weather-check`, `blog-publisher`.

---

## 7. Observability

`_shared/sentry.js` exposes `captureError(err, context)` and `captureMessage`. 2026-05-04 스냅샷에는 5개 파일로 적혀
있었으나 현재는 `api/` 전반 30개 이상에서 호출된다 (`grep -rl captureError api/` 로 확인). 대표:

- `api/ai-planner-full.js` (planner pipeline failures)
- `api/booking-processor.js` (booking creation failures)
- `api/cancelBooking.js` (cancellation/refund failures)
- `api/manual-payment-request.js` (paypal.me 결제 신고 실패)
- `api/admin-scan-suspect-bookings.js` / `api/admin-replay-booking-notifications.js` (reconciliation)
- `api/chat.js` (Gemini chat failures)

⚠️ **`capturePaypalOrder.js` / `captureCartOrder.js` 는 `captureError` 를 호출하지 않는다** (2026-07-20 확인).
결제 캡처 경로의 이상은 Sentry 대신 `throttledTelegramAlert` + `payment_reviews` durable 격리 + `notifyOperator`
로 나간다. 즉 **결제 실패는 Sentry 대시보드에 안 뜬다** — 텔레그램/어드민 큐를 봐야 한다.

Sentry release = `VERCEL_GIT_COMMIT_SHA`. Environment = `VERCEL_ENV` (`production`/`preview`/`development`).

Other observability:
- `api/_shared/log.js` — production-aware console wrapper.
- `api_stats/{YYYY-MM}/daily/{YYYY-MM-DD}` — internal counter Firestore docs.
- PostHog (admin funnel only via `admin-posthog-funnel.js`).

---

## 8. Critical Env Vars (per CLAUDE.md I 절)

> Vercel Dashboard ONLY — never set via `vercel env add` CLI. All 23 keys must be present in production / preview / development simultaneously.

| Var | CRITICAL Note |
|---|---|
| `FIREBASE_PRIVATE_KEY` | DO NOT trim. Pattern: `(env || '').replace(/\\n/g, '\n')` only. Trim/PEM-reformat caused PR #171/#172/#173 prod outages. |
| `NCP_CLIENT_ID` | MUST `.trim()` — invisible newline causes 401. |
| `GEMINI_API_KEY` | Trim only. |
| ~~`BRAINTREE_ENV`~~ | **2026-07-20 폐기. 코드에서 이 변수를 읽는 곳은 0곳이다.** 원래 `TEST-` prefix orderId 의 결제 검증 전면 스킵을 여는 스위치였으나, ① 프론트가 2026-05-07 부터 `TEST-` 를 안 보내고 ② 이 변수는 **Vercel 에 등록된 적이 없어** 배포 환경에서 이미 상시 403 이었으며 ③ `ADMIN-BYPASS-` 와 달리 admin 이메일 검사가 없어 env 만 잘못 켜면 로그인한 아무 계정이나 유료 플랜을 받을 수 있었다 → **경로 자체를 제거**했다. `PAYMENT_BYPASS_ENV` 로 리네임하는 안도 검토했으나 쓰는 사람이 없어 폐기가 맞다고 판단. **어떤 이름으로도 다시 넣지 말 것** — `tests/unit/test-prefix-bypass-removed.test.ts` 가 부활을 막는다. |
| `PAYPAL_ENV` | preview 에서만 `sandbox` 유효. prod 는 `VERCEL_ENV==='production'` HARD 가드로 무조건 live. |
| `PAYPAL_WEBHOOK_ID` | 미설정 시 `paypal-webhook.js` 가 모든 이벤트 거부 → paypal.me 자동매칭 침묵 실패. |
| `TELEGRAM_WEBHOOK_SECRET` | Verifies webhook headers. |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | base64-encoded JSON; fallback path for both Firebase Admin and Sheets. |

Preview deploys silently fail when a new key is added to production only — register in all 3 environments simultaneously.

---

## 9. Notable Findings

- **Dual `.js` + `.ts` in `_ai_core/`** for `orchestrator`, `models`, `config`, and all `agents/*`. Runtime uses `.js`; `.ts` is reference. Watch for drift.
- **Legacy planner** `_ai-planner-legacy.js` still in tree but only reachable via `PLANNER_MODE=legacy` branch of `geminiPipeline.js`.
- **8 unwired cron files** in `_crons/` — disabled 2026-04-10 but JS still ships.
- **Two parallel booking surfaces**: top-level `bookings/{id}` (PayPal capture 경로, server-created via Admin SDK) **and** `tours/{tourId}/bookings/{bookingId}` (user-created subcollection, used by older tour catalog flow). 여기에 더해 paypal.me QR 경로는 `pending_bookings/{bookingRef}` 라는 **세 번째 표면**을 쓴다 — 확정 시 `bookings` 로 미러링되지만 webhook 이 pending 만 매칭하는 케이스도 있다 (`paypal-webhook.js` 의 `bookingsDocId stays null` 분기).
- **Two PayPal env-var sets** (`PAYPAL_CLIENT_ID/SECRET` + `PAYPAL_SANDBOX_*`) — `_shared/paypal.js::resolveIsSandbox()` 가 `VERCEL_ENV`(HARD) + `PAYPAL_ENV`(SOFT) 이중 가드로 선택. prod 는 항상 live.
- **Braintree 는 전량 제거됨** (`a091e19a` / `40b4e96f`, 2026-05-06~07). 잔여물 1종: `bookings` 중 `provider==='braintree'` 인 레거시 도큐먼트 — `cancelBooking.js` 가 이를 감지해 `LEGACY_BRAINTREE_BOOKING` 으로 거부하고 어드민 수동 환불을 요구한다 (captureID 형식이 달라 PayPal refund API 가 404).
- **Single admin email** `2001leety@gmail.com` is hard-coded in `firestore.rules` `isAdminEmail()`. Adding admins requires rule change.
- **PayPal webhook 존재** (`api/paypal-webhook.js`) — paypal.me QR 입금을 `bookingRef` memo 로 자동 매칭해 admin 클릭 없이 확정한다. 환불은 여전히 user(`cancelBooking`) / admin(`mark-refunded`) 개시이며, webhook 은 그 결과를 반영·동기화하는 쪽.
- `availability/{date}` + `reservations/{id}` collections exist but only `tour_availability/...` is exposed to clients — the older two are server-only (rule: deny all).
