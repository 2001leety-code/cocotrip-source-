/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 배차 글에 들르는 곳 주의할 점 붙이기 (운영자 2026-12-23 "그런거 배차되면 다설명에 넣을수있게해줘").
 * 짐작한 줄이 나가지 않는 것, 안내가 배차나 알림을 막지도 늦추지도 않는 것, 운영자가 고친 말이 앞서는 것을 잠근다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { TOURS } from '../../src/data/tours';
import { charterStopsMemo } from '../../src/lib/charterExtras';
import { STOP_NOTES } from '../../api/_shared/stop-notes-data.js';
import { closedDayNote, isStopClosed } from '../../api/_shared/closed-days.js';
import { LODGING } from '../../api/_shared/dispatch-area.js';
import {
  TOUR_STOPS, bookingStops, mergeStopNotes, stopBriefLines, stopFullBlocks, stopNoteInput, stopReport,
} from '../../api/_shared/stop-notes.js';

const { callBot, sendBotMessage, notify, verifyAdminToken } = vi.hoisted(() => ({
  callBot: vi.fn<(...a: any[]) => Promise<any>>(async () => ({ result: { message_id: 9 } })),
  sendBotMessage: vi.fn<(...a: any[]) => Promise<any>>(async () => ({ ok: true })),
  notify: vi.fn<(...a: any[]) => Promise<any>>(async () => ({})),
  verifyAdminToken: vi.fn(async () => ({ ok: true, uid: 'u', email: 'owner@example.com' })),
}));
let db: any;
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot, sendBotMessage, verifyWebhookSecret: () => true, parseUpdate: () => null }));
vi.mock('../../api/_shared/notify.js', () => ({ notify }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: FakeFieldValue,
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n },
}));

const { buildDispatchText, sendDispatchToDriver, broadcastDispatchToDrivers, stopNoteMessages } = await import('../../api/_shared/dispatch-helpers.js');
const { handleDispatchCommand, handleQuickBookCallback } = await import('../../api/telegram-webhook-admin.js');
const { handleAccept } = await import('../../api/telegram-webhook-driver.js');
const { default: updateBooking } = await import('../../api/admin-update-booking.js');
const { default: stopNotesApi } = await import('../../api/admin-stop-notes.js');

const notes: any = mergeStopNotes();
const CITY = 'Tour: Seoul City Full-Day Tour | 4 pax | EN driver | Pickup: L7 Myeongdong | Notes: none';
const tue = { productType: 'charter_seoul_city', tourDate: '2027-01-12', paxCount: 4, pickupLocation: 'Test Hotel', memo: CITY };
const wed = { ...tue, tourDate: '2027-01-13' };
const ids = (booking: any, n = notes) => bookingStops(booking, n).map((s: any) => s.id);
const text = (call: any[]) => String(call[2].text);
const http = async (handler: any, req: any) => {
  let status = 0; let body = '';
  await handler({ headers: {}, query: {}, ...req }, { writeHead: (s: number) => { status = s; }, end: (b: string) => { body = b; }, setHeader() {} });
  return { status, json: JSON.parse(body) };
};

beforeEach(() => { vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token'); [callBot, sendBotMessage, notify].forEach((m) => m.mockClear()); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('표', () => {
  it('사이트 투어가 들르는 곳과 배차 표가 같다', () => {
    for (const tour of TOURS) {
      const wanted = new Set((TOUR_STOPS as any)[tour.title.en]?.flat());
      const found = new Set<string>();
      for (const stop of tour.stops || []) {
        if (/^점심|집합|드랍오프/.test(stop.name.ko)) continue;
        const parts = stop.name.ko.split(/[·+—]|점심|쇼핑/).map((p) => p.trim()).filter(Boolean);
        const hits = parts.flatMap((p) => ids({ memo: `Stops: ${p}` })).concat(ids({ memo: `Stops: ${stop.name.ko}` }));
        expect(hits.length, `${tour.title.en}: "${stop.name.ko}" 안내가 stop-notes-data.js 에 없다`).toBeGreaterThan(0);
        hits.forEach((id: string) => found.add(id));
      }
      expect([...found].sort(), tour.title.en).toEqual([...wanted].sort());
    }
  });
  it('모든 칸이 짧고, 못 대는 곳에는 까닭이 있고, 공식 주소가 있다', () => {
    for (const [id, n] of Object.entries(STOP_NOTES) as [string, any][]) {
      for (const k of ['parking', 'vanWhy', 'dropoff', 'closed', 'works', 'limits']) expect((n[k] || '').length, `${id}.${k}`).toBeLessThanOrEqual(80);
      if (n.van === 'no' || n.van === 'tight') expect(n.vanWhy, id).toBeTruthy();
      expect(n.src.length, id).toBeGreaterThan(0);
      expect(n.src.every((u: string) => u.startsWith('http')), id).toBe(true);
      // 언론·블로그에서만 본 것은 기사님 글에 못 들어간다
      expect(JSON.stringify([n.parking, n.vanWhy, n.dropoff, n.closed, n.works, n.limits]), id).not.toMatch(/언론|블로그/);
    }
  });
});

