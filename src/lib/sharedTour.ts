// 다른 손님과 같이 타는 투어(tour.minPax 가 있는 투어 = 서울 나이트투어)의 손님 안내 — 한 곳에만 둔다.
// 운영자 결정 2026-12-23: 같이 타기, 최소 3명, 안 모이면 투어 이틀 전에 알리고 날짜 변경 또는 전액 환불.
// 숫자는 tours.ts minPax 에서 받는다(글에 박지 않는다). 상세 페이지·예약 창이 같이 쓴다.
import type { I18nString } from '@/data/tours';

type Lang = keyof I18nString;

export const isSharedTour = (tour: { minPax?: number }): boolean => (tour.minPax ?? 1) > 1;

export const sharedTourBadge = (min: number): I18nString => ({
  ko: `같이 타는 투어 · ${min}명부터 출발`,
  en: `Shared tour · runs with ${min} or more guests`,
  ja: `乗り合いツアー · ${min}名様から催行`,
  zh: `拼车游 · ${min}人起成团`,
});

/** 예약 전에 보여 주는 세 줄: 같이 타기와 최소 인원 · 안 모일 때 · 들르는 곳이 바뀔 수 있음. */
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
  {
    ko: '날씨, 교통, 현장 상황에 따라 들르는 곳과 순서가 바뀔 수 있습니다.',
    en: 'Stops and their order may change with the weather, traffic or conditions on the day.',
    ja: '天候、交通、当日の状況により、立ち寄り先や順番が変わることがあります。',
    zh: '景点和顺序可能因天气、交通或当天情况而调整。',
  },
];

export const pick = (text: I18nString, lang: string): string => text[lang as Lang] || text.en;
