// 차량 예약 화면이 같이 쓰는 차종 값·문구. Step4(느리게 불러옴)·CharterWizard·CharterSeoInfo 가
// Step4 를 직접 불러오면 느리게 불러오는 덩어리가 깨지므로 따로 둔다.
import { calcVehicleCount } from '@/lib/luggageVehicle';
import type { VehicleType } from './types';

type Lang = 'ko' | 'en' | 'ja' | 'zh';

export function recommendVehicle(pax: number): VehicleType {
  if (pax <= 7)  return 'staria_9';
  if (pax <= 15) return 'sprinter';
  return 'bus';
}

/** 차를 고르는 칸이 없는 화면(플랜의 공항 안내·픽업 카드)이 인원과 짐으로 정하는 차 한 대.
 *  스타리아 두 대가 필요한 짐(8개부터)은 스프린터 한 대로 — 값도 스타리아 두 대와 같다. 그것도 넘으면 'bus' = 개별 견적. */
export function vehicleForGroup(pax: number, bags: number): VehicleType {
  const starias = calcVehicleCount(bags);
  const byPax = recommendVehicle(pax);
  if (byPax === 'bus' || starias > 2) return 'bus';
  return starias > 1 ? 'sprinter' : byPax;
}

// 손님이 탈 수 있는 인원 상한(운전자 좌석 제외). 차 좌석 수(max_pax)와 다르다.
export function vehiclePassengerCap(v: VehicleType): number {
  if (v === 'staria') return 6;
  if (v === 'staria_9') return 7;
  if (v === 'sprinter') return 15;
  return 45;
}

/** 고정 요금표(스타리아 값)에 곱하는 차종 배수 — 서버 packageVehicleKrw 와 같다. */
export const VEHICLE_MULTIPLIER: Record<string, number> = { staria: 1.0, staria_9: 1.0, sprinter: 2.0, bus: 3.0 };

// 버스 = 결제가 아니라 상담 신청 흐름. 4단계 안내·5단계 안내가 같은 글을 쓴다.
export const BUS_INQUIRY_NOTE: Record<Lang, string> = {
  ko: '버스는 인원·일정에 맞춰 따로 견적을 드립니다. 마지막 단계에서 상담 신청을 보내며, 지금은 결제되지 않습니다.',
  en: 'Buses are quoted individually for your party size and schedule. You send a consultation request in the last step; nothing is charged now.',
  ja: 'バスは人数・日程に合わせて個別にお見積りします。最後のステップで相談を送信します。この時点でお支払いは発生しません。',
  zh: '巴士按人数和行程单独报价。最后一步提交咨询申请，目前不会扣款。',
};

// 오른쪽 요약 머리글 — 버스는 금액이 안 나오므로 "견적이 나옵니다" 대신.
export const BUS_SUMMARY_HEAD: Record<Lang, string> = {
  ko: '개별 견적 · 상담 신청',
  en: 'Custom quote · Inquiry',
  ja: '個別お見積り・ご相談',
  zh: '单独报价 · 咨询申请',
};
