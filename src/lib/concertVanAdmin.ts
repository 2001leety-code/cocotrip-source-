/**
 * 공연 전용 밴을 운영자 화면에서 읽는 말. 줄은 기사 배차 글과 같은 함수에서 온다.
 * 귀가만 예약의 tourTime 은 공연 시작 시각(환불 기준)이라, 이름 없이 시각만 보이면 픽업으로 읽힌다.
 */
export { concertVanDriverLines } from '../../api/_shared/concert-van.js';

export const CONCERT_VAN_NAMES: Record<string, string> = {
  concert_van_return: '공연 전용 밴 (공연 뒤 귀가)',
  concert_van_roundtrip: '공연 전용 밴 (왕복)',
};

/** 다른 상품이면 빈 문자열. */
export const concertVanName = (productType?: string): string => CONCERT_VAN_NAMES[productType || ''] || '';
