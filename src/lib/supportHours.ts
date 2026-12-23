/**
 * 상담 시간 짧은 문구 — 화면마다 따로 적지 않는다(운영자 2026-12-23: 평일 10~18시, 한국 시각).
 * 점심시간까지 적은 긴 문구는 locales `footer.hours`, 챗봇은 api/chat.js, 답장은 support-manual INFO-1.
 * 이 글들이 서로 어긋나면 tests/unit/support-hours-one-answer-20261223.test.ts 가 막는다.
 */
export const SUPPORT_HOURS_SHORT = {
  en: 'Weekdays 10am–6pm KST',
  ko: '평일 10~18시(한국 시각)',
  ja: '平日10~18時（韓国時間）',
  zh: '工作日10-18点（韩国时间）',
} as const;
