/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 배차 글에 들르는 곳 주의할 점 붙이기 (운영자 2026-12-23 "그런거 배차되면 다설명에 넣을수있게해줘").
 * 이름이 똑같은 곳에만 붙는 것, 우리 표의 글자만 나가는 것, 안내가 배차나 알림을 막지도 늦추지도 않는 것을 잠근다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { TOURS } from '../../src/data/tours';
import { charterStopsMemo } from '../../src/lib/charterExtras';
import { STOP_NOTES } from '../../api/_shared/stop-notes-data.js';
import { TOUR_STOPS, bookingStops } from '../../api/_shared/stop-notes.js';

const { callBot, sendBotMessage, notify } = vi.hoisted(() => ({
  callBot: vi.fn<(...a: any[]) => Promise<any>>(async () => ({ result: { message_id: 9 } })),
  sendBotMessage: vi.fn<(...a: any[]) => Promise<any>>(async () => ({ ok: true })),
  notify: vi.fn<(...a: any[]) => Promise<any>>(async () => ({})),
}));
let db: any;
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot, sendBotMessage, verifyWebhookSecret: () => true, parseUpdate: () => null }));
vi.mock('../../api/_shared/notify.js', () => ({ notify }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: FakeFieldValue,
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n },
}));

const { buildDispatchText, sendDispatchToDriver, broadcastDispatchToDrivers, stopNoteMessages, DISPATCH_RETENTION_NOTICE } = await import('../../api/_shared/dispatch-helpers.js');
const { handleDispatchCommand } = await import('../../api/telegram-webhook-admin.js');
const { handleAccept } = await import('../../api/telegram-webhook-driver.js');

const notes: any[] = Object.entries(STOP_NOTES).map(([id, note]: [string, any]) => ({ ...note, id }));
const TEXTS = ['parking', 'vanWhy', 'dropoff', 'closed', 'works', 'limits'];
const CITY = 'Tour: Seoul City Full-Day Tour | 4 pax | EN driver | Pickup: L7 Myeongdong | Notes: none';
const city = { productType: 'charter_seoul_city', tourDate: '2027-01-13', paxCount: 4, pickupLocation: 'Test Hotel', memo: CITY };
const ids = (booking: any) => bookingStops(booking).map((s: any) => notes.find((n) => n.name === s.name).id);
const text = (call: any[]) => String(call[2].text);

