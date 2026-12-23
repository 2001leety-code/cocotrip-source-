// 다른 손님과 같이 타는 투어(tour.minPax 가 있는 투어 = 서울 나이트투어)의 손님 안내 — 한 곳에만 둔다.
// 운영자 결정 2026-12-23: 같이 타기, 최소 3명, 안 모이면 투어 이틀 전에 알리고 날짜 변경 또는 전액 환불.
// 숫자는 tours.ts minPax 에서 받는다(글에 박지 않는다). 상세 페이지·예약 창이 같이 쓴다.
// 서버 정본 = api/_shared/shared-tour.js(시험이 숫자가 같은지 잠금). firebase 를 부르지 않는다.
import type { I18nString } from '@/data/tours';
import { hoursUntilDeparture } from '@/lib/bookingCutoff';
import { isMeetingPointProduct, MEETING_POINT_UI_TIME } from '@/lib/meetingPoint';

type Lang = keyof I18nString;

export const isSharedTour = (tour: { minPax?: number }): boolean => (tour.minPax ?? 1) > 1;

export const sharedTourBadge = (min: number): I18nString => ({
  ko: `같이 타는 투어 · ${min}명부터 출발`,
  en: `Shared tour · runs with ${min} or more guests`,
  ja: `乗り合いツアー · ${min}名様から催行`,
  zh: `拼车游 · ${min}人起成团`,
});

/** 최소 인원 = tours.ts 나이트투어 minPax(시험이 잠금). 투어 자료가 없는 화면(결제 버튼·날짜 바꾸기)이 쓴다. */
export const SHARED_TOUR_MIN = 3;
export const SHARED_TOUR_NEAR_HOURS = 48;

/** 집합 시각까지 이틀이 안 남은 날인가 — 이런 날은 서버가 이미 최소 인원이 모였다고 답한 날이거나 한 팀이 최소 인원 이상일 때만 받는다. */
export const isSharedTourNearDate = (productType: string | null | undefined, date: string, now: Date = new Date()): boolean =>
  isMeetingPointProduct(productType) && hoursUntilDeparture(date, MEETING_POINT_UI_TIME, MEETING_POINT_UI_TIME, now) < SHARED_TOUR_NEAR_HOURS;

/** 가까운 날의 예약 규칙 한 줄(2026-12-23 운영자 결정: 이미 모인 날, 또는 최소 인원 이상인 한 팀). */
const nearDateRule = (min: number): I18nString => ({
  ko: `투어까지 이틀(${SHARED_TOUR_NEAR_HOURS}시간)이 안 남은 날은 ${min}명 이상이 함께 예약하시거나, 이미 ${min}명 이상 예약된 날에만 예약하실 수 있습니다.`,
  en: `Less than two days (${SHARED_TOUR_NEAR_HOURS} hours) before the tour, you can book only for a party of ${min} or more, or on dates that already have ${min} or more guests.`,
  ja: `ツアーまで2日(${SHARED_TOUR_NEAR_HOURS}時間)を切った日は、${min}名様以上のグループでのご予約、またはすでに${min}名様以上のご予約がある日のみお申し込みいただけます。`,
  zh: `距离行程不足两天（${SHARED_TOUR_NEAR_HOURS}小时）时，仅接受${min}人及以上一起预订，或预订已有${min}人以上预订的日期。`,
});

/** 막힌 날을 고른 손님에게: 왜 안 되는지와 할 수 있는 일. */
export const sharedTourNearDateText = (min: number): I18nString => {
  const rule = nearDateRule(min);
  return {
    ko: `${rule.ko} 더 뒤의 날짜를 고르시거나 저희에게 문의해 주세요.`,
    en: `${rule.en} Please choose a later date or message us.`,
    ja: `${rule.ja} それより後の日付をお選びいただくか、お問い合わせください。`,
    zh: `${rule.zh}请选择更晚的日期，或联系我们。`,
  };
};

const CHECK_UNAVAILABLE: I18nString = {
  ko: '그 날짜에 몇 명이 예약했는지 지금 확인할 수 없습니다. 결제되거나 바뀐 것은 없습니다. 잠시 뒤 다시 시도하시거나 저희에게 문의해 주세요.',
  en: "We can't check how many guests have booked that date right now. Nothing has been charged or changed. Please try again in a moment or message us.",
  ja: 'その日のご予約人数を現在確認できません。お支払いや変更は行われていません。しばらくしてからもう一度お試しいただくか、お問い合わせください。',
  zh: '目前无法确认该日期的预订人数。没有扣款，也没有更改。请稍后再试，或联系我们。',
};

const CLOSED: I18nString = {
  ko: '그 날짜의 예약은 마감되었습니다. 더 뒤의 날짜를 고르시거나 저희에게 문의해 주세요.',
  en: 'Booking for that date is closed. Please choose a later date or message us.',
  ja: 'その日のご予約は締め切りました。それより後の日付をお選びいただくか、お問い合わせください。',
  zh: '该日期已停止预订。请选择更晚的日期，或联系我们。',
};

/** 서버가 같이 타는 투어의 날짜를 거절한 코드 → 손님 글(장바구니·날짜 바꾸기·결제 버튼). 다른 코드는 null. */
export const sharedTourRejectText = (code: unknown, lang: string): string | null => {
  if (code === 'SHARED_TOUR_NOT_ENOUGH') return pick(sharedTourNearDateText(SHARED_TOUR_MIN), lang);
  if (code === 'BOOKING_CLOSED') return pick(CLOSED, lang);
  return code === 'SHARED_TOUR_CHECK_UNAVAILABLE' ? pick(CHECK_UNAVAILABLE, lang) : null;
};

/** 예약 전에 보여 주는 네 줄: 같이 타기와 최소 인원 · 안 모일 때 · 가까운 날의 예약 · 들르는 곳이 바뀔 수 있음. */
export const sharedTourNotes = (min: number): I18nString[] => [
  {
    ko: `다른 손님과 같은 차를 타는 투어이고, 모두 합쳐 ${min}명이 모이면 출발합니다.`,
    en: `You share the van with other guests, and the tour runs once ${min} guests in total have booked.`,
    ja: `ほかのお客様と同じ車に乗るツアーで、合計${min}名様が集まると催行します。`,
    zh: `本行程与其他客人同乘一辆车，合计满${min}人即出发。`,
  },
  {
    ko: `${min}명이 모이지 않으면 투어 이틀 전에 알려 드리며, 날짜를 바꾸거나 전액 환불을 받으실 수 있습니다.`,
    en: `If fewer than ${min} guests have booked, we tell you two days before the tour, and you choose a new date or a full refund.`,
    ja: `${min}名様に満たない場合はツアーの2日前にお知らせし、日程の変更か全額返金をお選びいただけます。`,
    zh: `如未满${min}人，我们会在行程前两天通知您，您可以改期或获得全额退款。`,
  },
  nearDateRule(min),
  {
    ko: '날씨, 교통, 현장 상황에 따라 들르는 곳과 순서가 바뀔 수 있습니다.',
    en: 'Stops and their order may change with the weather, traffic or conditions on the day.',
    ja: '天候、交通、当日の状況により、立ち寄り先や順番が変わることがあります。',
    zh: '景点和顺序可能因天气、交通或当天情况而调整。',
  },
];

export const pick = (text: I18nString, lang: string): string => text[lang as Lang] || text.en;
