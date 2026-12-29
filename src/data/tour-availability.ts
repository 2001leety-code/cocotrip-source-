// 투어 가용성 검사 (클라이언트 게이트).
// 운영 SSOT = Firestore tour_availability/{tourId}/dates/{YYYY-MM-DD} (fully_booked/blackout).
// 이 모듈은 Firestore 조회 실패·미등록 날짜의 기본 판정만 담당: 과거 날짜 + 정적 blackout.
//
// 2026-07-17: P2-A 시절 mock 만석 룰(토요일 전부 + 매월 25일 이후 = fully_booked)이
// TourBookingDialog 실예약 게이트에 그대로 물려 prod 예약을 차단하던 문제 제거.
// Firestore 는 "차단 추가"만 가능했고 이 mock 이 최종 거부권을 가져 운영자가 열 수 없었음.
// 날짜별 만석/휴무는 운영자가 admin(AdminTourAvailability)에서 Firestore 로 지정한다.

import pricingSpec from './pricing_spec.json';
import { getTourProductType } from './tours';
import { isClosedDay } from '../../api/_shared/closed-days.js';

export type AvailabilityCheck = {
  available: boolean;
  reason?: 'past' | 'fully_booked' | 'blackout' | 'closed' | 'season_ended';
};

const SCHEDULED_BLACKOUTS: Record<string, string[]> = {
  // 예시: 설/추석 등 정비일. 운영 정책에 맞춰 갱신.
  // 'tour-seoul-city': ['2026-09-30', '2026-10-01', '2026-10-02'],
};

// 계절 코스의 마지막 날 — 서버(api/_shared/course-season.js)와 같은 칸을 읽는다.
const COURSE_LAST_DATE: Record<string, string> = {
  'tour-winter-snow': pricingSpec.course_tour_prices['winter-snow'].last_date,
};

/**
 * 기본 가용성 검사 — 과거 날짜, 정적 blackout, 핵심 코스가 쉬는 날(api/_shared/closed-days.js)을 차단한다.
 * 만석(fully_booked)·운영 휴무는 Firestore(tour_availability)가 결정하며
 * 호출처(TourBookingDialog.isDateBlocked)가 Firestore 우선으로 결합한다.
 * @param tourId  Tour ID (예: 'tour-seoul-city')
 * @param dateISO YYYY-MM-DD
 */
export function checkAvailability(tourId: string, dateISO: string): AvailabilityCheck {
  if (!dateISO) return { available: true };

  const target = new Date(dateISO + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // 1. 과거 날짜
  if (target.getTime() < today.getTime()) {
    return { available: false, reason: 'past' };
  }

  // 2. 정비일 (정적)
  const blackouts = SCHEDULED_BLACKOUTS[tourId] || [];
  if (blackouts.includes(dateISO)) {
    return { available: false, reason: 'blackout' };
  }

  // 3. 계절 코스가 끝난 뒤
  if (COURSE_LAST_DATE[tourId] && dateISO > COURSE_LAST_DATE[tourId]) {
    return { available: false, reason: 'season_ended' };
  }

  // 4. 핵심 코스가 쉬는 날 — 서버(createPaypalOrder·modifyBooking)와 같은 표
  //    오두산만 쉬는 날은 고를 수 있다: 예약창이 다른 길로 가도 되는지 묻고, 동의해야 다음으로 간다.
  if (isClosedDay(getTourProductType(tourId), dateISO, { swapAgreed: true })) {
    return { available: false, reason: 'closed' };
  }

  return { available: true };
}

export const REASON_LABELS: Record<NonNullable<AvailabilityCheck['reason']>, Record<'ko' | 'en' | 'ja' | 'zh', string>> = {
  past: {
    ko: '과거 날짜는 선택할 수 없습니다.',
    en: 'Past dates are not selectable.',
    ja: '過去の日付は選択できません。',
    zh: '不能选择过去的日期。',
  },
  fully_booked: {
    ko: '선택한 날짜는 예약이 마감되었습니다. 다른 날짜를 선택하세요.',
    en: 'This date is fully booked. Please pick another date.',
    ja: '選択した日付は予約満了です。他の日付をお選びください。',
    zh: '所选日期已满，请选择其他日期。',
  },
  blackout: {
    ko: '운영 정비로 휴업입니다.',
    en: 'Closed for scheduled maintenance.',
    ja: '定期メンテナンスのため休業。',
    zh: '因定期维护停业。',
  },
  closed: {
    ko: '이 날은 투어의 주요 장소가 쉽니다. 다른 날짜를 선택하세요.',
    en: 'The main stops of this tour are closed on this date. Please pick another date.',
    ja: 'この日はツアーの主な見学場所が休みです。他の日付をお選びください。',
    zh: '当天该行程的主要景点休息，请选择其他日期。',
  },
  season_ended: {
    ko: '이 투어는 이 날짜에 운행하지 않습니다. 운행 기간이 끝난 뒤입니다. 더 이른 날짜를 선택하세요.',
    en: 'This seasonal tour has ended by this date. Please pick an earlier date.',
    ja: 'この日は季節限定ツアーの運行期間が終わっています。もっと早い日付をお選びください。',
    zh: '该季节性行程在此日期前已结束，请选择更早的日期。',
  },
};