beforeEach(() => { vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token'); [callBot, sendBotMessage, notify].forEach((m) => m.mockClear()); });
afterEach(() => { vi.unstubAllEnvs(); });

/** 사이트 일정에는 있지만 장소 이름이 아니거나 다른 곳의 이름이라 표에 넣지 않는 말. 이 시험에서만 쓴다. */
const SITE_WORDS: Record<string, string[]> = { bukchon: ['북촌'], 'banpo-hangang': ['반포대교'], 'itaewon-night': ['이태원'], seoraksan: ['설악산'], insadong: ['쌈지길'], 'chuncheon-dakgalbi': ['춘천 닭갈비'], mancheonha: ['만천하'], jagalchi: ['자갈치'], yongdusan: ['용두산'] };

describe('표', () => {
  it('사이트 투어가 들르는 곳과 배차 표가 같다', () => {
    const flat = (t: string) => t.toLowerCase().replace(/\s/g, '');
    for (const tour of TOURS) {
      const found = new Set<string>();
      for (const stop of tour.stops || []) {
        if (/^점심|집합|드랍오프/.test(stop.name.ko)) continue;
        const parts = stop.name.ko.split(/[·+—]|점심|쇼핑/).map((part) => part.trim());
        const hits = notes.filter((n: any) => [...n.aliases, ...(SITE_WORDS[n.id] || [])].some((a: string) => flat(stop.name.ko).includes(flat(a))) || (n.area || []).some((a: string) => parts.includes(a)));
        expect(hits.length, `${tour.title.en}: "${stop.name.ko}" 안내가 stop-notes-data.js 에 없다`).toBeGreaterThan(0);
        hits.forEach((n: any) => found.add(n.id));
      }
      expect([...found].sort(), tour.title.en).toEqual([...((TOUR_STOPS as any)[tour.title.en] || [])].sort());
      expect(ids({ memo: `Tour: ${tour.title.en} | 2 pax` }).sort()).toEqual([...found].sort());
    }
  });
  it('모든 칸이 짧고, 못 대는 곳에는 까닭이 있고, 공식 주소가 있고, 이름이 겹치지 않는다', () => {
    const seen = new Map<string, string>();
    for (const [id, n] of Object.entries(STOP_NOTES) as [string, any][]) {
      for (const k of TEXTS) expect((n[k] || '').length, `${id}.${k}`).toBeLessThanOrEqual(80);
      if (n.van === 'no' || n.van === 'tight') expect(n.vanWhy, id).toBeTruthy();
      expect(n.src.length, id).toBeGreaterThan(0);
      expect(n.src.every((u: string) => u.startsWith('http')), id).toBe(true);
      // 언론·블로그에서만 본 것은 기사님 글에 못 들어간다
      expect(JSON.stringify([n.parking, n.vanWhy, n.dropoff, n.closed, n.works, n.limits]), id).not.toMatch(/언론|블로그/);
      for (const name of [...n.aliases, ...(n.area || [])]) { expect(seen.get(name) || id, name).toBe(id); seen.set(name, id); expect(ids({ dropoffLocation: name }), name).toEqual([id]); }
    }
  });
});

describe('어디를 들르는지', () => {
  it('차터로 이태원에 들르면 이태원 안내만, 야경 투어면 저녁과 공원 안내가 붙는다', () => {
    const charter = ids({ memo: 'Stops: Itaewon [서울]' });
    expect(charter).toEqual(['itaewon']);
    expect(ids({ memo: 'Stops: 이태원부군당역사공원 [서울]' })).toEqual([]);
    expect(JSON.stringify({ ...(STOP_NOTES as any).itaewon, ask: [] })).not.toMatch(/저녁|야경|공원/);
    expect(ids({ memo: 'Tour: Seoul Night Tour | 2 pax' })).toEqual(['banpo-hangang', 'itaewon-night']);
  });
  it('고른 이름이 표의 이름과 똑같을 때만 찾는다', () => {
    expect(ids({ memo: 'Stops: 해동 용궁사, Haeundae Beach, Gyeongbokgung Palace, 자갈치시장' })).toEqual(['yonggungsa', 'haeundae', 'gyeongbokgung', 'jagalchi']);
    expect(ids({ memo: 'Charter: ICN → Nami Island | 3 pax' })).toEqual(['nami-island']);
    for (const place of ['경복궁역', 'Gyeongbokgung Station', 'Gyeongbokgung Guesthouse', '광장시장 부산점', 'Haeundae Grand Hotel', 'Hotel near Bulguksa', '남산타워 근처 식당', 'Vivaldi Park Ocean World', '남산', '팔각정', '북악산로', '세빛섬', '반포대교', '설악산국립공원', '전동성당', '춘천 명동', '쌈지길', '경복궁-역', 'Gwangjang Market Busan', '']) {
      expect(ids({ dropoffLocation: place, memo: `Stops: ${place}` }), place).toEqual([]);
    }
  });
  it('적은 글, 배차 메모, 타는 곳에서는 짐작하지 않는다', () => {
    expect(ids({ pickupLocation: '경복궁', dispatchMemo: '경복궁', memo: 'Name: 경복궁 | Notes: 경복궁' })).toEqual([]);
    expect(ids({ memo: '경복궁 경유' })).toEqual([]);
    expect(ids({ memo: 'Tour: Fixture | 2 pax' })).toEqual([]);
  });
  it('손님이 메모를 고쳐 적어도 처음 투어를 알고, 앞에 붙은 공항 줄은 건너뛴다', () => {
    expect(ids({ ...city, memo: '늦게 출발', modifications: [{ changes: { memo: { from: CITY, to: '늦게 출발' } } }] })).toEqual(ids(city));
    // 고친 글은 손님 글이다. 처음 메모만 본다
    expect(ids({ memo: 'Stops: 경복궁', modifications: [{ changes: { memo: { from: 'Stops: 남이섬', to: 'Stops: 경복궁' } } }] })).toEqual(['nami-island']);
    expect(ids({ memo: `✈ 터미널 T1 · 편명 ZZ001 | ${CITY}` })).toEqual(ids(city));
  });
  it('손님이 요청 글이나 이름 칸에 경유지처럼 적어도 읽지 않는다', () => {
    for (const memo of ['Phone: 1 | Notes: 부탁 | Stops: 경복궁', 'Stops: 남이섬 [춘천] | Notes: x | Stops: 경복궁', 'Phone: 1 | Change request: x | Stops: 경복궁', `${CITY} | Stops: 남이섬`, 'Charter: ICN → Seoul | Name: x | Stops: 경복궁', 'Notes: x | Charter: ICN → 경복궁']) {
      expect(ids({ memo }), memo).toEqual(memo.startsWith('Tour') ? ids(city) : memo.startsWith('Stops') ? ['nami-island'] : []);
    }
  });
  it('이름이 같아도 다른 도시면 붙이지 않는다', () => {
    const at = (name: string, address?: string) => ids({ memo: charterStopsMemo({ service: 'multi_day', waypoints: [{ lat: 1, lng: 2, name, address }] }) });
    expect(at('명동', '서울 중구 명동길 14')).toEqual(['myeongdong']);
    expect(at('Myeongdong', '14 Myeongdong-gil, Jung-gu, Seoul')).toEqual(['myeongdong']);
    for (const address of ['강원특별자치도 춘천시 금강로 62번길', 'Geumgang-ro, Chuncheon-si, Gangwon-do', '경기 의정부시 1', '모르는 주소', undefined]) expect(at('명동', address), String(address)).toEqual([]);
    expect(at('국제시장', '대구 중구 1')).toEqual([]);
    expect(at('국제시장', '부산 중구 신창동4가')).toEqual(['gukje-market']);
    expect(at('경복궁', undefined)).toEqual(['gyeongbokgung']); // 하나뿐인 이름은 주소를 몰라도 된다
    // 표의 city 는 주소에서 읽는 이름과 같아야 한다
    for (const n of notes) for (const place of n.city.split('·')) expect(at(n.name, `${place} 어느길 1`), `${n.id} ${place}`).toEqual([n.id]);
  });
  it('차터 경유지 이름이 메모에 남는다', () => {
    expect(charterStopsMemo({ service: 'multi_day', waypoints: [{ lat: 1, lng: 2, name: '남이섬 | x, [y]' }, { lat: 1, lng: 2, address: 'Seorak-ro 1' }] })).toBe('Stops: 남이섬 x y [지역 모름], Seorak-ro 1 [지역 모름]');
    expect(charterStopsMemo({ service: 'day_tour', waypoints: [{ lat: 1, lng: 2, name: '남이섬' }] })).toBe('');
  });
});

describe('기사님께 가는 글', () => {
  const driver = { name: '기사', active: true };
  const seed = (booking: any, more = {}) => { db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': driver, ...more }); };
  const send = (booking: any) => sendDispatchToDriver({ orderID: 'ORD1', booking, driverChatId: '42' });
  const accept = () => handleAccept('tok', { chatId: 42, callbackId: 'c' }, db.collection('dispatch_messages').doc('ORD1_42'), { driverName: '기사', driverChatId: 42, telegramMessageId: 5 }, 'ORD1');

  it('수락 전 글에는 큰 차를 대기 어렵거나 공사 중인 곳만 한 줄씩', async () => {
    seed(city);
    expect(await send(city)).toMatchObject({ ok: true });
    const t = text(callBot.mock.calls[0]);
    expect(t).toContain('<b>가는 곳 주의</b>\n• 북촌한옥마을: ');
    expect(t).toContain('• N서울타워(남산): ');
    expect(t).not.toMatch(/경복궁: |내려 줄 곳:/);
    expect(t.length).toBeLessThan(1500);
  });
  it('아는 곳이 없으면 줄이 없다', async () => {
    const b = { productType: 'airport_icn_seoul', tourDate: '2027-01-12', paxCount: 2, pickupLocation: 'ICN T1' };
    seed(b);
    await send(b);
    expect(text(callBot.mock.calls[0])).not.toMatch(/가는 곳/);
  });
  it('우리 표의 글자만 붙는다: 손님이 쓴 글, 배차 메모, 모르는 장소는 안내에 안 들어간다', async () => {
    const b = { productType: 'charter_day', tourDate: '2027-01-13', pickupLocation: 'Test Hotel', dropoffLocation: '스타필드 수원', dispatchMemo: '비밀 메모', memo: 'Stops: Fixture Hotel, N서울타워 | Notes: 손님 부탁 | Phone: +82 1000000000' };
    seed(b);
    await send(b);
    // 손님이 고른 곳은 우리 표에 있어도 수락 전에는 안 보인다
    expect(text(callBot.mock.calls[0])).not.toMatch(/Fixture|서울타워|스타필드|가는 곳|비밀 메모|손님 부탁|1000000000/);
    await accept();
    const after = callBot.mock.calls.slice(1).filter((c) => c[1] === 'sendMessage').map(text).join();
    expect(after).toContain('예약번호: <code>ORD1</code> · 2027-01-13');
    expect(after).toContain(DISPATCH_RETENTION_NOTICE);
    expect(after).toContain('<b>1. N서울타워(남산)</b>');
    expect(after).toContain('<b>2. 스타필드 수원</b>');
    expect(after).not.toMatch(/Fixture|비밀 메모|손님 부탁|1000000000/);
  });
  it('새 DMZ 코스: 임진각, 곤돌라, 오두산, 아울렛 안내가 붙고 쉬는 요일은 글로 간다', () => {
    for (const booking of [{ memo: 'Tour: DMZ & Paju Day Tour | 2 pax' }, { productType: 'charter_dmz' }, { productType: 'combo_airport_dmz' }]) {
      expect(ids(booking)).toEqual(['imjingak', 'peace-gondola', 'odusan-observatory', 'paju-outlet']);
      expect(stopNoteMessages(bookingStops(booking), 'ORD1', '2027-01-13').join()).toMatch(/오두산 통일전망대<\/b>[^<]*쉬는 날·시간: [^<]*월요일/);
    }
  });
  it('오두산이 쉬는 날의 DMZ 투어는 마장호수 길로 알리고, 날짜를 옮기면 길도 바뀐다', () => {
    const agreed = { courseSwapAgreed: { id: 'majang', date: '2027-01-04' } }; // 손님이 1월 4일에 동의한 기록
    const dmz = { ...agreed, productType: 'charter_dmz', memo: 'Tour: DMZ & Paju Day Tour | 2 pax' };
    expect(ids({ ...dmz, tourDate: '2027-01-04' })).toEqual(['imjingak', 'peace-gondola', 'paju-outlet', 'majang-lake']);
    expect(stopNoteMessages(bookingStops({ ...dmz, tourDate: '2027-01-04' }), 'ORD1', '2027-01-04').join()).toMatch(/마장호수 출렁다리<\/b>/);
    for (const tourDate of ['2027-01-05', '2027-03-03']) expect(ids({ ...dmz, tourDate })).toContain('odusan-observatory');
    // 공항 콤보는 다른 길을 묻지 않는다
    expect(ids({ productType: 'combo_airport_dmz', tourDate: '2027-01-04', ...agreed })).toContain('odusan-observatory');
  });
  it('자동, 수동 배차가 같은 글을 보낸다', async () => {
    seed(city);
    await send(city);
    await broadcastDispatchToDrivers({ orderID: 'ORD1', booking: city });
    await handleDispatchCommand('admin', { chatId: 1, args: ['ORD1', '42'] });
    expect(callBot).toHaveBeenCalledTimes(3);
    expect(new Set(callBot.mock.calls.map(text)).size).toBe(1);
    expect(text(callBot.mock.calls[0])).toContain('• 북촌한옥마을: ');
  });
  it('들르는 곳이 아주 많아도 배차 글은 한 통, 수락 뒤 안내는 여러 통', () => {
    const all = notes;
    const long = all.map((n) => ({ ...n, van: 'no', vanWhy: '<'.repeat(300) }));
    const out = buildDispatchText('ORD1', city, long);
    expect(out.length).toBeLessThan(4096);
    expect(out).toContain('나머지는 수락하시면');
    const after = stopNoteMessages(all, 'ORD1', '2027-01-13');
    expect(after.length).toBeGreaterThan(1);
    expect(after.every((m: string) => m.length < 4096)).toBe(true);
  });
  it('수락하면 예약 정보가 남고, 가는 곳 안내가 따로 간다', async () => {
    seed({ ...city, dispatchMemo: '정문 앞에서 기다려 주세요' }, { 'dispatch_messages/ORD1_42': { status: 'sent' } });
    await accept();
    const edit = callBot.mock.calls.find((c) => c[1] === 'editMessageText')!;
    for (const part of ['날짜: 2027-01-13', '픽업: Test Hotel', '운영자 안내: 정문 앞에서 기다려 주세요', '1개월']) expect(text(edit)).toContain(part);
    const note = callBot.mock.calls.find((c) => c[1] === 'sendMessage')!;
    expect(note[2].chat_id).toBe(42);
    expect(text(note)).toContain('<b>1. 경복궁</b>\n주차: ');
    expect(text(note)).toContain('쉬는 날·시간: 화요일');
    // 배차를 풀 때 이 글도 지워진다
    expect((await db.collection('dispatch_messages').doc('ORD1_42').get()).data().extraMessageIds).toContain(9);
  });
  it('안내가 실패하거나 끝나지 않아도 수락 알림은 먼저 나가고, 못 보낸 것도 알린다', async () => {
    for (const get of [async () => { throw new Error('down'); }, () => new Promise(() => {})]) {
      notify.mockClear();
      seed(city, { 'dispatch_messages/ORD1_42': { status: 'sent' } });
      callBot.mockImplementation(async (...a) => (a[1] === 'sendMessage' ? get() : { result: { message_id: 9 } }));
      const done = accept();
      await vi.waitFor(() => expect(notify).toHaveBeenCalled());
      expect(String(notify.mock.calls[0][1])).toContain('✓ 배차 수락');
      await done;
      callBot.mockImplementation(async () => ({ result: { message_id: 9 } }));
      expect(String(notify.mock.calls[1][1])).toContain('다 보냈는지 모르겠어요');
      expect((await db.collection('bookings').doc('ORD1').get()).data().dispatchStatus).toBe('accepted');
    }
  });
});
