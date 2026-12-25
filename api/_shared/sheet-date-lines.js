/** 날짜 변경 알림의 시트 줄. 알림 모듈(notify → discord-safe-text)과 sheet-date-sync 가 서로 부르지 않게 글만 따로 둔다. */
export const SHEET_MANUAL_LINE = '⚠️ 시트 수동 갱신 필요';
/** 바꿀 날짜가 적히는 줄의 이름표. "시트 투어날짜: 옛 날짜 → 지금 예약 날짜". 디스코드에는 숫자와 날짜뿐일 때만 남는다. */
export const SHEET_DATE_LABEL = '시트 투어날짜';
/** 디스코드 거르개(discord-safe-text.js)가 글자 그대로일 때만 남긴다 → 변수를 섞지 말 것. */
export const SHEET_DATE_LINES = Object.freeze({
  same: '✅ 시트의 투어날짜가 지금 예약 날짜와 같아요. 고치지 않으셔도 돼요.',
  fix: '시트에서 이 예약 줄의 투어날짜를 아래처럼 고쳐 주세요.',
  not_plain: '시트의 투어날짜 칸이 비었거나 다른 글이 함께 있어요. 아래 날짜에 맞게 고쳐 주세요.',
  not_found: '시트에 이 예약번호가 없어요. 직접 적은 줄이 있으면 아래 날짜로 고쳐 주세요.',
  duplicate: '시트에 같은 예약번호가 여러 줄 있어요. 모두 아래 날짜인지 봐 주세요.',
  read_failed: '시트를 읽지 못했어요. 아래 날짜로 적혀 있는지 직접 봐 주세요.',
  memo: '⚠️ 시트 메모 칸에도 날짜가 적혀 있어요. 함께 봐 주세요.',
  changed_again: '그 사이 날짜가 또 바뀌었어요. 시트에는 지금 예약 날짜를 적어 주세요.',
  booking_unread: '지금 예약 날짜를 읽지 못했어요. 예약 화면에서 날짜를 보고 시트를 고쳐 주세요.',
});
