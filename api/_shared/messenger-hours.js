/**
 * 예약 손님 메신저에서만 쓰는 답하는 시간: 매일 9:00~21:00, 한국 시각 (운영자 2026-12-29 "매일 9시~21시로", "메신저만 바꿔").
 * 사이트, 첫 화면 채팅, WhatsApp, 메일은 평일 10~18시 그대로다(src/lib/supportHours.ts, 매뉴얼 INFO-1). 그 글들을 여기서 바꾸지 않는다.
 *
 * AI 의 답은 모든 채널이 같은 매뉴얼 문장으로 만든다. 그대로 나가면 메신저 위쪽 줄과 답이 다른 시간을 말하므로,
 * api/chat.js 가 메신저 대화의 답에만 withMessengerHours 를 거친다. 새 매뉴얼 문장이 다른 꼴로 시간을 말하면 guest-messenger-hours 시험이 막는다.
 * 화면(src/pages/bookingChatCopy.ts)도 이 파일을 읽는다: 서버 전용 모듈을 import 하지 않는다.
 */
const FROM = '9:00';
const TO = '21:00';

/** 화면 위쪽 "지금 누가 답하는지" 아래 한 줄. */
export const MESSENGER_HOURS = {
  ko: `매일 ${FROM}~${TO}, 한국 시각`,
  en: `Every day ${FROM} to ${TO}, Korea time`,
  ja: `毎日${FROM}～${TO}（韓国時間）`,
  zh: `每天${FROM}至${TO}（韩国时间）`,
};
/** "언제 답을 받을 수 있나요?"(INFO-1)의 답. 점심시간, 주말, 첫 화면 채팅 이야기는 메신저에 맞지 않아 통째로 바꾼다. */
const WHEN_WE_REPLY = {
  ko: `담당자는 한국 시각 매일 ${FROM}~${TO}에 여기에서 답해 드립니다.`,
  en: `Our team replies here every day, ${FROM} to ${TO} Korea time.`,
  ja: `担当者は毎日${FROM}～${TO}（韓国時間）に、こちらでお返事します。`,
  zh: `工作人员每天${FROM}至${TO}（韩国时间）在这里回复。`,
};
const SITE_HOURS = [
  [/평일 10:00~18:00/g, `매일 ${FROM}~${TO}`],
  [/on weekdays,? (?:from )?10:00 to 18:00/g, `every day, ${FROM} to ${TO}`],
  [/平日10:00～18:00/g, `毎日${FROM}～${TO}`],
  [/工作日10:00至18:00/g, `每天${FROM}至${TO}`],
];

/**
 * 손님께 나갈 글의 "평일 10~18시"를 메신저의 시간으로.
 * @param {string} text
 * @param {Array<{ id: string }>} [entries] 매뉴얼(loadChatEntries). INFO-1 의 지금 글을 여기서 찾는다.
 */
export function withMessengerHours(text, entries = []) {
  let out = String(text || '');
  const info = entries.find(entry => entry.id === 'INFO-1');
  if (info) for (const language of Object.keys(WHEN_WE_REPLY)) if (info[language]) out = out.split(info[language]).join(WHEN_WE_REPLY[language]);
  return SITE_HOURS.reduce((said, [from, to]) => said.replace(from, to), out);
}
