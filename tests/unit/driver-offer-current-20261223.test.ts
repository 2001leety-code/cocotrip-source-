/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/** 만들어 둔 링크로 지금 보낼 글(복사할 때마다 묻는다). 합성 값만 쓴다. */
import { expect, it } from 'vitest';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { offerTextNow } from '../../api/_shared/driver-offer.js';

const NOW = Date.parse('2027-01-10T03:00:00Z');
const BOOKING = { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2027-01-15', tourTime: '09:30', paxCount: 4, pickupLocation: '명동', dropoffLocation: '평창' };
const OFFER = { orderID: 'O1', driverName: '김가짜', payKrw: 80_000, lastDay: '', status: 'sent', sentAtMs: NOW, expiresAtMs: NOW + 1_800_000 };
const ask = (booking: any, offers: Record<string, any>, nowMs = NOW + 60_000, offerId = 'a') => offerTextNow({
  orderID: 'O1', offerId, nowMs,
  db: { collection: (name: string) => (name === 'bookings'
    ? { doc: () => ({ get: async () => ({ exists: !!booking, data: () => booking }) }) }
    : { where: () => ({ get: async () => ({ docs: Object.entries(offers).map(([id, data]) => ({ id, data: () => data })) }) }) }) },
});
const at = (ms: number) => ({ toMillis: () => ms });

it('그대로면 지금 예약 내용으로 글을 준다. 앞서 보낸 텔레그램이나 앞서 만든 다른 링크는 상관없다', async () => {
  expect(await ask(BOOKING, { a: OFFER })).toBe('[코코트립] 새 배차예요. 2027-01-15 09:30\n서울 명동 → 평창\n받는 금액 80,000원 (기름값·통행료 포함)\n링크를 열어 수락해 주세요.');
  expect(await ask({ ...BOOKING, tourDate: '2027-01-16', dispatchStatus: 'rejected', dispatchedAt: at(NOW - 60_000) }, { a: OFFER, b: { ...OFFER, driverName: '이가짜', sentAtMs: NOW - 1 } })).toContain('2027-01-16');
});

it('여러 날 운행도 첫날이 그대로면 마지막 날까지 적힌 글을 준다', async () => {
  expect(await ask(BOOKING, { a: { ...OFFER, lastDay: '2027-01-17', firstDay: '2027-01-15' } })).toContain('2027-01-15 ~ 2027-01-17');
});

it.each<[string, any, Record<string, any>, number?, string?]>([
  ['다른 기기에서 텔레그램으로 다른 기사님께 보냈다', { ...BOOKING, dispatchStatus: 'sent', dispatchedAt: at(NOW + 1_000) }, { a: OFFER }],
  ['다른 기기에서 다른 기사님 링크를 만들었다', BOOKING, { a: OFFER, b: { ...OFFER, driverName: '이가짜', sentAtMs: NOW + 1_000 } }],
  ['다른 기사님 링크를 만들었는데 그분이 거절했다', BOOKING, { a: OFFER, b: { ...OFFER, driverName: '이가짜', status: 'rejected', sentAtMs: NOW + 1_000 } }],
  ['같은 기사님께 새로 만들었다', BOOKING, { a: { ...OFFER, status: 'replaced' }, b: { ...OFFER, sentAtMs: NOW + 1_000 } }],
  ['이미 누가 수락했다', { ...BOOKING, dispatchStatus: 'accepted' }, { a: { ...OFFER, status: 'taken' } }],
  ['취소됐다', { ...BOOKING, status: 'CANCELLED' }, { a: OFFER }],
  ['답할 시간이 지났다', BOOKING, { a: OFFER }, NOW + 1_800_001],
  ['없는 링크다', BOOKING, { a: OFFER }, NOW, 'zzz'],
  ['여러 날 운행의 첫날이 바뀌어 적어 둔 마지막 날과 어긋난다', { ...BOOKING, tourDate: '2027-01-16' }, { a: { ...OFFER, lastDay: '2027-01-17', firstDay: '2027-01-15' } }],
  ['예약이 지워졌다', null, { a: OFFER }],
])('보내면 안 된다: %s', async (_why, booking, offers, nowMs, offerId) => {
  expect(await ask(booking, offers, nowMs, offerId)).toBe('');
});
