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

/** 배차표는 상품 코드만 있어도 시간을 추정한다. 손님과 기사에게 코스를 알릴 때는 같은 코드의 자유 전세차를 제외한다. */
export function seoulCitySchedule(booking, estimate = false) {
  const product = booking.product || booking.productType;
  if (product && product !== 'charter_seoul_city') return null;
  const original = Array.isArray(booking.modifications) && booking.modifications
    .find((m) => typeof m?.changes?.memo?.from === 'string');
  const memo = original ? original.changes.memo.from : booking.memo;
  const fixed = booking.tourId === 'tour-seoul-city' || booking.slotBooking?.tourId === 'tour-seoul-city'
    || (typeof memo === 'string' && /^(?:✈ [^|]* \| )?Tour: Seoul City Full-Day Tour(?: \| |$)/.test(memo));
  if (!fixed && !(estimate && product === 'charter_seoul_city')) return null;

  // QR 입금 확인은 신청보다 늦을 수 있다. charter-plan-perk-policy와 같이 신청 번호의 날짜도 확인한다.
  const ref = /^CT-(\d{4})(\d{2})(\d{2})-/.exec(booking.bookingRef || booking.id || '');
  const at = booking.createdAt || booking.bookedAt;
  const seconds = at?.seconds || at?._seconds;
  const ms = typeof at?.toMillis === 'function' ? at.toMillis()
    : typeof at === 'string' ? Date.parse(at)
    : typeof seconds === 'number' ? seconds * 1000 : Number(at || NaN);
  const requested = ref && Date.parse(`${ref[1]}-${ref[2]}-${ref[3]}T00:00:00+09:00`);
  return ms < SEOUL_CITY_9H_FROM_MS || (ref && requested < SEOUL_CITY_9H_FROM_MS) ? PREVIOUS : SEOUL_CITY_DAY;
}
