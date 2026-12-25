/** 날짜 변경 알림의 시트 줄. 알림 모듈(notify → discord-safe-text)과 sheet-date-sync 가 서로 부르지 않게 글만 따로 둔다. */
export const SHEET_MANUAL_LINE = '⚠️ 시트 수동 갱신 필요';
/** 디스코드 거르개(discord-safe-text.js)가 글자 그대로일 때만 남긴다 → 변수를 섞지 말 것. */
export const SHEET_DATE_LINES = Object.freeze({
  updated: '✅ 시트의 투어날짜도 새 날짜로 고쳤어요.',
  memo: '⚠️ 시트 메모 칸에 적힌 날짜는 그대로예요. 직접 고쳐 주세요.',
  unknown: '⚠️ 시트를 확인해 주세요. 투어날짜가 고쳐졌는지 알 수 없어요.',
  not_found: '시트에 이 예약번호가 없어서 고치지 않았어요.',
  duplicate: '시트에 같은 예약번호가 여러 줄 있어서 고치지 않았어요.',
  date_differs: '시트에 적힌 날짜가 예약의 옛 날짜와 달라서 고치지 않았어요.',
  read_failed: '시트를 읽지 못해서 고치지 않았어요.',
  write_failed: '시트에 쓰지 못했어요.',
});
