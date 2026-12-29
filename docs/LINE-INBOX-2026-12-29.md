# 라인(LINE) 문의 (2026-12-29)

라인 공식 계정으로 온 손님 글을 컨트롤의 문의함에 한국어 뜻과 함께 보여 주고, 폰 알림을 내고, 운영자가 눌러서 답하게 한다. **저절로 나가는 답은 없다.** 기본은 모두 꺼짐이다.

| 하는 일 | 파일 |
|---|---|
| 받기: 서명 확인, 저장, 취소와 차단 | `api/line-inbox-webhook.js`, `api/_shared/line-inbox.js` |
| 답장: 초안, 확인, 보내기 | `api/admin-line-reply.js`, `api/_shared/line-reply.js` |
| 화면 | `AdminExternalInbox.tsx`, `AdminCompanyEmailReply.tsx`, 알림 답장 `AlertReplySheet.tsx` |
| 알림 | 5분마다 `owner-notification-sweep.js`, 10분과 60분에 `inquiry-wait-reminder.js` |

## 켜는 차례
1. 처리방침에 라인을 적은 판을 7일 전에 알리고, 시행일을 `line-inbox.js` 의 `LINE_OPEN.date` 에 넣는다. 비어 있으면 아래 스위치를 켜도 저장하지 않는다. 시행일 전에 쓴 글은 그 뒤에 배달돼도 저장하지 않는다.
2. 운영 환경 값: `LINE_INBOX_CHANNEL_ID`, `LINE_INBOX_CHANNEL_SECRET`, `LINE_REPLY_ACCESS_TOKEN`. 값은 어디에도 적지 않는다.
3. 스위치: 받기 `LINE_INBOX_ENABLED=true`, 답장 `LINE_REPLY_ENABLED=true`. 따로 켤 수 있다.
4. 라인 개발자 콘솔의 Webhook URL 에 `/api/line-inbox-webhook` 을 넣고 확인 단추를 누른다. 관리 화면의 채팅(손으로 답하기)과 웹훅은 함께 켤 수 있다. 라인의 자동 응답 문구는 끈다.

## 알아 둘 것
- 답장 토큰은 1분 안에 한 번뿐이라 쓰지 않고 저장도 하지 않는다. 답장은 push 로 나가고, 한 달 무료 통 수에서 1통이 빠진다. 라인 앱에서 직접 쓴 답은 빠지지 않는다.
- 답할 수 있는 때는 그 글을 쓴 뒤 7일이다. 라인은 친구가 아닌 손님께 그 뒤로는 전하지 않으면서 "됐다"고 답한다. 우리를 차단한 손님도 같아서 화면이 보내기를 막는다.
- 끊기면 같은 번호(`X-Line-Retry-Key`)로 한 번만 더 묻는다. 두 번 가지 않는다. 그래도 모르면 "결과를 모름"이고 다시 보내지 않는다.
- 손님이 취소한 글은 우리 사본과 번역도 지운다. 증빙으로 보호한 상담만 남긴다. 단체방 글은 받지 않는다. 이름과 사진은 라인에 묻지 않는다.
- 운영자가 라인 앱에서 답하면 라인이 우리에게 알려 주지 않는다. 그 문의는 컨트롤에서 상담을 닫아야 기다림 알림이 멈춘다.
- 받기 스위치를 끄면 라인 글의 30일 정리도 멈춘다(왓츠앱과 같다). 오래 끌 때는 먼저 남은 글을 정리한다.
- 대만 손님께는 번체로 옮긴다(`replyKorean.ts` 의 `tw`).

미리보기(개발 서버만): `/admin/preview-ai-center?inbox=synthetic&line=on`. `line` 값은 `on`, `dispatch-off`, `expired`, `stopped`, `disabled`.

공식 자료(2026-12-29 읽음): developers.line.biz 의 Messaging API reference, Receive messages, Retry failed API requests, Messaging API pricing / lycbiz.jp/en/other(한국이 드는 "그 밖의 지역" 요금).
