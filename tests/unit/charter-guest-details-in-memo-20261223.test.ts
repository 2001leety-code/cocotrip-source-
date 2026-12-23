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
import { charterDraft } from '../../src/components/charter/charterSnapshotContent';
import { charterStep5Missing } from '../../src/components/charter/charterStep5Missing';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';

const AIRPORT: WizardState = {
  ...INITIAL_WIZARD_STATE,
  origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', startDate: '2099-03-04', pickupTime: '10:30',
  customerName: 'FIXTURE GUEST', customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerPhone: '+82 1000000000', customerMessenger: 'WhatsApp: fixture_id', customerEmail: 'guest@example.test',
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

  it('긴 편명(두 편)은 잘리지 않고 메모에 그대로 남고, 짧은 편명만 받는 공항 칸에는 안 넣는다', () => {
    const state = { ...AIRPORT, airport: { terminal: 'T1' as const, flightNumber: 'ZZ001 / ZZ1002 connecting' } };
    expect(charterGuestMemo(state)).toContain(' | Flight: ZZ001 / ZZ1002 connecting | ');
    expect(charterAirportDetails(state)).toEqual({ terminal: 'T1' });
  });

  it.each(['ICN', 'GMP', 'PUS', 'CJU', 'TAE'])('%s: 두 편을 적고 짐·터미널이 없어도 편명이 메모에 남는다', (origin) => {
    for (const flightNumber of ['KE5760, OZ521', 'KE5760、OZ521', 'ZZ001']) {
      for (const luggage of [undefined, { small: 0, medium: 0, large: 0 }]) {
        const state = { ...AIRPORT, origin, flightArrivalTime: '', airport: { flightNumber, luggage } };
        expect(charterGuestMemo(state)).toContain(` | Flight: ${flightNumber}`);
      }
    }
    // 공항 칸은 여전히 짧은 편명만
    expect(charterAirportDetails({ ...AIRPORT, origin, airport: { flightNumber: 'KE5760, OZ521' } })).toBeUndefined();
  });

  it('도착 시각을 적은 뒤 다른 비행기로 바꾸고 확인하지 않았으면 메모가 그렇다고 알린다', () => {
    const memo = (flightArrivalFor: string | undefined) => charterGuestMemo({ ...AIRPORT, flightArrivalFor });
    expect(memo('ZZ002')).toContain(' | Flight: ZZ001 | Flight arrives: 09:15 (entered before the flight number changed) | ');
    for (const same of ['ZZ001', 'zz 1', undefined, '']) expect(memo(same)).toContain(' | Flight arrives: 09:15 | ');
  });

  it('지도 링크만 붙인 주소는 빠졌다고 적는다', () => {
    const memo = charterGuestMemo({ ...AIRPORT, meetingPlace: 'https://maps.example.test/abc' });
    expect(memo).toContain('address: (map link only, ask the guest for the address)');
    expect(memo).not.toContain('maps.example');
  });

  it('여러 편을 적은 긴 편명도 가운데서 잘리지 않는다', () => {
    const flightNumber = Array.from({ length: 12 }, (_, i) => `ZZ${1000 + i}`).join(', ');
    expect(charterGuestMemo({ ...AIRPORT, airport: { flightNumber } })).toContain(` | Flight: ${flightNumber}`);
  });

  it('아주 긴 값: 칸마다 끝이 잘릴 뿐 뒤 조각이 사라지지 않는다', () => {
    const memo = charterGuestMemo({ ...AIRPORT, meetingPlace: 'H'.repeat(3000), customerMessenger: 'M'.repeat(3000) });
    expect(memo.split(' | ')).toHaveLength(7);
    expect(memo).toContain(' | Flight: ZZ001 | Flight arrives: 09:15 | Luggage: S1 L2');
    expect(memo.length).toBeLessThan(1000);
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

describe('WhatsApp 견적 글', () => {
  // 이 글은 링크 주소에 실린다 — 손님이 보내지 않아도 누르는 순간 넘어가므로 손님이 적은 글은 넣지 않는다.
  it('이름·전화·주소·편명·메모는 싣지 않고 산 선택 항목은 싣는다', () => {
    const page = readFileSync('src/pages/CharterNewPage.tsx', 'utf8');
    const start = page.indexOf('const waText');
    const text = page.slice(start, page.indexOf('const waUrl', start));
    expect(start).toBeGreaterThan(0);
    expect(text).toContain('charterAddOnMemo(state.options)');
    expect(text).not.toMatch(/state\.(meetingPlace|customer\w*|notes|originCustom|originAddress|originName|destinationCustom|lodgingCustom)|flightNumber/);
    // 직접 적은 출발지·목적지는 지역 이름만 꺼내는 함수를 거친다.
    expect(text).toContain('quotePlace(charterPickupPlace(state), state.origin)');
    expect(text).toContain('quotePlace(charterDropoffPlace(state), state.destinationKey)');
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

describe('이어하기 저장본', () => {
  it('비행기 도착 시각도 남기지 않는다(같은 기기의 다음 손님에게 보인다)', () => {
    const kept = JSON.stringify(charterDraft(AIRPORT, null, 5).state);
    expect(JSON.stringify(charterDraft({ ...AIRPORT, flightArrivalFor: 'ZZ777' }, null, 5))).not.toContain('ZZ777');
    expect(kept).not.toMatch(/09:15|ZZ001|Fixture|1000000000/);
    expect(kept).toContain('seoul-central');
  });
});

describe('저장본의 터미널', () => {
  it('손님이 고른 터미널은 남기고, 조회가 고른 터미널은 편명과 함께 뺀다', () => {
    const picked = { ...AIRPORT, airport: { flightNumber: 'ZZ001', terminal: 'T2' as const } };
    expect(charterDraft(picked, null, 5).state.airport?.terminal).toBe('T2');
    expect(charterDraft({ ...picked, airport: { ...picked.airport, terminalLookedUp: true } }, null, 5).state.airport?.terminal).toBeUndefined();
    // 조회했지만 손님이 고른 것
    expect(charterDraft({ ...picked, airport: { ...picked.airport, arrival: { lookedUp: true, terminal: 'T1' } } }, null, 5).state.airport?.terminal).toBe('T2');
    // 누가 골랐는지 모르는 옛 저장본
    expect(charterDraft({ ...picked, airport: { ...picked.airport, arrival: { lookedUp: true } } }, null, 5).state.airport?.terminal).toBeUndefined();
  });
});

describe('옛 저장본의 픽업 시각', () => {
  it('startTime 에만 있으면 결제 단추가 읽는 칸으로 옮기고, 둘 다 있으면 픽업 시각을 따른다', () => {
    const old = { ...AIRPORT, pickupTime: undefined, startTime: '19:30' };
    expect(charterDraft(old, null, 5).state).toMatchObject({ pickupTime: '19:30', options: { night: true } });
    expect(charterDraft({ ...old, pickupTime: '10:30' }, null, 5).state.pickupTime).toBe('10:30');
    expect(charterDraft(old, null, 5).state.startTime).toBeUndefined();
  });
});

describe('옛 저장본의 직접 적은 숙소', () => {
  it('글이 빠지므로 숙소 위치를 다시 고르게 한다', () => {
    const old = { ...MULTI, lodgingLocation: 'custom' as const, lodgingCustom: 'Fixture Hotel' };
    const kept = charterDraft(old, null, 5).state;
    expect(kept.lodgingLocation).toBeUndefined();
    expect(charterStep5Missing({ ...MULTI, lodgingLocation: kept.lodgingLocation }, true)).toEqual(['lodging']);
    expect(charterDraft(MULTI, null, 5).state.lodgingLocation).toBe('local');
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
    // 가입 프로필의 합친 이름만 있고 화면의 성·이름 칸은 빈 경우
    expect(charterStep5Missing({ ...AIRPORT, customerLastName: undefined, customerFirstName: undefined }, true)).toEqual(['name']);
    expect(charterStep5Missing({ ...AIRPORT, customerFirstName: ' ' }, true)).toEqual(['name']);
    // 단추(CharterWizard)와 같은 잣대 — 모양이 틀린 이메일이면 단추만 막히고 이유가 안 보이면 안 된다.
    expect(charterStep5Missing({ ...AIRPORT, customerEmail: 'guest@' }, true)).toEqual(['email']);
    expect(charterStep5Missing({ ...MULTI, endDate: '2099-03-01' }, true)).toEqual(['returnDate']);
    expect(charterStep5Missing({ ...MULTI, lodgingLocation: undefined }, true)).toEqual(['lodging']);
  });
});
