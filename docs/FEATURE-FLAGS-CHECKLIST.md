# 기능 플래그 점검표 (2026-07-25, Vercel 실조회 반영)

2026-12-12 미리보기 결제 메일 시험 주소(선택): 서버 전용 `PREVIEW_EMAIL_TEST_RECIPIENT` 는 **Vercel → Preview + 시험할 가지 1개에만** 넣는다(Production·Development·Git·`VITE_` 접두사 금지). 값 = 회사 시험 주소 1개 — 회사 Gmail(`GMAIL_USER`)에 `+꼬리표`를 붙인 꼴을 권한다(예: `회사아이디+mailtest@gmail.com`. `GMAIL_USER` 그대로나 `@cocotripkr.com` 주소도 받지만, 그 주소를 폼에 적은 미리보기 메일이 다 열린다). 앞뒤 빈칸·대소문자는 무시한다. 값이 없거나, 주소가 2개(쉼표·빈칸·세미콜론)거나, 이름+꺾쇠 꼴이거나, 회사 것이 아닌 주소면 0통(지금처럼 막힘). 운영·개발은 이 값을 읽지도 않는다. 미리보기에서 `api/_send-email.js` 를 거치는 메일은 받는 곳이 이 주소 1개일 때만 나간다(cc·bcc 없음, 나갈 때 가린 주소 로그 1줄). 결제 처리기는 확인 메일 받는 곳(폼 이메일, 없으면 PayPal 주소)이 이 주소일 때만 확인 메일 단계를 연다. 관리(취소) 링크 메일은 PayPal 주소로 가므로 그 주소가 시험 주소가 아니면 막히고 `manageLinkPending` 이 남는다(어드민 "링크 전달 확인 필요". 거기서 "관리 링크 다시 보내기"를 눌러도 같은 까닭으로 409 `PREVIEW_SUPPRESSED`, 표시는 그대로). 따로 닫혀 그대로인 곳: AI 일정 메일(`emailNotifier`)·수동 입금 확정 메일(`customer-email-trigger`)·실패 메일 다시 보내기(`email-retry-sweep`)·회사 Gmail 답장. `RESEND_API_KEY` 는 Production 에만이라 미리보기 시험 메일은 회사 Gmail 로 나간다(Preview 에 그 키가 있으면 시험 메일도 Resend 로 나가니 넣지 말 것. Preview 용 Resend 는 12/24 뒤에 다시 정함). 끄기: 값을 지우고 그 가지를 다시 배포. **Preview 에만 넣는 까닭**: `.claude/rules/env-safety.md` "모든 환경에 동시 등록"의 예외다. 값이 없으면 미리보기 메일이 지금처럼 0통일 뿐이라 조용한 실패가 없다. Production·Development 에 "빠졌다"며 넣지 말 것.

2026-12-10 예약 안내 자동 메일 = Resend(선택): 서버 전용 `RESEND_API_KEY` 는 **Vercel → Production 에만** 넣는다(`VITE_` 접두사·Git·Preview·Development 금지). 키가 없으면 지금처럼 회사 Gmail 로 보낸다(코드 그대로). 키가 있으면 `api/_send-email.js` 가 smtp.resend.com 으로 보내고 From = `booking@cocotripkr.com`, Reply-To = 회사 Gmail 이다. 그날(UTC) 보낸 메일이 96통이 되면 Gmail 로 돌리고, Resend 가 본문 전에 거절(EAUTH·EENVELOPE·EDNS)했을 때만 Gmail 로 1번 다시 보낸다. 이탈 메일(`api/_crons/preview-lead-recovery.js`)은 `gmailOnly` 로 늘 Gmail 이다. 🔴 켜는 순서: Resend 도메인 Verified → 처리방침 개정(Resend·Namecheap 줄) **시행일 00:00 KST 뒤** 운영 `/privacy` 현행 판에 새 줄이 보이는지 확인 → 키 넣기 → 다시 배포 → 시험 주소로 1통 받아 `From`·`Reply-To`·`dkim=pass` 확인. 끄기: 키를 지우고 다시 배포하면 Gmail 길이다. **Production 에만 넣는 까닭**: `.claude/rules/env-safety.md` "모든 환경에 동시 등록"의 예외다. 키가 없으면 Gmail 길이라 Preview 빌드가 조용히 실패하지 않고, Preview 메일은 시험 주소 1곳(`PREVIEW_EMAIL_TEST_RECIPIENT`, 위 2026-12-12 줄) 말고는 보내지 않는다(`isPreviewEmailSuppressedFor`). Preview·Development 에 "빠졌다"며 넣지 말 것.

