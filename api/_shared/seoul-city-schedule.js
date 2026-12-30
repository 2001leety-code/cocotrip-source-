// 한국 시간 기준. 이용일이나 예약을 수정한 날이 아니라 처음 예약한 날로 구분한다.
export const SEOUL_CITY_9H_FROM_MS = Date.parse('2026-12-31T00:00:00+09:00');

export const SEOUL_CITY_DAY = {
  hours: 9,
  banpo: false,
  label: {
    ko: '9시간 · 광장시장까지 · 교통 상황에 따라 오후 6시쯤 복귀',
    en: '9 hours · Last stop at Gwangjang Market · Return at about 6 PM, depending on traffic',
    ja: '9時間 · 最後は広蔵市場 · 交通状況により前後しますが、18時ごろホテルに戻ります',
    zh: '9小时 · 最后一站为广藏市场 · 约18:00返回酒店，具体时间视路况而定',
  },
};

const PREVIOUS = {
  hours: 10.5,
  banpo: true,
  label: {
    ko: '10.5시간 · 반포한강공원까지 · 교통 상황에 따라 오후 7시 30분쯤 복귀',
    en: '10.5 hours · Last stop at Banpo Hangang Park · Return at about 7:30 PM, depending on traffic',
    ja: '10時間30分 · 最後は盤浦漢江公園 · 交通状況により前後しますが、19時30分ごろホテルに戻ります',
    zh: '10.5小时 · 最后一站为盘浦汉江公园 · 约19:30返回酒店，具体时间视路况而定',
  },
};

/** 배차표에서 상품 코드만 남은 예약은 투어로 추정한다. */
export function seoulCitySchedule(booking, estimate = false, fromMs = SEOUL_CITY_9H_FROM_MS) {
  if (!booking) return null;
  const product = booking.product || booking.productType;
  if (product && product !== 'charter_seoul_city') return null;
  const original = Array.isArray(booking.modifications) && booking.modifications
    .find((m) => typeof m?.changes?.memo?.from === 'string');
  const memo = original ? original.changes.memo.from : booking.memo;
  const fixed = booking.tourId === 'tour-seoul-city' || booking.slotBooking?.tourId === 'tour-seoul-city'
    || (typeof memo === 'string' && /^(?:✈ [^|]* \| )?Tour: Seoul City Full-Day Tour(?: \| |$)/.test(memo));
  const codeOnly = product === 'charter_seoul_city' && !memo && !booking.itineraryData?.wizard;
  if (!fixed && !(estimate && codeOnly)) return null;

  // QR 신청 시각은 pending_bookings.createdAt에만 남고, 확정 문서의 createdAt은 입금 확인 시각이다.
  const ref = /^CT-(\d{4})(\d{2})(\d{2})-/.exec(booking.bookingRef || booking.id || '');
  const at = booking.createdAt || booking.bookedAt;
  const seconds = at?.seconds || at?._seconds;
  const ms = typeof at?.toMillis === 'function' ? at.toMillis()
    : typeof at === 'string' ? Date.parse(at)
    : typeof seconds === 'number' ? seconds * 1000 : Number(at || NaN);
  const dayEnd = ref ? Date.parse(`${ref[1]}-${ref[2]}-${ref[3]}T23:59:59.999+09:00`) : NaN;
  return ms < fromMs || dayEnd < fromMs ? PREVIOUS : SEOUL_CITY_DAY;
}
