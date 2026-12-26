# 자동 답장의 중앙 (2026-12-26)

손님 문의에 자동으로 답하는 일은 채널마다 따로 만들지 않는다. 판단, 스위치, 기록은 `api/_shared/auto-reply-center.js` 한 곳에 있고, 채널은 얇은 연결 파일만 가진다.

| 채널 | 연결 파일 | 스위치 (기본 꺼짐) | 여는 날 |
|---|---|---|---|
| WhatsApp | `whatsapp-auto-reply.js` | `whatsapp_auto_reply_enabled` | 2026-12-27 |
| 회사 메일 | `email-auto-reply.js` | `email_auto_reply_enabled` | 없음. 처리방침이 메일 자동 답장을 적고 시행된 날을 `AUTO_CHANNELS.email.openDate` 에 넣어야 열린다 |
| 인스타그램 쪽지 (cocotripkr) | `instagram-auto-reply.js`, `instagram-inbox.js`, `api/instagram-inbox-webhook.js` | `instagram_auto_reply_enabled` | 없음. 메일과 같다(`AUTO_CHANNELS.instagram.openDate`). 그날 전에는 쪽지를 저장하지도 않는다 |
| 사이트 견적 문의 (버스, 맞춤 투어) | `inquiry-auto-answer.js` | `inquiry_auto_answer_enabled` | 없음. 메일과 같다(`AUTO_CHANNELS.inquiry.openDate`) |

`auto_reply_paused` 를 켜면 모든 채널이 한꺼번에 멈춘다. 홈페이지 채팅은 전부터 있던 스위치를 쓴다(매뉴얼과 `composeChatReply` 는 같다).

## 답이 나가는 길
1. 연결 파일이 답해도 되는 글인지 가린다.
2. `decideAnswer`: AI 는 매뉴얼 번호만 고른다. 글은 매뉴얼 문장 그대로다. 건강·식사·종교, 연락처, 모르는 이름이 있는 글은 AI 에 보내지 않는다.
3. 보내기 직전에 스위치, 하루·한 달 한도, 사람이 답했는지를 다시 본다. 한 글에 한 번만 보내고, 결과를 모르면 다시 보내지 않는다.
4. `whatsapp_auto_replies/{받은 글 문서 번호}` 에 보낸 글과 한국어 전체 뜻을 남긴다. 관리 화면(상담함)이 한국어를 먼저 보여 준다. 손님 글과 함께 지운다.

## 메일에만 있는 것
- 매뉴얼이 물은 것에 모두 답하고 사람이 더 볼 것이 없을 때만 보낸다. "확인하고 답하겠다"는 글은 저절로 보내지 않는다. 광고나 남의 주소를 쓴 메일에도 나갈 수 있기 때문이다.
- 개인 메일 주소에서 우리에게만 온 첫 메일만 답한다. 회사 주소, 참조, 첨부, 인용, 답장, 자동 메일, 광고, 30분 지난 메일은 사람에게 간다.
- 보낸 이는 Gmail 이 직접 쓴 맨 위 `Authentication-Results` 의 `dmarc=pass` 로만 믿는다.
- 한 대화에 한 번, 한 주소에 24시간에 한 번. 답장에는 `Auto-Submitted: auto-replied` 를 붙인다(RFC 3834).
- 답이 나간 메일은 폰 알림이 오지 않는다. 나머지는 지금과 같다.

## 견적 문의에만 있는 것
- 메일을 따로 보내지 않는다. 접수 메일(`inquiry_auto_ack_enabled`) 한 통 안에 매뉴얼 답을 넣는다. 접수 메일의 한도와 다시 보내기 규칙이 그대로 적용된다.
- 가격, 예약, 취소·환불, 확인이 필요한 답은 넣지 않는다. "담당자가 읽고 답변드린다"는 말은 언제나 남는다.
- 플랜에서 온 차터 문의의 메모는 AI 가 읽지 않는다.
- 넣은 글과 한국어 뜻은 문의 문서의 `autoAnswer` 에 남고, 관리자 문의 화면의 접수 칸에 보인다.

## 인스타그램에만 있는 것
- 공식 Instagram API(Instagram Login)만 쓴다. 손님이 쓴 뒤 24시간 안에만 보낼 수 있고 한 글은 1,000바이트까지다. 길면 문장 단위로 나눠 4개까지 보내고, 더 길면 사람에게 넘긴다.
- 담당자가 인스타그램 앱에서 답하면 메아리(`is_echo`)로 알게 되어, 그 대화에서는 24시간 동안 답하지 않는다. 앱에 넣어 둔 자동 인사도 사람 답으로 보이니, 연결할 때 앱의 자동 인사는 끈다.
- 손님이 지운 쪽지는 우리 사본, 번역, 봇 답 기록도 지운다. 손님 이름은 받지 않는다(번호만).
- 환경변수: `INSTAGRAM_INBOX_ENABLED`, `_ACCOUNT_ID`, `_APP_SECRET`, `_VERIFY_TOKEN`, `_CAPTURE_START_AT`, `_RETENTION_DAYS`, 보내기는 `_SEND_ENABLED`, `_ACCESS_TOKEN`. 열쇠는 60일마다 새로 받아야 한다. 끊기면 답이 나가지 않고 알림이 온다.
- 아직 모르는 것: 우리 계정만 쓰는 앱이 심사(App Review) 없이 일반 손님에게 답할 수 있는지. Meta 문서끼리 말이 다르다. 연결한 뒤 시험 쪽지로 확인한다.

## 켜기 전에 (운영자 결정)
1. 처리방침에 메일 자동 답장을 적고 시행일을 정한다 → `openDate`.
2. 매뉴얼 `INFO-5` 의 "메일 답장은 직원이 읽고 씁니다"를 고친다(매뉴얼 PR).
3. 실제로 받은 메일의 `Authentication-Results` 모양을 눈으로 확인한다.
4. 스위치를 켠다.
