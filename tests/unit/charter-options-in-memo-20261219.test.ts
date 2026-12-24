/**
 * 2026-12-19 전세에서 돈을 낸 선택 항목(가이드 30만·이름 팻말 2만·카시트 2만)이 예약 메모에 남는다.
 * 서버는 options 를 값 계산에만 쓰고 저장하지 않으므로, 메모가 운영자에게 닿는 유일한 길이다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { memoHasCustomerRequest } from '../../api/_shared/booking-details.js';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { reviewMemo } from '../../src/lib/bookingTravelLabel';
import { charterAddOnMemo } from '../../src/lib/charterExtras';

const STATE = {
  service: 'airport_transfer', origin: 'ICN', destinationKey: 'seoul-central', startDate: '2027-03-04', passengers: 2, vehicle: 'staria',
  pickupTime: '10:30', notes: '유모차 1대', airport: { terminal: 'T1', flightNumber: 'KE123' },
};
const PAY = { payable: true, productType: 'airport_seoul_central', priceKRW: 124800, passengers: 2 };
const item = (options: object) => buildCharterCartItem({ ...STATE, options } as never, PAY as never)!;

describe('전세 선택 항목 → 예약 메모', () => {
  it('고른 것만, 참일 때만 적는다', () => {
    expect(charterAddOnMemo({ licensedGuide: true, airportPicket: true, childSeat: true, night: true })).toBe('Add-ons: licensed_guide, airport_picket, child_seat');
    expect(charterAddOnMemo({ airportPicket: true })).toBe('Add-ons: airport_picket');
    for (const none of [null, undefined, {}, { night: true }, { airportPicket: 'yes' }]) expect(charterAddOnMemo(none as never)).toBe('');
  });

  it('장바구니 메모에 남고, 아무것도 안 고르면 메모가 전과 같다', () => {
    expect(item({ airportPicket: true, childSeat: true }).booking.memo).toContain(' | Terminal: T1 | Add-ons: airport_picket, child_seat | Flight: KE123 | Notes: ');
    expect(item({ night: true }).booking.memo).toBe('Charter: ICN → seoul-central | 2 pax | Vehicle: staria | Date: 2027-03-04 | Terminal: T1 | Flight: KE123 | Notes: 유모차 1대');
  });

  it('확인 메일은 "요청 받음" 줄을 내고, 장바구니 화면에는 코드 이름이 안 보인다', () => {
    const { booking, displayName } = item({ airportPicket: true });
    expect(memoHasCustomerRequest(booking.memo)).toBe(true);
    expect(reviewMemo(booking, displayName)).toBe('Flight: KE123 | Notes: 유모차 1대');
    const bare = buildCharterCartItem({ ...STATE, notes: '', airport: { terminal: 'T1' }, options: { airportPicket: true } } as never, PAY as never)!;
    expect(reviewMemo(bare.booking, bare.displayName)).toBe('');
  });

  it('바로 결제 메모도 같은 함수로 맨 앞에 붙인다', () => {
    expect(readFileSync('src/pages/CharterNewPage.tsx', 'utf8')).toMatch(/const bookingMemo = \[charterAddOnMemo\(state\.options\), charterGuestMemo\(state\), charterStopsMemo\(state\), state\.notes/);
  });
});
