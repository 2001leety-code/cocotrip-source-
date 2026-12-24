// @vitest-environment jsdom
// 가상 장바구니 흐름: 차터 담기 → 로컬 저장/머지(가짜 writer) → 가격 재계산(야간 = 픽업 시각) → 자식 예약 pickupTime.
// 실제 계정·DB·결제·fetch 없음. 순수 함수와 jsdom localStorage 만.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { stripUndefined, type CartItem } from '../../src/lib/cart-types';
import { addToLocalCart, getLocalCart, mergeGuestCart } from '../../src/lib/cart-storage';
import { cartPickupTime } from '../../src/lib/cartPickupTime';
import { computeCartTotalKrw } from '../../api/_shared/resolve-line-item.js';
import { buildCartChildBookings } from '../../api/_shared/cart-capture.js';
import { bookingPickupTime } from '../../api/_shared/pickup-time.js';

const SPEC = JSON.parse(readFileSync(join(process.cwd(), 'api/_pricing_spec.json'), 'utf8'));
const DAY = 151000;   // 기본차량 131000 + 카시트 20000
const NIGHT = 177200; // 차량요금에만 26200 할증 + 카시트 20000

const BASE = {
  ...INITIAL_WIZARD_STATE,
  origin: 'ICN',
  service: 'airport_transfer',
  destinationKey: 'seoul-central',
  vehicle: 'staria_9',
  paxCount: 2,
  adultCount: 2,
  childCount: 0,
  startDate: '2099-06-15',
  pickupTime: '18:00',
  options: { childSeat: true },
} as WizardState;

let clock = 1_000;
function mk(pickupTime: string, night?: boolean): CartItem {
  const options = night === undefined ? { childSeat: true } : { childSeat: true, night };
  const state = { ...BASE, pickupTime, options } as WizardState;
  const built = buildCharterCartItem(state, resolveProductType(state));
  expect(built).not.toBeNull();
  return stripUndefined({ ...built!, addedAt: clock++ }) as CartItem;
}

async function total(items: CartItem[]) {
  const r = await computeCartTotalKrw(SPEC, items);
  expect(r.ok).toBe(true);
  return r;
}

beforeEach(() => localStorage.clear());

describe('1 로컬 장바구니 — 같은 날짜 두 시각', () => {
  it('18:00/18:30 구분, 같은 시각 중복 무시, 저장 후 재읽기·순서·머지', async () => {
    const a = mk('18:00');
    const b = mk('18:30');
    expect(a.id).not.toBe(b.id);
    expect(a.id.endsWith('-1800')).toBe(true);
    expect(b.id.endsWith('-1830')).toBe(true);

    addToLocalCart(a);
    addToLocalCart(b);
    expect(addToLocalCart(mk('18:00'))).toHaveLength(2); // 같은 시각 = 같은 id → 무시

    const stored = getLocalCart();
    expect(stored.map(i => cartPickupTime(i.booking))).toEqual(['18:30', '18:00']); // unshift = 최신 먼저
    expect(stored.map(i => i.booking.dateStart)).toEqual(['2099-06-15', '2099-06-15']);

    const written: CartItem[] = [];
    const n = await mergeGuestCart(async item => { written.push(item); }); // 가짜 writer
    expect(n).toBe(2);
    expect(written.map(i => i.booking.pickupTime)).toEqual(['18:30', '18:00']);
    expect(getLocalCart()).toEqual([]);
  });

  it('불량·누락 시각 → 키 없음, 구형 id', () => {
    const none = mk('');
    for (const bad of ['25:00', 'abc']) {
      const it = mk(bad);
      expect('pickupTime' in it.booking).toBe(false);
      expect(it.id).toBe(none.id);
    }
    expect(none.id.endsWith('n0')).toBe(true);
  });

  it('같은 시각이면 낡은 options.night 달라도 같은 id, 시각 없으면 flag 로 구분', () => {
    expect(mk('18:00', true).id).toBe(mk('18:00', false).id);
    expect(mk('06:00', true).id).toBe(mk('06:00', false).id);
    expect(mk('', true).id).not.toBe(mk('', false).id);
  });
});

