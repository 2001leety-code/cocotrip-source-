/**
 * 정해진 시각에 저절로 도는 작업의 이름표 (2026-12-25).
 *
 * `vercel.json` 의 crons 와 한 쌍이다. 작업을 더하거나 시각을 바꾸면 여기도 고친다 — 어긋나면
 * tests/unit/cron-heartbeat-20261225.test.ts 가 알려 준다.
 *
 *  label    = 관리 화면에 보일 이름.
 *  everyMin = 두 번 도는 사이가 가장 길 때 몇 분인가(하루 두 번이면 긴 쪽).
 *  work     = 응답 본문에서 '실제로 해낸 일' 의 수를 꺼낸다. 없으면 세지 않는다(확인만 하는 작업).
 */
const HOUR = 60;
const DAY = 24 * HOUR;

const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0);
const retried = (body) => count(body.succeeded);
const mailed = (body) => (body.dryRun === true ? 0 : count(body.sentCount));

export const CRON_JOB_INFO = Object.freeze({
  'processor-retry-sweep': { label: '예약 뒤처리 다시 하기', everyMin: 5, work: retried },
  'email-retry-sweep': { label: '손님 메일 다시 보내기', everyMin: 5, work: retried },
  'ai-planner-retry-sweep': { label: 'AI 일정 다시 만들기', everyMin: 5, work: retried },
  'inquiry-response-sweep': { label: '문의 접수와 답장 초안', everyMin: 5, work: (body) => count(body.drafted) + count(body.autoSent) },
  'dispatch-timeout-sweep': { label: '답 없는 기사 요청 닫기', everyMin: 5, work: (body) => count(body.result && body.result.swept) },
  'payment-settle-sweep': { label: '끊긴 결제 마저 끝내기', everyMin: 5, work: (body) => count(body.outcomes && body.outcomes.confirmed) },
  'refund-settle-sweep': { label: '안 끝난 환불 마저 끝내기', everyMin: 5, work: (body) => count(body.outcomes && body.outcomes.finished) },
  'guest-day-before': { label: '하루 전 손님 안내 메일', everyMin: 5, work: (body) => count(body.done && body.done.sent) },
  'guest-reply-mail': { label: '안 본 답장 메일로 알리기', everyMin: 5, work: (body) => count(body.done && body.done.sent) },
  'slot-pending-sweep': { label: '안 끝난 결제 자리 풀기', everyMin: 5, work: (body) => count(body.slotsSwept) },
  'plan-streaming-sweep': { label: '멈춘 AI 일정 찾기', everyMin: 5 },
  'owner-notification-sweep': { label: '폰 알림 보내기', everyMin: 5 },
  'owner-telegram-fallback': { label: '앱이 못 알린 일 텔레그램으로', everyMin: 5 },
  'inquiry-wait-reminder': { label: '답을 기다리는 문의 알림', everyMin: 5 }, // 밤에는 급한 문의만 본다
  'auto-quote-sweep': { label: '문의에서 견적 채우기', everyMin: 5, work: (body) => count(body.ready) },
  'company-gmail-inbox-sweep': { label: '회사 메일 가져오기', everyMin: 5 },
  'external-inbox-retention-sweep': { label: '기한 지난 메일 정리', everyMin: HOUR },
  'refund-reminder': { label: '무료 취소 기한 안내', everyMin: DAY, work: mailed },
  'review-request': { label: '후기 부탁 메일', everyMin: DAY, work: mailed },
  'preview-lead-recovery': { label: '미리보기 손님 안내 메일', everyMin: DAY, work: mailed },
  'auto-complete-rides': { label: '지난 운행 끝난 것으로 적기', everyMin: DAY, work: (body) => (body.dryRun === true ? 0 : count(body.completed)) },
  'dispatch-reminder': { label: '배차 빠진 것 알림', everyMin: 15 * HOUR },
  'morning-briefing': { label: '아침 요약', everyMin: DAY },
  'ops-watchdog': { label: '어제 결제 다시 셈하기', everyMin: DAY },
  'content-draft': { label: '맛집 글 초안', everyMin: DAY },
  'privacy-retention-sweep': { label: '기한 지난 손님 정보 정리', everyMin: DAY },
  'owner-alert-retention-sweep': { label: '기한 지난 알림 기록 정리', everyMin: HOUR },
  'weekly-quality-report': { label: '주간 품질 보고', everyMin: 7 * DAY },
  'intent-classifier-summary': { label: '수정 요청 분류 보고', everyMin: 7 * DAY },
  'scan-naver-rising': { label: '네이버 인기 검색 보기', everyMin: 7 * DAY },
  'scan-reddit-painpoints': { label: '해외 여행자 글 보기', everyMin: 7 * DAY },
  'scan-visitkorea-attractions': { label: '관광지 자료 받기', everyMin: 31 * DAY },
  'kpop-calendar-check': { label: '공연 목록 확인', everyMin: 31 * DAY },
});