describe('쉬는 날', () => {
  it('경복궁: 화요일, 공휴일과 겹치면 열고 다음 평일에 쉼', () => {
    expect(isStopClosed('gyeongbokgung', '2027-01-12')).toBe(true);
    expect(isStopClosed('gyeongbokgung', '2027-01-13')).toBe(false);
    expect(isStopClosed('gyeongbokgung', '2027-02-09')).toBe(false); // 설 대체공휴일 화요일
    expect(isStopClosed('gyeongbokgung', '2027-02-10')).toBe(true);
    expect(isStopClosed('gyeongbokgung', '2027-09-14')).toBe(false); // 추석 연휴 화~목
    expect(isStopClosed('gyeongbokgung', '2027-09-16')).toBe(false);
    expect(isStopClosed('gyeongbokgung', '2027-09-17')).toBe(true);
  });
  it('자갈치 첫째·셋째·다섯째 화요일, DMZ 셔틀 월요일·평일 공휴일, 만천하 화요일(공휴일이면 엶)', () => {
    expect(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26', '2026-12-29'].map((d) => isStopClosed('jagalchi', d))).toEqual([true, false, true, false, true]);
    expect(['2027-01-04', '2027-01-01', '2027-01-05'].map((d) => isStopClosed('third-tunnel', d))).toEqual([true, true, false]);
    expect(['2027-01-05', '2027-02-09'].map((d) => isStopClosed('mancheonha', d))).toEqual([true, false]);
    expect(isStopClosed('myeongdong', '2027-01-05')).toBe(false);
    expect(isStopClosed('gyeongbokgung', '미정')).toBe(false);
  });
});

describe('어디를 들르는지', () => {
  it('손님 호텔이나 동네 이름으로 짐작하지 않는다', () => {
    expect(ids({ productType: 'airport_icn_seoul', pickupLocation: 'ICN', dropoffLocation: 'L7 Myeongdong', memo: 'Notes: our hotel is in Myeongdong' })).toEqual([]);
    expect(ids({ productType: 'charter_seoul_suburb', memo: 'Notes: none' })).toEqual([]);
    expect(ids({ dropoffLocation: 'Haeundae Grand Hotel' })).toEqual([]);
    expect(ids({ memo: 'Notes: 경기 전에 도착, 3월 지나서도 가능' })).toEqual([]);
    expect(ids({ memo: 'Charter: Gyeongbokgung Stay Hotel → Gangneung | 4 pax' })).toEqual([]);
  });
  it('차터에서 고르거나 적은 곳을 네 나라 말로 찾는다', () => {
    expect(ids({ memo: 'Stops: 해동용궁사, 해운대' })).toEqual(['yonggungsa', 'haeundae']);
    expect(ids({ memo: 'Charter: ICN → Nami Island | 3 pax | Notes: 景福宮 と Seoul Tower も' }).sort()).toEqual(['gyeongbokgung', 'n-seoul-tower', 'nami-island']);
    expect(ids({ dispatchMemo: '자갈치 들렀다 가기' })).toEqual(['jagalchi']);
  });
  it('손님이 메모를 고쳐 적어도 처음 투어를 안다', () => {
    expect(ids({ ...wed, memo: '늦게 출발하고 싶어요', modifications: [{ changes: { memo: { from: CITY, to: '늦게' } } }] })).toContain('gyeongbokgung');
  });
  it('여러 날 투어는 그날그날 쉬는 곳을 본다. 어느 날 가는지 모르면 여행 날짜 가운데 쉬는 날을 알려 준다', () => {
    const multi = stopReport({ memo: 'Tour: Korea Multi-City 3D2N (Seoul · Gyeongju · Busan) | 4 pax', tourDate: '2027-01-03' }, notes); // 일·월·화
    expect(multi.find((s: any) => s.id === 'jagalchi')).toMatchObject({ offDays: ['2027-01-05'] });
    expect(multi.find((s: any) => s.id === 'gyeongbokgung').why).toBe('');
    const loose = stopReport({ memo: 'Stops: 경복궁 | Last day: 2027-01-13', tourDate: '2027-01-11' }, notes)[0];
    expect(loose).toMatchObject({ why: '1/12(화) 쉬는 날' });
    // 하루 코스 상품이라도 여행이 여러 날이면 고른 곳은 끝 날까지 본다. 쉬는 날이 많으면 몇 날 더 있는지 적는다
    const dmz = stopReport({ productType: 'charter_dmz', memo: 'Stops: 경복궁 | Last day: 2027-02-16', tourDate: '2027-01-12' }, notes);
    expect(dmz.find((s: any) => s.id === 'gyeongbokgung').why).toContain('외 ');
  });
  it('차터 경유지 이름이 메모에 남는다', () => {
    expect(charterStopsMemo({ service: 'multi_day', waypoints: [{ lat: 1, lng: 2, name: '남이섬 | x, y' }, { lat: 1, lng: 2, address: 'Seorak-ro 1' }] })).toBe('Stops: 남이섬 x y, Seorak-ro 1');
    expect(charterStopsMemo({ service: 'day_tour', waypoints: [{ lat: 1, lng: 2, name: '남이섬' }] })).toBe('');
  });
});

describe('운영자가 고친 말', () => {
  it('고친 칸만 바뀌고, 꼭 알릴 말이 맨 앞에 간다', () => {
    const mine: any = mergeStopNotes({ gyeongbokgung: { tell: '주차장이 아주 좁아요', parking: '' } });
    const report = stopReport(wed, mine);
    expect(stopBriefLines(report)[0]).toBe('• 경복궁: 주차장이 아주 좁아요');
    const block = stopFullBlocks(report)[0];
    expect(block).toMatch(/^1\. 경복궁\n주차장이 아주 좁아요\n/);
    expect(block).not.toContain('\n주차: ');
    expect(block).toContain('내려 줄 곳:');
  });
  it('큰 차 자리만 골라도 기사님 글에 그 뜻이 간다', () => {
    const line = (saved: any) => [stopBriefLines(stopReport(wed, mergeStopNotes({ gyeongbokgung: saved } as any)))[0], stopFullBlocks(stopReport(wed, mergeStopNotes({ gyeongbokgung: saved } as any)))[0]];
    for (const text of line({ van: 'no' })) expect(text).toContain('큰 차 못 댐');
    for (const text of line({ van: 'tight', tell: '동문으로' })) expect(text).toMatch(/동문으로[^]*큰 차 자리가 빠듯함/);
    const tower = stopFullBlocks(stopReport(wed, mergeStopNotes({ 'n-seoul-tower': { van: 'ok' } } as any))).find((b: string) => b.includes('N서울타워'));
    expect(tower).toContain('큰 차: 댈 수 있음');
    expect(tower).not.toContain('못 올라감');
  });
  it('DMZ 쉬는 날 글은 투어 안내문과 같은 표에서 온다', () => {
    const said = closedDayNote('charter_dmz', { pickAnother: false })!.ko;
    for (const id of ['third-tunnel', 'dora-observatory', 'tongilchon']) expect(notes[id].closed, id).toBe(said);
  });
  it('비발디파크의 다른 시설을 스노위랜드로 보지 않는다', () => {
    expect(ids({ memo: 'Stops: Vivaldi Park Ocean World' })).toEqual([]);
    expect(ids({ memo: 'Stops: 비발디파크 오션월드, 비발디파크 스노위랜드' })).toEqual(['snowy-land']);
  });
  it('잠시 닫는 기간과 새 장소', () => {
    const mine: any = mergeStopNotes({ bukchon: { shut: { from: '2027-01-10', to: '2027-01-20' } }, 'own-1': { name: '비밀 카페', aliases: ['비밀 카페', 'secret cafe'], tell: '골목이 좁아요' } });
    expect(stopReport(wed, mine).filter((s: any) => s.why).map((s: any) => s.id)).toEqual(['bukchon']);
    expect(ids({ memo: 'Notes: Secret Cafe please' }, mine)).toEqual(['own-1']);
  });
  it('쉬는 날을 직접 고치면 우리 요일 규칙이 틀린 말을 더하지 않는다', () => {
    const same: any = mergeStopNotes({ gyeongbokgung: { closed: (STOP_NOTES as any).gyeongbokgung.closed } });
    expect(stopReport(tue, same)[0].why).toContain('쉬는 날');
    const mine: any = mergeStopNotes({ gyeongbokgung: { closed: '월요일' } });
    expect(stopReport(tue, mine)[0].why).toBe('');
    expect(stopFullBlocks(stopReport(tue, mine))[0]).toContain('쉬는 날·시간: 월요일');
  });
  it('이상한 값은 받지 않는다', () => {
    expect(stopNoteInput('gyeongbokgung', { van: 'huge' }).error).toBeTruthy();
    expect(stopNoteInput('gyeongbokgung', { tell: 'x'.repeat(301) }).error).toBeTruthy();
    expect(stopNoteInput('gyeongbokgung', { shut: { from: '2027-02-01', to: '2027-01-01' } }).error).toBeTruthy();
    expect(stopNoteInput('own-1', { tell: '이름 없음' }).error).toBeTruthy();
    expect(stopNoteInput('gyeongbokgung', { name: '바꾸기', evil: 1, tell: ' 좁아요 ' }).value).toEqual({ tell: '좁아요' });
  });
});

describe('이름만 같은 다른 곳', () => {
  it('다른 도시의 가게, 역, 지점은 들르는 곳이 아니다', () => {
    for (const place of ['Gwangjang Market Busan', '자갈치 횟집 (서울 강남구)', 'Haeundae Beach Bar Seoul Gangnam', '경복궁역', 'Gyeongbokgung Station', '광장시장 부산점', 'Gyeongbokgung Restaurant', '남산타워 근처 식당', 'Bar near N Seoul Tower']) {
      expect(ids({ dropoffLocation: place }), place).toEqual([]);
      expect(ids({ memo: `Stops: ${place}` }), place).toEqual([]);
    }
    expect(ids({ dropoffLocation: 'Gyeongbokgung Palace (161 Sajik-ro, Jongno-gu, Seoul)' })).toEqual(['gyeongbokgung']);
    expect(ids({ memo: 'Stops: 부산 자갈치시장, DMZ Third Tunnel' })).toEqual(['jagalchi', 'third-tunnel']);
  });
  it('적은 글의 숙소 이야기는 빼고, 나머지는 메모에서 봤다고 밝힌다', () => {
    for (const note of ['경복궁 게스트하우스에 묵어요', '경복궁 근처 호텔이에요', 'our hotel is near Gyeongbokgung', 'Gyeongbokgung Grand Hotel']) expect(ids({ memo: `Notes: ${note}` }), note).toEqual([]);
    expect(stopReport({ memo: 'Notes: 경복궁 보고 호텔로' }, notes)[0].name).toBe('경복궁 (메모에 나온 곳)');
  });
  it('봇 빠른 등록의 메모도 읽고, 자동 배차가 앞에 붙인 공항 줄은 건너뛴다', () => {
    expect(ids({ memo: '경복궁 경유' })).toEqual(['gyeongbokgung']);
    expect(ids({ memo: 'Phone: +82 1000000000 | Pickup: 경복궁 앞' })).toEqual([]);
    expect(ids({ memo: `✈ 터미널 T1 · 편명 ZZ001 | ${CITY}` })).toEqual(ids({ memo: CITY }));
  });
});

describe('숙소와 손님 글', () => {
  it('숙소 이름에 든 관광지는 들르는 곳이 아니다', () => {
    for (const dropoffLocation of ['Gyeongbokgung Guesthouse 12-3', 'Hotel near Bulguksa, Gyeongju']) expect(stopReport({ tourDate: '2027-01-12', dropoffLocation }, notes)).toEqual([]);
    expect(stopReport({ tourDate: '2027-01-12', dropoffLocation: 'Gyeongbokgung Palace' }, notes).map((s: any) => s.id)).toEqual(['gyeongbokgung']);
    for (const note of Object.values(STOP_NOTES) as any[]) for (const word of [note.name, ...note.aliases]) expect(LODGING.test(word), word).toBe(false);
  });
  it('수락 전 글에는 손님이 적은 들르는 곳이 그대로 나가지 않고, 우리 표의 이름만 나간다', async () => {
    const b = { productType: 'charter_custom', tourDate: '2027-01-13', paxCount: 2, memo: 'Phone: +82 1000000000 | Stops: Gwangjang Market, Fixture Friend House | Notes: N Seoul Tower, room 1201' };
    db = createFakeFirestore({ 'bookings/ORD1': b });
    await sendDispatchToDriver({ orderID: 'ORD1', booking: b, driverChatId: '42', driver: { name: '기사', active: true } });
    const t = text(callBot.mock.calls[0]);
    expect(t).toContain('• 광장시장: ');
    expect(t).not.toMatch(/Fixture|1201|1000000000/);
  });
});

describe('기사님께 가는 글', () => {
  const driver = { name: '기사', active: true };
  const seed = (booking: any, more = {}) => { db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': driver, ...more }); };

  it('수락 전 글에는 곳마다 한 줄, 고친 말은 HTML 이 되지 않는다', async () => {
    seed(wed, { 'stop_notes/gyeongbokgung': { tell: '<b>좁음</b>' } });
    expect((await sendDispatchToDriver({ orderID: 'ORD1', booking: wed, driverChatId: '42' })).ok).toBe(true);
    const t = text(callBot.mock.calls[0]);
    expect(t).toContain('<b>가는 곳 주의</b>\n• 경복궁: &lt;b&gt;좁음&lt;/b&gt;\n');
    expect(t).toContain('• N서울타워(남산): ');
    expect(t).not.toContain('내려 줄 곳:');
    expect(t.length).toBeLessThan(1500);
  });
  it('아는 곳이 없으면 줄이 없다', async () => {
    const b = { productType: 'airport_icn_seoul', tourDate: '2027-01-12', paxCount: 2, pickupLocation: 'ICN T1' };
    seed(b);
    await sendDispatchToDriver({ orderID: 'ORD1', booking: b, driverChatId: '42' });
    expect(text(callBot.mock.calls[0])).not.toMatch(/가는 곳/);
  });
  it('그날 쉬는 곳이 있어도 배차는 나가고, 운영자에게 알릴 말이 돌아온다', async () => {
    seed(tue);
    const one = await sendDispatchToDriver({ orderID: 'ORD1', booking: tue, driverChatId: '42' });
    const all = await broadcastDispatchToDrivers({ orderID: 'ORD1', booking: tue });
    expect([one.ok, all.ok, all.sent]).toEqual([true, true, 1]);
    for (const r of [one, all]) expect(r.notice).toContain('• 경복궁: 1/12(화) 쉬는 날');
    expect(text(callBot.mock.calls[0])).toContain('• 경복궁: ⚠️ 1/12(화) 쉬는 날');
    await handleDispatchCommand('admin', { chatId: 1, args: ['ORD1', '42'] });
    expect(String(sendBotMessage.mock.calls.at(-1)![2])).toMatch(/배차 발송 완료[^]*경복궁: 1\/12\(화\) 쉬는 날/);
  });
  it('운영자가 새로 넣은 장소는 수락한 기사에게만 보인다', async () => {
    const b = { ...wed, memo: 'Stops: Fixture Hotel, 경복궁' };
    seed(b, { 'stop_notes/own-1': { name: 'Fixture Hotel', aliases: ['fixture hotel'], tell: '정문 앞 정차 금지', van: 'no' } });
    await sendDispatchToDriver({ orderID: 'ORD1', booking: b, driverChatId: '42' });
    expect(text(callBot.mock.calls[0])).not.toMatch(/Fixture|정차 금지/);
    await handleAccept('tok', { chatId: 42, callbackId: 'c' }, db.collection('dispatch_messages').doc('ORD1_42'), { driverName: '기사', driverChatId: 42 }, 'ORD1');
    expect(callBot.mock.calls.slice(1).map(text).join()).toContain('정차 금지');
  });
  it('빠른 예약 배차: 쉬는 곳 알림이 글이 안 가면 단추 응답 창에라도 뜬다', async () => {
    const press = () => handleQuickBookCallback('admin', { chatId: 1, callbackId: 'c', messageId: 7, callbackData: 'qb_dispatch:ORD1:42' });
    const quick = { status: 'confirmed', tourDate: '2027-01-12', paxCount: 2, memo: '경복궁 경유' };
    seed(quick);
    await press();
    expect(String(sendBotMessage.mock.calls[0][2])).toContain('경복궁 (메모에 나온 곳): 1/12(화) 쉬는 날');
    seed(quick); callBot.mockClear();
    sendBotMessage.mockRejectedValueOnce(new Error('down'));
    await press();
    expect(callBot.mock.calls.find((c) => c[1] === 'answerCallbackQuery')![2]).toMatchObject({ show_alert: true, text: expect.stringContaining('쉬는 곳') });
  });
  it('고친 말을 못 읽거나 늦으면 안내 없이 바로 보내고, 못 붙였다고 알린다', async () => {
    for (const get of [async () => { throw new Error('down'); }, () => new Promise(() => {})]) {
      callBot.mockClear();
      seed(tue);
      const real = db.collection.bind(db);
      db.collection = (name: string) => (name === 'stop_notes' ? { get } : real(name));
      const started = Date.now();
      const r = await sendDispatchToDriver({ orderID: 'ORD1', booking: tue, driverChatId: '42' });
      expect(Date.now() - started).toBeLessThan(4000);
      expect([r.ok, r.notice]).toEqual([true, expect.stringContaining('안내를 못 붙이고')]);
      expect(text(callBot.mock.calls[0])).not.toMatch(/가는 곳/);
    }
  });
  it('자동 배차가 넘긴 값이 달라도 저장된 예약으로 찾는다', async () => {
    seed({ ...tue, memo: '늦게 출발', modifications: [{ changes: { memo: { from: CITY, to: '늦게 출발' } } }] });
    const r = await sendDispatchToDriver({ orderID: 'ORD1', booking: { ...tue, memo: '늦게 출발' }, driverChatId: '42' });
    expect(r.notice).toContain('경복궁');
  });
  it('들르는 곳이 아주 많아도 배차 글이 한 통을 넘지 않는다', () => {
    const long: any = mergeStopNotes(Object.fromEntries(Object.keys(STOP_NOTES).map((id) => [id, { tell: '<'.repeat(300) }])));
    const b = { memo: `Stops: ${Object.values(STOP_NOTES).map((n: any) => n.name).join(', ')}`, tourDate: '2027-01-13' };
    const out = buildDispatchText('ORD1', b, stopReport(b, long));
    expect(out.length).toBeLessThan(4096);
    expect(out).toContain('나머지는 수락하시면');
  });
  it('수락하면 날짜·타는 곳·메모가 남고, 가는 곳 안내가 따로 간다', async () => {
    seed({ ...wed, dispatchMemo: '정문 앞에서 기다려 주세요' }, { 'dispatch_messages/ORD1_42': { status: 'sent' } });
    const d = { driverName: '기사', driverChatId: 42, telegramMessageId: 5 };
    await handleAccept('tok', { chatId: 42, callbackId: 'c' }, db.collection('dispatch_messages').doc('ORD1_42'), d, 'ORD1');
    const edit = callBot.mock.calls.find((c) => c[1] === 'editMessageText')!;
    for (const part of ['날짜: 2027-01-13', '픽업: Test Hotel', '운영자 안내: 정문 앞에서 기다려 주세요', '1개월']) expect(text(edit)).toContain(part);
    const note = callBot.mock.calls.find((c) => c[1] === 'sendMessage')!;
    expect(note[2].chat_id).toBe(42);
    expect(text(note)).toContain('<b>1. 경복궁</b>\n주차: ');
    expect(text(note)).not.toContain('Test Hotel');
  });
  it('안내를 못 보내도 수락은 그대로고 운영자에게 알린다', async () => {
    seed(wed, { 'dispatch_messages/ORD1_42': { status: 'sent' } });
    callBot.mockImplementation(async (...a: any[]) => { if (a[1] === 'sendMessage') throw new Error('down'); return { result: {} } as any; });
    await handleAccept('tok', { chatId: 42, callbackId: 'c' }, db.collection('dispatch_messages').doc('ORD1_42'), { driverName: '기사', driverChatId: 42 }, 'ORD1');
    callBot.mockImplementation(async () => ({ result: { message_id: 9 } }));
    expect((await db.collection('bookings').doc('ORD1').get()).data().dispatchStatus).toBe('accepted');
    expect(String(notify.mock.calls.at(-1)![1])).toContain('다 보냈는지 모르겠어요');
  });
  it('안내가 끝나지 않아도 수락 알림은 먼저 나간다', async () => {
    seed(wed, { 'dispatch_messages/ORD1_42': { status: 'sent' } });
    const real = db.collection.bind(db);
    db.collection = (name: string) => (name === 'stop_notes' ? { get: () => new Promise(() => {}) } : real(name));
    const done = handleAccept('tok', { chatId: 42, callbackId: 'c' }, db.collection('dispatch_messages').doc('ORD1_42'), { driverName: '기사', driverChatId: 42 }, 'ORD1');
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    expect(String(notify.mock.calls[0][1])).toContain('✓ 배차 수락');
    await done;
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it('곳이 아주 많으면 여러 통으로 나눈다', () => {
    const memo = `Stops: ${Object.values(STOP_NOTES).map((n: any) => n.name).join(', ')}`;
    const out = stopNoteMessages(stopReport({ memo, tourDate: '2027-01-13' }, notes));
    expect(out.length).toBeGreaterThan(1);
    expect(out.every((m: string) => m.length < 4096)).toBe(true);
  });
});

describe('관리자 화면이 부르는 곳', () => {
  const post = (body: any) => ({ method: 'POST', body });
  it('배차 저장: 쉬는 곳이 있어도 보내고 알려 준다. 비운 배차 메모는 옛것이 다시 가지 않는다', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': { ...tue, dispatchMemo: '남이섬' }, 'drivers/42': { name: '기사', active: true } });
    const r = await http(updateBooking, post({ orderID: 'ORD1', action: 'dispatch', driverChatId: '42', dispatchMemo: '' }));
    expect(r.status).toBe(200);
    expect(r.json.data.notice).toContain('경복궁');
    expect(text(callBot.mock.calls[0])).not.toContain('남이섬');
    expect(String(notify.mock.calls.at(-1)![1])).toContain('경복궁: 1/12(화) 쉬는 날');
  });
  it('잠시 닫는 기간에서 끝 날만 지우면 옛 끝 날이 남지 않는다', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': wed });
    await http(stopNotesApi, post({ id: 'bukchon', fields: { shut: { from: '2027-01-01', to: '2027-01-05' } } }));
    const r = await http(stopNotesApi, post({ id: 'bukchon', fields: { shut: { from: '2027-01-01', to: '' } } }));
    expect(r.json.stop.shut.to).toBe('');
    expect((await http(stopNotesApi, { method: 'GET', query: { orderID: 'ORD1' } })).json.closed.map((c: any) => c.id)).toEqual(['bukchon']);
    expect((await http(stopNotesApi, post({ id: 'bukchon', fields: { shut: { from: '', to: '' } } }))).json.stop.shut).toBeNull();
  });
  it('안내 고치기: 저장, 미리 보기, 되돌리기, 새 장소', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': tue });
    const saved = await http(stopNotesApi, post({ id: 'gyeongbokgung', fields: { tell: '동쪽 문으로' } }));
    expect(saved.json.stop).toMatchObject({ tell: '동쪽 문으로', edited: ['tell'] });
    const seen = await http(stopNotesApi, { method: 'GET', query: { orderID: 'ORD1', memo: '자갈치' } });
    expect(seen.json.closed.map((c: any) => c.id)).toEqual(['gyeongbokgung']);
    expect(seen.json.brief[0]).toContain('동쪽 문으로');
    expect(seen.json.full.at(-1)).toContain('자갈치시장');
    expect((await http(stopNotesApi, post({ id: 'gyeongbokgung', reset: true }))).json.stop.tell).toBe('');
    const made = await http(stopNotesApi, post({ create: true, fields: { name: '비밀 카페', aliases: ['secret cafe'] } }));
    expect(made.json.stop).toMatchObject({ name: '비밀 카페', added: true });
    expect((await http(stopNotesApi, post({ id: 'own-gone', fields: { name: '없던 곳' } }))).status).toBe(404);
  });
  it('관리자가 아니면 아무것도 못 본다', async () => {
    verifyAdminToken.mockResolvedValueOnce({ ok: false, status: 401, error: 'no' } as any);
    expect((await http(stopNotesApi, { method: 'GET' })).status).toBe(401);
  });
});
