/**
 * 오두산만 쉬는 날 DMZ 투어의 마장호수 길 (운영자 2026-12-28 "이렇게 루틴으로 가도 될까요? 이런 식으로 물어봐도 되잖아").
 * 길은 손님이 그 날짜에 동의한 기록(courseSwapAgreed)이 있을 때만 바뀐다: 확인 메일·바우처·예약 관리의 이름, 전날 안내, 기사 글을 잠근다.
 * 기록이 없는 예약(묻기 전에 받은 것)은 원래 길 그대로 두고 운영자에게 확인할 예약으로 알린다.
 */
import { describe, expect, it } from 'vitest';
import { agreedSwap, bookedSwap, courseSwap, isClosedDay, tripDayCheck } from '../../api/_shared/closed-days.js';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { memoForDriverOffer } from '../../api/_shared/booking-details.js';
import { rideNotes } from '../../api/_shared/driver-ride-notes.js';
import { tripFacts } from '../../api/_shared/guest-trip-mails.js';
import { buildDispatchText } from '../../api/_shared/dispatch-helpers.js';
import { stopCards, tourStops } from '../../api/_shared/stop-notes.js';
import { fetchRouteChecks, groupOperatorTodo } from '../../api/_crons/operator-todo-reminder.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const MEMO = 'Tour: DMZ & Paju Day Tour | 2 pax | EN driver | Phone: +82 1000000000 | Pickup: Test Hotel | Add-ons: none | Hanbok: 0 pax | Notes:  | Terms agreed: yes | Marketing: no | Child under 14: no';
const agreed = (date: string) => ({ courseSwapAgreed: agreedSwap('charter_dmz', date, 'majang') });
const booking = (tourDate: string) => ({ productType: 'charter_dmz', memo: MEMO, tourDate, ...agreed(tourDate) });
const old = (tourDate: string) => ({ productType: 'charter_dmz', memo: MEMO, tourDate });

