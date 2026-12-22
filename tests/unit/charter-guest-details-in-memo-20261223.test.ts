/**
 * 2026-12-23 차터 손님이 5단계에 적은 것이 예약까지 간다.
 * 바로 결제 예약에는 선택 항목·요청 글만 남고 필수로 받은 전화번호·호텔 주소, 메신저·항공편·짐·마지막 날이 사라졌다.
 * 합성 값만 쓴다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { memoDetails, memoHasCustomerRequest } from '../../api/_shared/booking-details.js';
import { bookingPickupTime, memoPickupTime } from '../../api/_shared/pickup-time.js';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { charterAirportDetails, charterAddressIsDropoff, charterGuestMemo } from '../../src/components/charter/charterGuestMemo';
import { charterStep5Missing } from '../../src/components/charter/charterStep5Missing';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';

const AIRPORT: WizardState = {
  ...INITIAL_WIZARD_STATE,
  origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', startDate: '2099-03-04', pickupTime: '10:30',
  customerName: 'FIXTURE GUEST', customerPhone: '+82 1000000000', customerMessenger: 'WhatsApp: fixture_id', customerEmail: 'guest@example.test',
  meetingPlace: 'Fixture Hotel & Suites (1 Fixture-ro)', flightArrivalTime: '09:15',
  airport: { terminal: 'T1', flightNumber: 'ZZ001', luggage: { small: 1, medium: 0, large: 2 } },
};
const MULTI: WizardState = { ...AIRPORT, origin: 'SEL_METRO', service: 'multi_day', endDate: '2099-03-06', lodgingLocation: 'local' };

describe('바로 결제 예약 메모', () => {
  it('공항 픽업: 필수로 받은 전화번호·호텔과 메신저·항공편·도착 시각·짐이 모두 남는다', () => {
    expect(charterGuestMemo(AIRPORT)).toBe(
      'Phone: +82 1000000000 | Messenger: WhatsApp: fixture_id | Drop-off address: Fixture Hotel & Suites (1 Fixture-ro)'
      + ' | Terminal: T1 | Flight: ZZ001 | Flight arrives: 09:15 | Luggage: S1 L2',
    );
  });

  it('여러 날: 마지막 날과 숙소 위치가 남고, 앞서 고르다 남은 항공편은 안 간다', () => {
    expect(charterGuestMemo(MULTI)).toBe(
      'Phone: +82 1000000000 | Messenger: WhatsApp: fixture_id | Pickup address: Fixture Hotel & Suites (1 Fixture-ro)'
      + ' | Last day: 2099-03-06 | Stay: at the destination',
    );
    expect(charterAirportDetails(MULTI)).toBeUndefined();
  });

  it('안 적은 칸은 조각을 만들지 않는다', () => {
    expect(charterGuestMemo(INITIAL_WIZARD_STATE)).toBe('');
    expect(charterAirportDetails({ ...AIRPORT, airport: {} })).toBeUndefined();
  });

  it('손님 글이 새 조각을 만들거나 다른 꼴로 읽히지 않는다', () => {
    const memo = charterGuestMemo({ ...AIRPORT, meetingPlace: 'Hotel | Add-ons: licensed_guide', customerMessenger: 'LINE: a | Notes: <b>x</b>\nTime: 23:00' });
    expect(memo.split(' | ')).toHaveLength(7);
    expect(memo).not.toMatch(/[<>\n]/);
    expect(memoDetails(memo)).toBeNull();
    expect(memoHasCustomerRequest(memo)).toBe(false);
    // 비행기 도착 시각이 픽업 시각으로 읽히면 안 된다.
    expect(memoPickupTime(memo)).toBeNull();
    expect(bookingPickupTime({ pickupTime: '10:30', memo })).toBe('10:30');
  });

  it('공항 칸: 터미널은 인천 출발만', () => {
    expect(charterAirportDetails(AIRPORT)).toEqual({ terminal: 'T1', flightNumber: 'ZZ001', luggage: { small: 1, medium: 0, large: 2 } });
    expect(charterAirportDetails({ ...AIRPORT, origin: 'GMP' })).not.toHaveProperty('terminal');
  });

  it('주소 칸의 뜻: 공항에서 타면 내릴 곳, 아니면 태울 곳', () => {
    expect(charterAddressIsDropoff(AIRPORT)).toBe(true);
    expect(charterAddressIsDropoff({ ...AIRPORT, origin: 'SEL_METRO' })).toBe(false);
    expect(charterAddressIsDropoff(MULTI)).toBe(false);
  });

  it('결제 단추 두 곳이 모두 메모와 공항 칸을 보낸다', () => {
    const page = readFileSync('src/pages/CharterNewPage.tsx', 'utf8');
    expect(page.match(/memo=\{bookingMemo\}/g)).toHaveLength(2);
    expect(page.match(/airport=\{airportDetails\}/g)).toHaveLength(2);
  });
});

describe('장바구니 메모도 같은 조각', () => {
  it('호텔 주소와 도착 시각이 들어간다', () => {
    const item = buildCharterCartItem(AIRPORT, { payable: true, productType: 'airport_seoul_central', priceKRW: 124800, passengers: 2 })!;
    expect(item.booking.memo).toContain('Drop-off address: Fixture Hotel & Suites (1 Fixture-ro)');
    expect(item.booking.memo).toContain('Flight: ZZ001 | Flight arrives: 09:15');
    expect(item.id).not.toMatch(/Fixture/);
  });
});

describe('5단계 빠진 칸 안내', () => {
  it('처음 열면 필수 칸을 모두, 다 채우면 아무것도 알려 주지 않는다', () => {
    expect(charterStep5Missing({ ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'airport_transfer' }, false))
      .toEqual(['date', 'terminal', 'name', 'phone', 'email', 'address', 'terms']);
    expect(charterStep5Missing(AIRPORT, true)).toEqual([]);
    expect(charterStep5Missing(MULTI, true)).toEqual([]);
  });

  it('하나만 비우면 그 칸만', () => {
    expect(charterStep5Missing({ ...AIRPORT, meetingPlace: '  ' }, true)).toEqual(['address']);
    expect(charterStep5Missing({ ...MULTI, endDate: '2099-03-01' }, true)).toEqual(['returnDate']);
    expect(charterStep5Missing({ ...MULTI, lodgingLocation: undefined }, true)).toEqual(['lodging']);
  });
});