2026-09-13 승인된 본인 기기 재연결: **Vercel → Production → Config**의 선택적 `OWNER_NOTIFICATION_PREVIOUS_SUBSCRIPTION_ID`는 정확한 이전 본인 구독 ID를 지정하는 1회 이관 스위치다. 기존 `OWNER_NOTIFICATION_SUBSCRIPTION_ID`는 운영자가 확인한 새 본인 구독으로 지정한다. 아무 기기를 자동 선택하지 않는다. 이전 계정·언어·보관 기준·암호화 키가 유지되고, 이전 장부/두 기기/새 공개키 쌍이 검증될 때만 cursor와 시험 이력, 최대25개의 종료된 전송 이력을 원자적으로 보존한다. 진행/대기/불명 전송·활성 잠금·충돌·손상은 차단한다. 실패 기록을 재발송하거나 원본 장부를 지우지 않는다. 새 키 입력은 사용자 직접 단계이며, 실제 환경 반영과 휴대폰 수신은 코드 준비와 별도다. 상세는 [재연결 절차](OWNER-NOTIFICATION-RUNBOOK-2026-09-07.md#승인된-키-교정과-기기-재연결-2026-09-13).

2026-12-23 Control 앱 직접 알림(초안): 새 플래그/환경변수는 없다. 켜짐은 운영자가 폰의 `/admin/owner-app`에서 확인한 기록 하나이며, 없으면 기존 웹 푸시만 쓴다. 앱 빌드용 공개 값 네 개는 운영자 PC의 `android-owner/local.properties`에만 둔다. [켜는 순서](OWNER-CONTROLLER-RUNBOOK.md#control-앱이-급한-알림을-직접-받기--110-2026-12-23-초안).

2026-09-13 본인 알림 암호화 분리: `OWNER_NOTIFICATION_CURSOR_SECRET`을 **Vercel → Production → Sensitive/Secret 환경변수**로 추가할 수 있다. 서버 전용이며 `VITE_` 접두사/Git/Preview/Development에 넣지 않는다. 최소 32바이트 검증을 유지하고, 신규 설정은 암호학적 난수 32바이트 이상으로 만든다. 미설정 때만 기존 `CRON_SECRET`을 사용해 이전 배포와 호환한다. 명시된 빈 값·잘못된 값은 우회 없이 차단한다. 기존 암호화 장부가 있으면 키 변경/자동 초기화하지 않고 별도 이관 계획이 필요하다. 공용 cron 인증키·대상 기기·언어·보관기간은 이 변경으로 바뀌지 않는다.

2026-09-12 본인 폰 시험: 새 플래그/환경변수는 없다. `/api/admin-owner-notification-test`는 기존 **Vercel Production** `OWNER_EVENT_PUSH_ENABLED`와 `OWNER_NOTIFICATION_*` 전체 설정, 관리자 UID 및 지정 구독이 모두 맞을 때만 작동한다. 버튼은 등록·설정·실수신을 자동 완료하지 않는다. [폰 시험 절차](OWNER-NOTIFICATION-RUNBOOK-2026-09-07.md#본인-폰-한-대-시험-2026-09-12)를 따른다.

2026-09-09 규칙 기반 운영 개선: 받은함 로컬 검색/정렬·화면 조회 범위 안내·채팅 캡틴시트 문구 정정·Lighthouse 안전 요약은 새 플래그/환경변수가 없다. 기존 수신/발송 OFF와 원본 권한은 유지한다. 상세: [AI 없는 운영 기능](CONTROL-TOWER-RULES-FIRST-2026-09-09.md).

> 목적: **"코드는 다 만들었는데 손님에겐 안 보이는 기능"** 을 한 장에 모아 켜기/지우기를 결정한다.
> 근거: 2026-07-25 미사용 자산 감사(4차원 48건) + **Vercel API 실조회** + prod 실물 프로브.

## 2026-12-29 추가 — 견적과 보증금 (`api/admin-quotes.js`, `/admin/quotes`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `deposit_quote_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 전체 메뉴와 문의, 회사 메일 화면에서 견적을 만들 수 있다. 전체 금액을 PayPal 보증금과 날마다의 현장 잔금으로 나누고, 손님 글을 만들고, 받은 것을 적는다. 꺼져 있거나 못 읽으면 메뉴와 단추가 안 보이고 서버도 읽거나 쓰지 않는다 |
| `auto_quote_ready_enabled` | 런타임 플래그(위와 같은 곳) | false | `deposit_quote_enabled` 와 함께 켜져 있으면 `auto-quote-sweep`(5분마다)이 값을 물은 메일, WhatsApp, 사이트 문의(버스, 맞춤 투어)를 읽어 `auto_quotes` 에 견적이나 되물을 글을 채운다. 글은 우리 서버에서만 읽고 AI 를 부르지 않는다(`auto-quote-local.js`). 지도에는 표에 있는 곳의 한국어 이름만 보낸다(`auto-quote-map-names.js`). 손님께는 관리자가 `/admin/quotes` 에서 그 글을 보고 눌러야 나간다. `auto_reply_paused` 를 켜면 멈춘다. 보내려면 `quote_pay_enabled` 도 켜져 있어야 한다. 손님 글은 연락처를 가린 뒤 Gemini 로 가므로, 켜기 전에 처리방침에 그 내용이 있는지 본다 |
| `auto_quote_send_enabled` | 런타임 플래그(위와 같은 곳) | false | `auto_quote_ready_enabled`, `deposit_quote_enabled`, `quote_pay_enabled` 와 함께 켜져 있고, 처리방침 시행일(`api/_shared/auto-quote-auto.js` `AUTO_SEND.openDate`)이 지났을 때만 조건이 모두 맞는 견적과 되물을 글이 저절로 나간다. `openDate` 가 빈칸이면 켜도 나가지 않는다. 하루 20건, 한 달 300건, 한 손님 하루 한 번 |
| `auto_quote_address_enabled` | 런타임 플래그(위와 같은 곳) | false | `auto_quote_send_enabled` 가 나가는 중일 때만, 가격표에 없어 주소로 거리를 잰 견적도 저절로 나간다 |
| `quote_pay_enabled` | 런타임 플래그(위와 같은 곳) | false | `deposit_quote_enabled` 와 함께 켜져 있을 때만 손님 글에 결제 링크(`/quote#t=`)가 들어가고, 손님이 PayPal 로 내면 확인과 예약 등록이 저절로 된다. 끄면 새로 낼 수 없고, 이미 보낸 청구의 결과는 끈 뒤에도 웹훅과 5분마다 도는 작업이 마저 적는다. 켜기 전에 PayPal 웹훅이 `PAYMENT.CAPTURE.REFUNDED`, `PAYMENT.REFUND.PENDING`, `PAYMENT.REFUND.FAILED` 를 받는지 본다(환불이 나중에 실패하면 견적을 되돌린다) |
| `paypal_money_enabled` | 런타임 플래그(위와 같은 곳) | false | 전체 메뉴의 돈 갈래에 "PayPal 입금"(`/admin/paypal`)이 생긴다. 날짜, 이름, 금액, 수수료를 PayPal 에서 읽기만 하고 저장하지 않는다. PayPal 앱의 Transaction Search 를 먼저 켜야 한다(켠 뒤 길면 9시간) |

- 메일을 보내지 않고 돈을 움직이지 않는다. 보증금이 들어왔다고 누르면 `bookings/MANUAL-{견적 번호}-{n}` 을 날마다 하나씩 만든다(`balanceDueKRW`, `balancePaidKRW`, `balancePaidMethod`).
- 결제 링크의 규칙은 `api/_shared/quote-pay.js` 머리글. 금액은 견적 문서의 것만 쓰고, 견적 하나에 열린 PayPal 주문은 하나이고, 답을 모르는 동안 새 주문을 만들지 않는다. **PC Astra 필수 0과 시험 결제가 끝나기 전에는 켜지 않는다.**
- 링크로 낸 보증금을 돌려주는 단추는 아직 컨트롤에 없다. PayPal 화면에서 돌려준다. 돌려주면 웹훅이 견적에 적는다: 모두 돌려주면 견적과 그 예약(`status`, `adminStatus` = `cancelled`)과 손님 링크가 닫히고, 일부만 돌려주거나 현장에서 이미 받은 돈이 있으면 예약은 그대로 두고 알리기만 한다.
- 청구의 답을 여섯 시간 넘게 모르면 운영자에게 알리고(`lost`) 이레 동안 계속 물어본다. 그 사이 돈이 보이면 예약까지 저절로 끝나고, 이레가 지나면 안 낸 것으로 보아 손님 정보가 제때 지워진다.
- 두 스위치 가운데 하나만 꺼도 이미 보낸 링크에서 새로 낼 수 없다.
- 매출 화면에는 보증금만 잡힌다. 현장 잔금을 매출에 더하는 일은 받는 방법을 정한 뒤 함께 한다.
- 보증금이 안 들어온 견적은 여행 마지막 날과 마지막으로 만진 날 가운데 늦은 날부터 1개월 뒤 지운다(`privacy-retention-sweep.js`).

## 2026-12-29 추가 — 예약 손님 메신저 (`api/booking-chat.js`, `/messages`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `guest_messenger_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 예약한 손님의 예약 화면에 "메시지" 단추가 생기고 여행이 끝나고 7일까지 우리와 이야기한다. 담당자가 답하면 알림과 메일이 간다. 꺼져 있거나 못 읽으면 단추도 길도 없다 |
| `learned_answers_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 매뉴얼에 답이 없는 질문에, 관리 › 봇 가르치기에서 확인하고 저장한 답(`learned_answers`)이 그대로 나간다(채팅, 예약 손님 메신저, WhatsApp). 취소·사고·보험·건강·가격에는 쓰지 않는다. 끄거나 못 읽으면 바로 전처럼 담당자에게 넘어간다. 꺼져 있어도 미리 가르칠 수 있다 |
| `chat_ai_rest_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 홈 화면 채팅도 담당자가 답한 뒤 24시간 동안 AI 가 쉰다. 예약 손님 대화는 이 값과 상관없이 늘 그렇다 |

- 🔴 운영에서는 `guest_messenger_enabled` 를 켜도 `api/_shared/guest-messenger.js` 의 `MESSENGER_OPEN_DATE` 가 비어 있으면 열리지 않는다. 처리방침에 이 메신저가 적히고 그 시행일이 정해지면 그 날짜를 넣는다.
- 켜기 전 확인: 처리방침 시행일, 알림 열쇠(VAPID), 회사 메일 발송.

## 2026-12-25 추가 — 답장을 한국어로 먼저 보기 (`api/admin-reply-korean.js`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `reply_korean_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 메일·왓츠앱·채팅·문의 답장 화면에서 손님께 나갈 글의 한국어 전체 뜻이 먼저 보이고 외국어 글은 접힌다. 채팅은 손님 글도 한국어가 먼저다. 꺼져 있거나 못 읽으면 지금까지의 화면 그대로 |

- 번역은 저장하지 않는다. 화면을 닫으면 사라진다. 보내는 길은 그대로다(각 답장 화면의 저장·확인·보내기).
- 손님 글과 답장 글이 AI(번역)로 간다. 하루 상한은 `llm_guard/{날짜}_reply_korean` 에 따로 센다(`LLM_DAILY_CALL_LIMIT`, 기본 300). 넘으면 "한국어로 옮기지 못했어요" 라고 말하고 외국어 글은 그대로 보인다.
- 회사 메일과 왓츠앱으로 **받은** 글의 번역은 여기 없다(왓츠앱은 `external_inbox_translations`).

## 2026-12-25 추가 — 관리 첫 화면 '정할 것부터' (`src/pages/AdminGlance.tsx`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `control_glance_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 `/admin/ai-center` 가 "정할 것부터" 화면으로 열리고 아래 메뉴가 네 칸(오늘·예약·숫자·전체)이 된다. 꺼져 있거나 못 읽으면 지금까지의 화면 그대로 |

- 켜기 전에 미리 보기: `/admin/ai-center?view=glance`. 켠 뒤 지금까지의 화면: `/admin/ai-center?view=full` ("자세히 보기").
- 화면을 바꿀 뿐 자료를 고치지 않는다. 이 화면에서 밖으로 나가는 것은 "기사님 고르기 → 보내기" 하나이고, 달력의 배차 보내기와 같은 길(`/api/admin-update-booking`)을 쓴다.
- "나머지는 사이트가 알아서 하고 있어요" 는 `cron_heartbeat_enabled` 의 기록이 모두 정상일 때만 나온다. 기록을 켜지 않으면 "아직 켜지 않았어요" 라고 나온다.
- 끄는 법: 스위치를 끈다. 폰은 한 번 연 뒤부터(바로 다음 자료를 읽을 때) 지금까지의 화면으로 돌아간다.

## 2026-12-25 추가 — 신고된 글 먼저 숨기기 (`api/_shared/community-report-rule.js`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `community_report_autohide_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 신고된 커뮤니티 글·댓글을 바로 `hidden` 으로 바꾸고 신고를 닫는다. 운영자가 글을 숨기거나 두기로 하면 그 글의 열린 신고도 함께 닫힌다. 읽기 실패 시 꺼짐 |

- 지우지 않는다. 관리 › 커뮤니티의 "신고로 숨긴 글" 에서 되돌린다. 되돌리거나 승인한 글(`moderatedAt`)은 다시 신고돼도 숨기지 않는다.
- 24시간에 10건까지만 숨긴다. 넘거나 셀 수 없으면 숨기지 않고 신고를 열어 둔다.
- 끄면 그때부터 멈춘다. 이미 숨긴 글은 그대로 숨어 있으니 필요하면 하나씩 되돌린다.
- 후기 신고는 이 스위치와 상관없다. 신고되는 순간 이미 공개 목록에서 빠진다(`api/reviews.js`).

## 2026-12-25 추가 — 자동 작업 기록 (`api/_shared/cron-heartbeat.js`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `cron_heartbeat_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 정해진 시각에 도는 작업이 끝날 때마다 Firestore `cron_heartbeats/{작업}` 에 돈 시각, 잘 끝난 시각, 이어진 실패 수, 오늘 해낸 일의 수를 적는다. 꺼져 있으면 아무것도 적지 않는다 |

- 작업의 응답 본문(손님 메일 주소가 들 수 있음)은 저장하지 않는다. 기록이 실패하거나 2초를 넘기면 버리고 작업의 응답을 그대로 내보낸다.
- 작업을 더하거나 시각을 바꾸면 `vercel.json` 과 `api/_shared/cron-jobs.js` 를 함께 고친다(어긋나면 시험이 막는다).
- 끄는 법: 스위치를 끈다. 남은 기록은 작업마다 한 건뿐이라 지우지 않아도 된다.

## 2026-12-26 추가 — 손님 플랜 새 화면 (하루 안내)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `plan_day_guide_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 저장된 플랜(`/my-plans/{planId}`)이 한 화면씩 넘기는 하루 안내로 열리고, 지금의 긴 화면으로 가는 링크가 있다. 꺼져 있으면 `/api/plan-guide` 는 404 `NOT_OPEN` 이고 화면은 지금 그대로다. 미리보기 배포는 화면 확인용으로 늘 열려 있다 |

- 저장된 플랜과 PDF 는 바꾸지 않는다. 읽기 실패, 오류, 3초 넘는 답은 모두 꺼짐으로 본다. 답은 1분 동안 나눠 쓰므로 켜고 끈 것은 2분 안에 반영된다. 이미 연 화면은 새로 열어야 바뀐다.
- 내 컴퓨터에서 볼 때: `npm run dev` 화면 주소 뒤에 `?guide=1`(개발 서버에서만 된다).

## 2026-12-25 추가 — 배차 바로가기 (`/driver`)

| 플래그 | 종류 | 기본 | 설명 |
|---|---|---|---|
| `dispatch_app_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 초대한 구글 계정의 기사님이 `/driver` 에 로그인해 배차 알림을 받고 번호 없이 수락한다. 끄면 화면, 알림, 이미 보낸 알림의 링크가 모두 닫힌다. 카카오톡 링크는 그대로 |
| `partner_dispatch_enabled` | 런타임 플래그(어드민 조종석) | false | 위 플래그와 둘 다 켜면, 초대할 때 회사 이름을 적은 사장님이 자기 배차를 올린다. 끄면 올린 배차의 링크도 닫힌다. 켜기 전에 국토교통부 답변, 이용 약속, 개인정보 맡기는 문서 |

- 꺼진 채로 올린다. 꺼져 있는지는 `/driver` 가 "아직 열지 않았어요"를, `GET /api/driver-home` 이 404 `OFF` 를 주는지로 본다. 문제가 생기면 먼저 스위치를 끄고, 그래도 남으면 앞 배포로 되돌린다.
- 켜기 전에: 처리방침에 기사님 구글 계정(이메일, 이름)과 알림 항목 넣기, 진짜 갤럭시와 아이폰에서 로그인·알림 소리·바로가기 확인.

## 2026-12-23 추가 — 맛집·카페 지도 (`/food-map`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `food_map_enabled` | 런타임 플래그(어드민 조종석, 🌐Firestore `admin_config/runtime_flags`) | false | 켜면 `/food-map` 이 열리고 누구나 맛보기 집을 본다. 꺼져 있으면 `/api/food-map` 은 404. 미리보기 배포는 화면 확인용으로 늘 열려 있다 |

- 새 상품·새 결제 길이 없다. AI 플래너($9.90) 결제가 남기는 `users/{uid}/aiPlannerPurchases` 를 읽어 산 날부터 60일 동안 전체 목록을 연다. 환불되면 닫힌다. 무료 쿠폰 플랜은 지도를 열지 않는다.
- 🔴 유료 집은 Firestore `food_map_places` 에만 둔다(저장소가 공개). 넣기 = 운영자 PC 에서 `node scripts/import-food-map.mjs <저장소 밖의 목록.json>` 로 검사 → `--apply`. 맛보기 집과 id 가 같은 집은 받지 않는다(맛보기를 내리는 `live: false` 만 된다).
- 열어 둔 화면은 이용권이 끝날 때, 한국 날짜가 바뀔 때, 탭으로 돌아올 때, 5분마다 서버에 다시 묻는다. 묻는 동안에는 유료 목록과 판매 안내를 감추고, 날짜가 바뀌었으면 옛 집과 옛 수도 감춘다. 확인하지 못하면 모두 감추고 "다시 시도"를 보인다. 플래너 결제는 지도 조회를 기다리지 않는다.
- 보이는 집이 40곳이 되면 결제 화면에 "지도 포함" 안내가 저절로 붙는다. 확인한 지 45일이 넘은 집은 저절로 숨고, 수가 40 아래로 내려가면 안내도 내려간다.
- 켜는 순서: 목록 다시 확인(checkedAt) → 목록 넣기 → 플래그 켜기. 이용약관 제5조에 지도 60일이 있고, 일정 메일의 지도 안내는 플래그가 켜져 있고 이용권이 살아 있을 때만 붙는다.

## 2026-12-19 추가 — 운영자 알림 주 길 (텔레그램 → 디스코드, `api/_shared/notify.js`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `OPERATOR_ALERT_PRIMARY` | env (서버 전용, 🌐Vercel Production) | `telegram` | `discord` = 운영자 알림을 디스코드로만 보낸다(못 보내면 텔레그램 설정이 살아 있는 동안 텔레그램으로 대신). 없거나 다른 값이면 지금처럼 텔레그램. 되돌리기 = 값을 지우고 다시 배포 |
| `DISCORD_WEBHOOK_URL` | env 🔐Sensitive (서버 전용, 🌐Vercel Production, 운영자가 직접 붙여 넣기) | 없음 | 디스코드 채널 웹훅 주소. 넣으면 텔레그램 알림의 사본이 디스코드로도 간다. 🔴 **2026-12-27 0시(한국) 뒤**(처리방침의 디스코드 줄 시행) + 손님 정보를 거르는 이 코드가 **운영에 올라간 뒤**에만 넣는다 — 그 전 코드는 거르지 않은 글을 보낸다. 디스코드로 가는 것을 **완전히 멈추려면 이 값을 지우고** 다시 배포(주 길 값만 지우면 사본은 계속 간다) |
| `DISCORD_MIRROR_INQUIRY_ENABLED` | env | 꺼짐 | `true` = 텔레그램이 주 길일 때도 "문의가 왔다"는 한 줄을 디스코드로 보낸다(채팅·견적 문의). `OPERATOR_ALERT_PRIMARY=discord` 면 이 값과 상관없이 늘 보낸다 |

- 디스코드에는 손님 이름·연락처·이메일·주소·메모·사유·오류 원문이 안 간다. 남길 줄 목록 = `api/_shared/discord-safe-text.js`(목록에 없는 줄은 저절로 빠짐).
- 켜는 순서: 처리방침 시행 → `DISCORD_WEBHOOK_URL` → 다시 배포(둘 다 받으며 비교) → `OPERATOR_ALERT_PRIMARY=discord` → 다시 배포. 🔴 `TELEGRAM_*` 값을 먼저 지우지 말 것 — 결제 알림이 `skipped` 가 되어 PayPal 이 같은 일을 계속 다시 보낸다.
- Preview 는 두 길 모두 늘 막혀 있다(`preview-notification-policy.js`). Preview·Development 에 "빠졌다"며 넣지 말 것.

## 2026-10-13 추가 — LLM 공급자 전환 (Gemini → Claude, `api/_shared/llm/`)

| 키 | 종류 | 기본값(미설정) | 뜻 |
|---|---|---|---|
| `LLM_PROVIDER` | env | `gemini` | `claude` / `gemini` / `mock`. 역할별 덮어쓰기 `LLM_PROVIDER_MAIN`·`_BLOCK`·`_CHAT`·`_TRANSLATE`·`_CLASSIFIER`·`_QUICK`·`_COURSE`·`_MOOD`·`_CX`·`_AGENT`·`_CRON` |
| `ANTHROPIC_API_KEY` | env 🔐Sensitive | 없음 | `LLM_PROVIDER=claude` 일 때 필수. 없으면 해당 호출 500 CONFIG_ERROR |
| `CLAUDE_MODEL_PLANNER` | env | `claude-sonnet-5-5` | 일정 생성(main/block) 모델 |
| `CLAUDE_MODEL_DEFAULT` | env | `claude-haiku-5-5` | 그 외 전부. ⚠️ 장소 검색 묶음 번역의 속생각 끄기는 이름이 **정확히** `claude-haiku-5-5` 일 때만 켜진다 — 다른 값으로 바꾸면 외국어 검색 번역이 다시 8초를 넘어 로마자 대체로 떨어질 수 있다(로그 `[llm/claude] noThinking asked but …`) |
| `LLM_DAILY_CALL_LIMIT` | env | `300` | KST 일일 실호출 상한 — 장부 셋에 **각각** 적용(2026-12-09): 플래너 main·block = `llm_guard/{day}`, 장소 검색(검색어 한글 바꾸기 + 결과 번역) = `llm_guard/{day}_search`, 그 밖(무료 미리보기·채팅·번역 등) = `llm_guard/{day}_aux`. 초과 = 503 `LLM_DAILY_LIMIT`(검색은 번역 없이 로마자 대체 결과로 떨어짐 — 2026-12-11 한글 0 그물) |
| `LLM_KILL_SWITCH` | env | 꺼짐 | `1` = 모든 LLM 호출 즉시 503 `LLM_DISABLED` (재배포 필요) |
| `llm_kill_switch` | 런타임 플래그(어드민 조종석) | false | 위와 동일, **재배포 없이 즉시**. 어드민 → 런타임 플래그 패널 |
| `LLM_MAX_TOKENS_CAP` | env | `32000` | Claude `max_tokens` 상한 |
| `LLM_CRON_ALLOW` | env | 꺼짐 | `1` 일 때만 cron(weekly-quality) 이 AI 요약 호출. 기본 = 자동 실행 유료 호출 0 |
| `x-llm-mock: 1` | 요청 헤더(CI 전용) | — | admin-bypass 주문 / MOOD allowlist 통과 요청만 mock. `REAL_LLM=1` 수동 실행 시 헤더 `0` |

운영 전환 순서: ① Vercel 에 `ANTHROPIC_API_KEY`(Sensitive) 등록 → ② `LLM_PROVIDER=claude` 등록 → ③ 재배포 → ④ 모닝브리핑 "AI(LLM) 예상" 비용·`api_usage.service=claude` 확인. 롤백 = `LLM_PROVIDER=gemini`(또는 삭제) + 재배포.

## 2026-09-08 추가 — 회사 메일·WhatsApp 수신

`COMPANY_GMAIL_INBOX_ENABLED`, `WHATSAPP_INBOX_ENABLED`는 기본 OFF다. 회사 계정·인증·시작일·보관기간을 운영자가 **Vercel 대시보드**에서 직접 설정해야 한다. Preview/Development 수신은 코드에서 차단한다. 새 5분 Gmail 작업은 OFF에서 DB/외부 API 작업이 없고, WhatsApp은 서명 확인 뒤 지정 회사 번호의 명시적 업무 상담만 저장한다. 고객 답장·외부 AI·개인메일·실제 삭제·푸시는 켜지지 않는다. 설정키 전체와 보관/연결 확인 순서는 [수신 연결 실행안](COMPANY-INBOX-CONNECTION-2026-09-08.md)을 따른다. 실제 계정 수신 완료와 코드 준비를 구분한다.

추가 필수 값 `WHATSAPP_INBOX_PRIVACY_MODE=explicit_sessions_v1`도 **Vercel 서버 환경변수**다. 다른 값이나 미설정은 수신 준비 실패이며, 이전의 번호 일치만으로 저장하는 모드로 돌아가지 않는다. 새 `whatsapp_inbox_sessions` 컬렉션은 서버 관리자 전용이며 일반 클라이언트의 기존 기본 거부 규칙을 유지한다. `/api/admin-whatsapp-privacy`는 수신 OFF여도 올바른 WABA/전화번호/개인정보 모드가 준비되면 제외 연락처를 미리 설정할 수 있다. 이 준비 상태는 수신·AI 자동답장 활성화 증명이 아니다. [개인 대화 보호 계약](WHATSAPP-PRIVATE-CHAT-GUARD-2026-09-08.md)을 먼저 따른다.

2026-12-08: 새 끝점 `/api/admin-whatsapp-draft-suggest`(관리 화면 "AI 초안" 단추, 저장·발송 없음) — 새 환경변수 없음, 기존 답장 스위치가 켜져야 동작. 상담 세션 24시간. 켜는 순서는 [개인 대화 보호 계약](WHATSAPP-PRIVATE-CHAT-GUARD-2026-09-08.md) 12-08 절.

2026-12-23: 전화번호 대신 사용자 이름을 쓰는 WhatsApp 손님은 2026-12-27 0시(한국, 처리방침 시행일)부터 저절로 받는다. 새 값을 넣을 필요는 없다. 급히 멈출 때만 `WHATSAPP_INBOX_USERNAME_SENDERS=false`(Vercel 서버 환경변수) + 다시 배포.

2026-12-10: 새 끝점 `/api/admin-company-email-draft-suggest`(회사 메일 답장 칸 "AI 초안" 단추, 저장·발송 없음) + 새 **런타임 플래그** `email_ai_draft_enabled`(Firestore `admin_config/runtime_flags`, 관리 화면 토글, 기본 꺼짐, 읽기 실패·문서 없음 = 꺼짐, 캐시 없음). 기존 메일 답장 스위치(`COMPANY_GMAIL_REPLY_ENABLED` 등)도 켜져 있어야 동작한다. 🔴 처리방침 대기 개정 시행일(`src/pages/privacyVersions.ts`) 당일 한국 시간 0시부터 운영자가 켠다. 보내는 주소는 회사 Gmail 그대로다(새 env 없음). 켜는 순서는 [회사 메일 답장](COMPANY-EMAIL-REPLY-2026-09-09.md) 12-10 절.

## 2026-09-09 추가 — 받은함 보관 자동 정리

새 환경변수·키·권한 변경은 없다. 현재 Gmail·WhatsApp 수신은 기본 OFF이고 이번 작업에서 실제 고객 데이터 삭제는 실행하지 않았다. 일반 문의 v2 사본은 상담을 `ordinary_no_evidence`로 종료한 뒤 30일이 지나야 정리 후보가 된다. 수신 시점의 `expiresAtMs: 0`·`expiresAt: null`은 TTL 삭제 약속이 아니며, 새 수신은 기존 `*_RETENTION_DAYS`와 별도로 최대 30일 나이만 허용한다. 기존 값은 legacy 호환과 수신 신선도 제한용이고 legacy 문서를 자동 이관하지 않는다.

미발송 `draft`·`draft_only`·미시도 `approved` 초안만 최대 7일 정리한다. 이미 보낸 전송 이력은 7일이 지났다고 초안으로 취급하지 않는다. 진행 중 case, 증빙 보호 case, 재개 뒤 새 본문, 공급자 원본, 예약·결제·환불·고객 DB는 자동 삭제하지 않는다. 매시 23분 Production cron은 실제 시각·case revision을 다시 확인하므로 재개·보호·오류는 성공으로 표시하지 않고 검토 필요로 멈춘다.

관리자 받은함에는 `not_active`·`ok`·`delayed`·`attention`·`unknown` 요약만 보인다. 오류 코드·고객 본문은 노출하지 않으며, 늦게 보인 화면 응답이 현재 정리 성공을 보장하지 않는다. 초안 정리에 필요한 `external_inbox_reply_workflows(status ASC, createdAtMs ASC)` 복합 색인은 `firestore.indexes.json`에 선언돼 있다. main 반영 뒤 GitHub Actions가 배포하지만, 운영자는 Firestore Console에서 READY까지 확인한다. 상세 계약과 최종 테스트·배포 기록 칸은 [받은함 보관 운영 설명서](CONTROL-TOWER-RETENTION-2026-09-09.md)를 따른다.

## 2026-09-08 추가 — 사용액 기록과 알림 진단

새 환경변수는 없다. 기존 관리자 운영센터 요청에서 저장된 Gemini 추정 사용액과 기존 서버 알림 설정의 안전한 상태 값만 보여 준다. `configured`는 실제 발송·휴대폰 수신 증명이 아니고 기본 OFF를 켜지 않는다. 업체 실제 청구액·수신 메일·WhatsApp 자동 연동도 아니다. 세부 기준과 검증은 [작업 기록](OWNER-CONTROLLER-LIVE-OPERATIONS-2026-09-08.md)을 참고한다. 기존 환경변수는 계속 운영자가 **Vercel 대시보드**에서 직접 관리한다.

## 2026-09-07 추가 — 본인 기기 예약·문의 알림

| 키 | 기본값 | 자동으로 하는 일 | 자동으로 하지 않는 일 | 넣을 위치 |
|---|---|---|---|---|
| `OWNER_EVENT_PUSH_ENABLED` | OFF | 모든 필수 설정/본인 관리자/선택 기기 검증 뒤 5분마다 신규 예약과 아직 열린 신규문의 확인 | 과거 자료 소급 시작, 원본 수정, 전체 기기 발송, 메일·WhatsApp·비용 알림, 결과 불명 전송 재시도 | **Vercel → Production 환경변수** |
| `OWNER_NOTIFICATION_UID`, `OWNER_NOTIFICATION_SUBSCRIPTION_ID` | 없음(OFF) | 본인 계정의 확인한 휴대폰 구독 한 대에만 연결 | 기기 자동 선택·변경 | **Vercel → Production 환경변수** |
| `OWNER_NOTIFICATION_LANGUAGE` | 없음(OFF) | `ko`/`en`/`ja`/`zh` 중 선택한 고정 알림 문구 | 언어 추정 | **Vercel → Production 환경변수** |
| `OWNER_NOTIFICATION_RETENTION_DAYS` | 없음(OFF) | 1~90 정수. 정상 실행 때 만료 전송 장부를 최대 25건씩 정리. 꺼져 있거나 장애일 때도 한 시간마다 `owner-alert-retention-sweep` 이 정리 | 정각 삭제 보장, 암호화 제어 상태 자동 삭제 | **Vercel → Production 환경변수** |

이번에는 기본 OFF 코드와 일정만 연결했다. 환경변수 등록·실제 발송·실기기 수신 확인은 하지 않았다. OFF는 신규 worker의 SDK 초기화/DB 조회/푸시 발송 0회이며, 예약된 HTTP 함수 호출 자체가 0회라는 뜻은 아니다. Preview는 강제로 비활성이다. 활성화·보관·재개 계약과 기존 키 조건은 [전용 확인서](OWNER-NOTIFICATION-RUNBOOK-2026-09-07.md)를 먼저 확인한다.

## 2026-08-31 추가 — 고객문의 답변 워커

| 키 | 기본값 | 자동으로 하는 일 | 자동으로 하지 않는 일 | 넣을 위치 |
|---|---|---|---|---|
| `INQUIRY_RESPONSE_WORKER_ENABLED` | OFF | 새 견적 문의의 정책 초안 생성, 승인된 최종답변의 확실한 발송 전 실패만 제한 재시도 | 자동 접수 확인, 초안 검토·승인, 전화/WhatsApp 발송, 결과 불명 메일 재발송 | **Vercel → Production 환경변수** |
| `INQUIRY_RESPONSE_BATCH_SIZE` | `3` | 5분마다 각 문의 워커가 처리할 수 있는 수(1~5) 제한 | 제한 해제 | **Vercel → Production 환경변수** |
| `INQUIRY_RESPONSE_AUTO_ACK_ENABLED` | OFF | 공유 답변 워커가 OFF여도 로그인에서 확인된 이메일과 문의 이메일이 같고 아래 안전조건이 모두 맞는 새 문의만 접수 확인 | 비로그인·미확인 이메일, 초안 생성, 최종답변 재시도, 최종 견적·예약 확정·과거 문의 발송 | **Vercel → Production 환경변수** |
| `INQUIRY_RESPONSE_AUTO_ACK_NOT_BEFORE` | 없음(OFF) | 자동 접수 확인에만 적용하며 정확한 `YYYY-MM-DDTHH:mm:ss.sssZ` 이후 문의만 허용 | 초안·최종답변 워커 시작시각 제한, 날짜만 있거나 로컬시각인 값 추정 | **Vercel → Production 환경변수** |
| `INQUIRY_RESPONSE_AUTO_ACK_MAX_AGE_MINUTES` | 없음(OFF) | 접수 뒤 자동발송 허용 시간창(5~1440분, 권장 `30`) | 오래된 문의 뒤늦은 발송 | **Vercel → Production 환경변수** |
| `INQUIRY_RESPONSE_AUTO_ACK_DAILY_CAP` | 없음(OFF) | 하루 전체 상한(1~100, 권장 `20`)과 같은 이메일 하루 1회 | 상한 초과 자동발송 | **Vercel → Production 환경변수** |
| `inquiry_auto_ack_enabled` | OFF | 위 환경변수가 모두 정확할 때 마지막 발송 허가 | 환경변수 오류 우회 | **어드민 → 운영 토글** |

켜기 전 어드민 `/admin/claims`의 문의 탭에서 초안 만들기·수정·발송 확인 흐름을 먼저 점검한다.
메일 서버에 넘긴 뒤 결과가 불명확하면 자동 재발송하지 않고 운영자 확인 상태로 멈춘다.
자동 접수 확인만 켤 때는 `INQUIRY_RESPONSE_WORKER_ENABLED=false`를 유지한다. 순서는 `Vercel Production의 AUTO_ACK 4개 값과 공용 BATCH_SIZE 확인 → 배포 → GitHub Actions의 Deploy Firestore Indexes 성공(--wait로 Ready 확인) → 어드민 /admin/claims 문의 탭의 '문의 자동 접수확인' 운영 토글 ON`이다.
초안 생성·승인된 최종답변 재시도까지 별도로 운영하기로 결정한 경우에만 공유 답변 워커를 ON으로 바꾼다. `NOT_BEFORE`는 자동 접수 확인에만 적용되며 공유 답변 워커를 예약 활성화하지 않는다.
끄기는 같은 어드민 운영 토글을 먼저 OFF로 바꾸면 다음 5분 워커부터 자동 접수확인의 신규 발송과 자동 재시도가 함께 멈춘다.

---

## 🔴 레포 `.env` 로 판정하면 틀린다 — 실측으로 3건 반증됨

Vercel 환경변수는 **대시보드에만** 있고 레포엔 없다. `.env.test.local` 이 production pull
스냅샷이어도 전부가 아니다. 자동 감사가 이 방식으로 판정해 최소 3건을 틀렸다:

| 대상 | 자동 판정 | 실측 | 실측 방법 |
|---|---|---|---|
| `VITE_FEATURE_MOBILE_V2` | OFF (확신 높음) | ✅ **ON** | 모바일 375px prod → V2 홈("Hello, Traveler"·날씨칩·Smart Picks) 렌더 |
| `VITE_FEATURE_REFINED_UI` | OFF (확신 높음) | ✅ **ON** | prod DOM `<html class="dark refined">` (main.tsx:33 산물) |
| `AIRPORT_API_KEY` | **미설정 → 500 에러** | ✅ **등록됨·정상** | `GET /api/flight-status?flightId=KE001` → **200** `{ok:true,found:false}`. 500 안 남 |

---

## 조회 방법 (권장)

레포에 이미 있는 `scripts/check-vercel-envs.mjs` 패턴으로 Vercel API 를 부른다
(필요 env: `VERCEL_TOKEN` / `VERCEL_PROJECT_ID` / `VERCEL_TEAM_ID` — `.env.admin.local`).

```
GET https://api.vercel.com/v9/projects/{PROJECT}/env?teamId={TEAM}
```

⚠️ **값(value)은 암호화돼 돌아온다** — `decrypt=true` 를 붙여도 마찬가지.
즉 API 로 알 수 있는 건 **키 존재 여부 + 타겟(production/preview/development)** 까지고,
`"true"` 인지 `"false"` 인지는 **모른다.**

→ 최종 ON/OFF 판정은 **① Vercel 대시보드 눈으로 보기** 또는 **② prod 실물 프로브** 뿐이다.

---

## Vercel 등록 현황 (2026-07-25 실조회, 총 env 114개)

### ✅ production 타겟에 등록됨 (= "미설정" 아님)

프론트·백엔드 **쌍이 모두 등록**돼 있어 **비대칭(표시가≠청구가) 위험은 없음**:

| 기능 | 프론트 `VITE_FEATURE_*` | 백엔드 `FEATURE_*` | 타겟 |
|---|:--:|:--:|---|
| 쿠폰·v2 할인 `DISCOUNT_V2` | ✅ | ✅ | prod+preview+dev |
| 비회원 결제 `GUEST_ANON_AUTH` | ✅ | ✅ | prod+preview+dev |
| 도시간 이동 `TRANSFER_CHECKOUT` | ✅ | ✅ | prod+preview |
| 멀티데이 `MULTIDAY_CHECKOUT` | ✅ | ✅ | prod+preview |
| 시간제 투어 `TOUR_HOURLY` | ✅ | ✅ | prod+preview |
| 차터 경유지 `CHARTER_WAYPOINTS` | ✅ | ✅ | prod+preview |
| 활동 블록·가이드 | `ACTIVITY_GUIDE`·`PINNED_ACTIVITY_DAY` ✅ | `ACTIVITY_BLOCKS`·`PINNED_ACTIVITY_DAY` ✅ | prod+preview |

프론트 단독 플래그(백엔드 쌍 불필요) — 전부 production 등록됨:
`OWN_TOUR_UPSELL` · `TRANSIT_VS_CHARTER` · `MOBILE_V2`(ON 확인) · `REFINED_UI`(ON 확인) ·
`REAL_TOUR_RATINGS` · `RESUME_DIRTY_EXIT` · `TOUR_BOOKING_MINIMAL` · `CHARTER_CTA_REALROUTE`

### ⛔ production 에 없음 = 확실히 OFF

| 플래그 | 등록 상태 | 뜻 |
|---|---|---|
| `FEATURE_CART` / `VITE_FEATURE_CART` | **preview 에만** | 장바구니(1,385줄)는 **prod 에서 확실히 미노출**. 둘 다 preview 뿐이라 비대칭도 아님. 🔴**켜기 전 조건**: `docs/KNOWN-RISKS.md` §12(두 번 결제)를 먼저 고친다. 그리고 (2026-12-10 AI 허용 목록) 장바구니 결제는 편명·터미널을 memo 글로만 넘기고 `airport`·`dropoffLocation` 칸이 없다(`api/_shared/cart-capture.js`) → AI 확인 메일·바우처에서 빠진다. 켜기 전에 두 칸을 따로 넘기게 고친다 |
| `VITE_FEATURE_REVIEW_EDIT` | preview 에만 | 후기 수정 prod 미노출 |
| `FEATURE_CHARTER_HERO_PRICE` | prod 등록됐으나 **값이 빈 문자열** | `=== 'true'` 게이트라 사실상 OFF |

---

## 🔑 env 키 (플래그 아님)

| 키 | 실조회 결과 | 조치 |
|---|---|---|
| `AIRPORT_API_KEY` | ✅ dev+preview+prod 등록, **엔드포인트 200 정상** | 조치 불필요 (감사의 "500" 은 오진) |
| `TMAP_APP_KEY` · `TRANSIT_PROVIDER` | ✅ preview+prod | TMAP 전환 준비됨 — `TRANSIT_PROVIDER` 값 확인만 |
| `REVIEW_REQUEST_ENABLED` · `CONTENT_WORKER_ENABLED` · `OPS_WATCHDOG_ENABLED` | ✅ preview+prod 등록 | 값이 `true` 인지는 대시보드 확인 필요 |
| `PAYPAL_MODE` | ⚠️ dev+preview+prod 등록 — **코드가 안 읽는 유령 키** | 지우기. 결제 환경 스위치는 `PAYPAL_ENV` 하나뿐. 이 키 보고 샌드박스/라이브 바꾼다고 오해하면 사고 |
| `VISITKOREA_SERVICE_KEY` | ❌ 미등록 | 관광지 수집 크론이 매번 빈손 성공. 발급하거나 크론 내리기 |
| `DATA_GO_KR_SERVICE_KEY` | ❌ 미등록 | 코드가 안 읽는 유령 키 — `.env.example` 에서도 제거 |
| `POSTHOG_API_KEY` | ❌ 미등록 | 어드민 전환 퍼널·방문자 카드가 비어 있는 원인 |

---

## ⚠️ 켤 때의 3대 함정

1. **프론트·백엔드 쌍** — `VITE_FEATURE_X`(프론트) 와 `FEATURE_X`(백엔드) 는 **같은 값**이어야 한다.
   한쪽만 `true` 면 프론트는 허용하는데 백엔드가 거절(401)하거나 **표시가 ≠ 청구가**(돈버그).
   *현재 등록 기준으로는 모든 쌍이 대칭이다 — 값까지 같은지는 대시보드에서 확인할 것.*
2. **Redeploy 로는 안 반영됨** — `VITE_*` 는 빌드타임 변수. env 변경 후 **새 커밋 push** 필요 (#754 전례).
3. **켜기 전 실물 확인** — `?v2`, `?refined` 처럼 쿼리로 미리 볼 수 있는 것부터.

---

## 남은 확인 (운영자 5분 작업)

Vercel → Settings → Environment Variables → **Production** 에서 **값**만 눈으로 확인:

- [ ] `DISCOUNT_V2` 프론트·백 **값 일치**하나 (돈 문제 — 최우선)
- [ ] `TRANSFER` / `MULTIDAY` / `TOUR_HOURLY` 3종 프론트·백 값 일치 + true 인가
- [ ] `CHARTER_WAYPOINTS` 프론트·백 값 일치 (장거리 경유 청구 정확도)
- [ ] `GUEST_ANON_AUTH` 값 (비회원 결제 = 전환율 직결)
- [x] `OWN_TOUR_UPSELL` — **값 확인 불필요, 코드 리더 0 (2026-07-26 실측)**. `getMatchedOwnTours`
      (`src/data/tours.ts`)를 부르는 곳이 테스트뿐이고 업셀 UI 컴포넌트 자체가 없다. 켜든 끄든
      화면이 안 바뀐다 → **Vercel preview+production 에서 삭제 권장**(운영자 결정 대기).
- [ ] `TRANSIT_VS_CHARTER` 값 — 🔴 이건 **살아있다**(`src/pages/PlanDetailPage/lib/transitVsCharter.ts`
      가 `=== 'true'` 로 읽음). 위 항목과 묶어서 지우면 완성된 비교 카드가 사라진다.
- [ ] `PAYPAL_MODE` 삭제 — 2026-07-26 재확인: 코드 참조 여전히 0, dev+preview+production 등록됨.