describe('2 가격 — 야간은 픽업 시각으로', () => {
  it.each([
    ['17:59', DAY], ['06:00', DAY],
    ['18:00', NIGHT], ['05:59', NIGHT], ['00:05', NIGHT],
  ])('%s → %i', async (t, want) => {
    const item = mk(t);
    expect(item.priceKRW).toBe(want); // 표시가 = 청구가
    const r = await total([item]);
    expect(r.totalKRW).toBe(want);
    expect(r.lines[0].amountKRW).toBe(want);
  });

  it('options.night 반대·조작 표시가 무시, 시각 없는 기존 night flag 와 동일', async () => {
    const liedNight = { ...mk('18:00', false), priceKRW: 1, priceUSD: 1 };
    const liedDay = { ...mk('17:59', true), priceKRW: 999999 };
    expect((await total([liedNight])).totalKRW).toBe(NIGHT);
    expect((await total([liedDay])).totalKRW).toBe(DAY);
    expect((await total([mk('', true)])).totalKRW).toBe(NIGHT);
    expect((await total([mk('', false)])).totalKRW).toBe(DAY);
    expect((await total([mk('25:00', false)])).totalKRW).toBe(DAY); // 불량 시각 = 기존 가격
  });
});

describe('3 자식 예약 — 줄마다 자기 시각', () => {
  it('18:00·18:30·불량 시각', async () => {
    const items = [mk('18:00'), mk('18:30'), mk('25:00')];
    const computed = await total(items);
    expect(computed.totalKRW).toBe(NIGHT * 2 + DAY);

    const usd = ['126.00', '126.00', '107.00'];
    const kids = await buildCartChildBookings('DEMO', JSON.parse(JSON.stringify({
      lines: computed.lines.map((l: object, i: number) => ({ ...l, lineId: `L${i}`, amountUSD: usd[i] })),
      usdRate: 1350, usdAmount: '359.00',
    })));
    expect(kids).toHaveLength(3);
    expect(kids.map(k => k.amountKRW)).toEqual([NIGHT, NIGHT, DAY]);
    expect(kids.map(k => k.bookingDoc.amountUSD)).toEqual(usd);

    ['18:00', '18:30'].forEach((t, i) => {
      const k = kids[i];
      expect(k.bookingDoc.pickupTime).toBe(t);
      expect(k.processorPayload.pickupTime).toBe(t);
      expect(bookingPickupTime(k.bookingDoc)).toBe(t);
      expect(k.amountKRW).toBe(NIGHT);
    });

    const bad = kids[2];
    expect(bad.bookingDoc.pickupTime).toBeUndefined();
    expect(bad.processorPayload.pickupTime).toBeFalsy();
    expect(bookingPickupTime(bad.bookingDoc)).toBeFalsy();
    expect(bad.amountKRW).toBe(DAY);

    for (const k of kids) {
      expect('tourTime' in k.bookingDoc).toBe(false);
      expect('userEmail' in k.bookingDoc).toBe(false);
      expect(k.processorPayload.pickupTime).not.toBe('09:00');
    }
    expect(new Set(kids.map(k => k.childOrderID)).size).toBe(3);
  });

  it('일반 투어 tour_seoul_night — 기본값 09:00 을 자식 예약에 넘기지 않음', async () => {
    const kids = await buildCartChildBookings('DEMO', JSON.parse(JSON.stringify({
      lines: [{
        lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 132300, amountUSD: '98.00',
        booking: { productType: 'tour_seoul_night', pickupTime: '09:00', passengers: 2, dateStart: '2099-06-15', dateEnd: '2099-06-15' },
      }],
      usdRate: 1350, usdAmount: '98.00',
    })));
    expect(kids).toHaveLength(1);
    expect(kids[0].amountKRW).toBe(132300);
    expect('pickupTime' in kids[0].bookingDoc).toBe(false);
    expect('pickupTime' in kids[0].processorPayload).toBe(false);
    expect(bookingPickupTime(kids[0].bookingDoc)).toBeFalsy();
  });
});
