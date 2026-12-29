/**
 * 픽업·출발 시각 — 손님이 고른 시각을 "HH:MM"(24시간, 한국 시간) 한 꼴로만 읽는다 (2026-12-10).
 *
 * 읽는 곳(모두 이 파일 하나만 쓴다): booking-processor · PDF 바우처 · 기본 확인 메일 · 구글 지갑 ·
 * AI 확인 메일·바우처 글 · 기사 텔레그램·자동 배차 알림 · 날짜 변경 메일.
 * 시각이 없거나 꼴이 틀리면 null → 보여 주는 곳은 줄을 아예 만들지 않는다(지어내지 않는다).
 * 날짜와 섞지 않는다(Date 로 바꾸면 서버 UTC 때문에 9시간 밀린다) — 글자 그대로 둔다.
 */

/** "H:MM"·"HH:MM"(00:00~23:59)만 받아 "HH:MM" 으로. 24:00·12:60·"0900"·"09:00 "·글자 아닌 값 = null. */
export function hhmm(s) {
  if (typeof s !== 'string') return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

/**
 * memo 의 정해진 꼴 두 개에서만 시각을 꺼낸다(손님 글 칸은 꼴이 달라 지나가지 못한다).
 *  - 투어 예약창(TourBookingDialog): 맨 앞 'Tour: …' · '<n> pax' · '<XX> driver' 이고,
 *    슬롯 줄은 늘 맨 끝 조각 'Slot: <id> @ H:MM …' (손님 메모가 앞에 있어 맨 끝만 본다).
 *  - 플랜 카드(InlineBookingCard): 첫 조각 'Inline booking from plan …' 바로 다음 'Time: H:MM'
 *    (머리 찾기 = planCardHead — 장바구니 Notes·경로 칸처럼 손님 글 속에 꾸민 머리는 안 읽는다).
 * 슬롯 없는 투어는 memo 에 시각이 없다(TourBookingDialog 의 pickupTime="09:00" 은 마감 검사용 고정값이라 안 쓴다).
 * 투어 페이지가 출발 시각을 약속한 투어는 처리기가 refund-start-time.js promisedStart 로 채운다.
 */
/**
 * 플랜 카드 머리 조각의 자리. 진짜 플랜 카드 memo 는 머리가 늘 첫 조각이다(InlineBookingCard).
 * 처리기가 앞에 붙이는 공항 줄('✈ …') 바로 다음 둘째 조각까지만 인정, 그 밖은 -1.
 * 장바구니 /charter memo('Charter: … | Notes: <손님 글>')에 꾸민 머리를 막는다(2026-12-11 검토 꼭 3).
 * 옛 /charter(CharterPage)는 손님 메모를 'Notes: …' 로 보내 첫 조각이 손님 글이 되지 않는다(총괄 검사 꼭 A1).
 */
export function planCardHead(parts) {
  const isHead = (p) => typeof p === 'string' && p.startsWith('Inline booking from plan ');
  if (isHead(parts[0])) return 0;
  if (typeof parts[0] === 'string' && parts[0].startsWith('✈ ') && isHead(parts[1])) return 1;
  return -1;
}

/** 투어 예약창(TourBookingDialog)이 쓴 memo 인가 — 맨 앞 세 조각이 'Tour: …' · '<n> pax' · '<XX> driver'. */
export function isTourWindowMemo(memo) {
  const parts = typeof memo === 'string' ? memo.split(' | ') : [];
  return /^Tour: /.test(parts[0] || '') && /^\d{1,2} pax$/.test(parts[1] || '') && /^(EN|JA|ZH|KO) driver$/.test(parts[2] || '');
}

export function memoPickupTime(memo) {
  if (typeof memo !== 'string' || !memo) return null;
  const parts = memo.split(' | ');
  if (isTourWindowMemo(memo)) {
    const slot = /^Slot: \S+ @ (\d{1,2}:\d{2})(?=\s|$)/.exec(parts[parts.length - 1]);
    return slot ? hhmm(slot[1]) : null;
  }
  const head = planCardHead(parts);
  if (head < 0) return null;
  const time = /^Time: (\d{1,2}:\d{2})$/.exec(parts[head + 1] || '');
  return time ? hhmm(time[1]) : null;
}

/**
 * 예약(처리기 예약 객체 또는 bookings 문서)의 시각. 정해진 칸 먼저, 손님 글 옆 memo 는 맨 나중.
 *  1. pickupTime — 처리기가 정해 예약 객체·문서에 남긴 값. 글자면(빈 글자 포함) 여기서 끝:
 *     처리기가 정한 "시각 없음"('')을 뒤 단계(PDF·메일·지갑·AI·기사 글)가 손님 memo 로 뒤집지 못하게.
 *  2. tourTime — 수동 결제 확정 길(_shared/booking-confirm.js)이 문서에 쓰는 값
 *  3. itineraryData.wizard — /charter 마법사. 결제 요약 화면(CharterNewPage.tsx:318 — pickupTime 이 null·undefined 일 때만 startTime)과 똑같이:
 *     pickupTime 칸이 있으면 그것만(빈 글자·틀린 꼴 = 시각 없음), 칸이 아예 없을 때만 startTime.
 *     마법사가 있으면 memo 는 보지 않는다(/charter memo 의 손님 자유 메모는 2026-12-14 부터 "Notes: " 조각, 그 전 예약은 첫 조각).
 *  4. memo — 투어 슬롯 · 플랜 카드 꼴
 */
export function bookingPickupTime(b) {
  if (!b || typeof b !== 'object') return null;
  if (typeof b.pickupTime === 'string') return hhmm(b.pickupTime);
  const own = hhmm(b.tourTime);
  if (own) return own;
  const wizard = b.itineraryData && typeof b.itineraryData === 'object' ? b.itineraryData.wizard : null;
  if (wizard && typeof wizard === 'object') {
    return hhmm(wizard.pickupTime === undefined || wizard.pickupTime === null ? wizard.startTime : wizard.pickupTime);
  }
  return memoPickupTime(b.memo);
}