describe('오두산만 쉬는 날', () => {
  it('손님이 보는 이름에 길이 붙고, 여는 날과 다른 상품에는 안 붙는다', () => {
    const words = { ko: '오두산 대신 마장호수', en: 'Majang Lake instead of Odusan', ja: '烏頭山の代わりに馬場湖', zh: '改去马场湖，不去乌头山' };
    for (const [lang, word] of Object.entries(words)) {
      expect(customerServiceLabel(booking('2027-01-04'), lang)).toBe(`${customerServiceLabel(booking('2027-01-05'), lang)} · ${word}`);
      expect(tripFacts(booking('2027-01-04'), lang).product).toContain(word);
      expect(tripFacts(booking('2027-01-05'), lang).product).not.toContain(word);
    }
    expect(customerServiceLabel({ product: 'charter_dmz', tourDate: '2027-01-04', ...agreed('2027-01-04') } as never, 'en')).toContain('Majang Lake');
    expect(customerServiceLabel({ productType: 'charter_seoul_city', tourDate: '2027-01-04' }, 'en')).not.toContain('Majang');
    expect(customerServiceLabel({ productType: 'charter_dmz' }, 'en')).not.toContain('Majang'); // 날짜를 모르면 말하지 않는다
  });
  it('동의 기록이 없는 예약은 이름도 기사님 길도 바뀌지 않고, 오두산이 쉰다는 것과 운영자 확인만 알린다', () => {
    for (const day of ['2027-03-02', '2027-05-04', '2027-01-04']) {
      expect(bookedSwap(old(day)), day).toBeNull();
      expect(tripDayCheck(old(day)), day).toEqual({ kind: 'ask', closedStops: ['odusan-observatory'] });
      for (const lang of ['ko', 'en', 'ja', 'zh']) {
        expect(customerServiceLabel(old(day), lang)).toBe(customerServiceLabel(old('2027-01-05'), lang));
        expect(tripFacts(old(day), lang).product).not.toMatch(/마장|Majang|馬場|马场/);
      }
      const cards = stopCards(tourStops(old(day)));
      expect(cards.map((c: { name: string }) => c.name)).toEqual(stopCards(tourStops(old('2027-01-05'))).map((c: { name: string }) => c.name));
      expect(cards.find((c: { name: string }) => c.name === '오두산 통일전망대')).toMatchObject({ warn: '길 확인' });
      expect(buildDispatchText('CT-1', old(day))).toContain('오두산 통일전망대: 이날은 쉬는 날이에요. 어느 길로 갈지 운영자에게 먼저 물어봐 주세요');
    }
    // 공항 묶음에는 다른 길이 없다. 투어 전체가 쉬는 날의 옛 예약도 운영자가 챙긴다. 쉬는 것이 확인된 곳만 기사님께 쉰다고 한다.
    expect(tripDayCheck({ ...old('2027-03-02'), productType: 'combo_airport_dmz' })).toEqual({ kind: 'closed', closedStops: ['odusan-observatory'] });
    expect(tripDayCheck(old('2027-01-18'))).toEqual({ kind: 'closed', closedStops: ['odusan-observatory', 'peace-gondola'] });
    expect(tripDayCheck(old('2027-01-19'))).toEqual({ kind: 'closed', closedStops: ['peace-gondola'] });
    expect(tripDayCheck(old('2027-06-07'))).toEqual({ kind: 'closed', closedStops: ['odusan-observatory'] });
    expect(tripDayCheck(old('2027-05-05'))).toEqual({ kind: 'closed', closedStops: [] });
    for (const b of [old('2027-01-05'), booking('2027-01-04'), old('2028-01-03'), { productType: 'charter_seoul_city', tourDate: '2027-01-04' }, {}, null]) expect(tripDayCheck(b)).toBeNull();
    expect(buildDispatchText('CT-1', old('2027-01-05'))).not.toContain('이날은 쉬는 날');
  });
  it('동의한 예약의 기사님 길은 마장호수. 다른 날짜의 동의나 다른 길의 동의는 세지 않는다', () => {
    const names = (b: object) => stopCards(tourStops(b)).map((c: { name: string }) => c.name);
    expect(names(booking('2027-01-04'))).toContain('마장호수 출렁다리');
    expect(names(booking('2027-01-04'))).not.toContain('오두산 통일전망대');
    expect(names({ ...old('2027-01-04'), courseSwapAgreed: { id: 'majang', date: '2027-01-11' } })).toContain('오두산 통일전망대');
    expect(names({ ...old('2027-01-04'), courseSwapAgreed: { id: 'other', date: '2027-01-04' } })).toContain('오두산 통일전망대');
    expect(agreedSwap('charter_dmz', '2027-01-05', 'majang')).toBeNull();
    expect(agreedSwap('combo_airport_dmz', '2027-01-04', 'majang')).toBeNull();
  });
  it('운영자 할 일: 확정, 앞으로의 날짜, 기록 없음, 배차 메모에 정한 길 없음만 나온다', async () => {
    const day = Array.from({ length: 200 }, (_, i) => new Date(Date.now() + (i + 2) * 86400000).toISOString().slice(0, 10)).find((d) => courseSwap('charter_dmz', d));
    if (!day) return; // 휴무표가 끝난 뒤(HOLIDAYS_THROUGH)에는 물을 날이 없다
    const row = { status: 'CONFIRMED', productType: 'charter_dmz', tourDate: day };
    const { items } = await fetchRouteChecks(createFakeFirestore({
      'bookings/ASK': row, 'bookings/AGREED': { ...row, ...agreed(day) }, 'bookings/CANCELED': { ...row, status: 'CANCELED' },
      'bookings/PAST': { ...row, tourDate: '2026-12-21' }, 'bookings/SETTLED': { ...row, dispatchMemo: '길 확정: 마장호수' }, 'bookings/WAITING': { ...row, dispatchMemo: '마장호수 답변 기다리는 중, 길 확정 전' },
      'bookings/WAITING2': { ...row, dispatchMemo: '길 확정: 답변 대기' }, 'bookings/SETTLED2': { ...row, dispatchMemo: '길 확정: 답변 대기\n길 확정: 마장호수' },
      'bookings/COMBO': { ...row, productType: 'combo_airport_dmz' }, 'bookings/OTHER': { ...row, productType: 'charter_seoul_city' },
    }));
    expect([...items].sort((a, b) => a.bookingRef.localeCompare(b.bookingRef))).toEqual([
      { bookingRef: 'ASK', tourDate: day, kind: 'ask' }, { bookingRef: 'COMBO', tourDate: day, kind: 'closed' }, { bookingRef: 'WAITING', tourDate: day, kind: 'ask' }, { bookingRef: 'WAITING2', tourDate: day, kind: 'ask' },
    ]);
    const [group] = groupOperatorTodo({ routeChecks: items });
    expect(group).toMatchObject({ key: 'routeChecks', count: 4 });
    expect(group.lines.find((l: string) => l.startsWith('COMBO'))).not.toMatch(/마장호수로 가도/);
    expect(group.lines.find((l: string) => l.startsWith('ASK'))).toContain('마장호수로 가도 되는지');
  });
  it('운영자 할 일: 앞으로의 예약이 한 쪽(200건)을 넘어도 끝까지 읽는다', async () => {
    const day = Array.from({ length: 200 }, (_, i) => new Date(Date.now() + (i + 2) * 86400000).toISOString().slice(0, 10)).find((d) => courseSwap('charter_dmz', d));
    if (!day) return;
    const rows = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`bookings/A${String(i).padStart(3, '0')}`, { status: 'CONFIRMED', productType: 'charter_seoul_city', tourDate: day }]));
    const { items, skipped } = await fetchRouteChecks(createFakeFirestore({ ...rows, 'bookings/Z': { status: 'CONFIRMED', productType: 'charter_dmz', tourDate: day } }));
    expect(items.map((i: { bookingRef: string }) => i.bookingRef)).toEqual(['Z']);
    expect(skipped).toBeUndefined();
  });
  it('공항 콤보는 묻지 않고 그대로 쉰다. 월요일 공휴일 다음 날도', () => {
    for (const day of ['2027-01-04', '2027-03-02', '2027-12-28']) {
      expect(courseSwap('combo_airport_dmz', day), day).toBeNull();
      expect(isClosedDay('combo_airport_dmz', day, { swapAgreed: true }), day).toBe(true);
      expect(courseSwap('charter-dmz', day)?.id, day).toBe('majang');
    }
    expect(isClosedDay('combo_airport_dmz', '2027-01-05')).toBe(false);
  });
  it('예약창이 적은 동의 줄을 손님 요청 글로 읽지 않는다', () => {
    const memo = `${MEMO} | Course on 2027-01-04: ${courseSwap('charter_dmz', '2027-01-04')!.memo}`;
    expect(memoForDriverOffer(memo)).toBe(memoForDriverOffer(MEMO));
    expect(rideNotes({ ...booking('2027-01-04'), memo }, { hotel: '', hidden: [] })).toEqual(rideNotes(booking('2027-01-04'), { hotel: '', hidden: [] }));
    // 꾸민 줄은 요청으로 본다
    expect(memoForDriverOffer(`${MEMO} | Course: call me`)).toContain('손님 요청 글 있음');
  });
});
