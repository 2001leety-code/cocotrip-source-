/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 배차 글에 들르는 곳 주의할 점 붙이기 (운영자 2026-12-23 "그런거 배차되면 다설명에 넣을수있게해줘").
 * 이름이 똑같은 곳에만 붙는 것, 운영자가 적은 말이 수락 전에 나가지 않는 것, 안내가 배차나 알림을 막지도 늦추지도 않는 것을 잠근다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { TOURS } from '../../src/data/tours';
import { charterStopsMemo } from '../../src/lib/charterExtras';
import { STOP_NOTES } from '../../api/_shared/stop-notes-data.js';
import { closedDayNote, isStopClosed } from '../../api/_shared/closed-days.js';
import { NOTE_FIELDS, TOUR_STOPS, bookingStops, closedNotice, mergeStopNotes, stopBriefLines, stopFullBlocks, stopNoteInput } from '../../api/_shared/stop-notes.js';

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
const { handleDispatchCommand, handleBroadcastDispatchCommand, handleRedispatchCommand, handleQuickBookCallback } = await import('../../api/telegram-webhook-admin.js');
const { handleAccept } = await import('../../api/telegram-webhook-driver.js');
const { default: updateBooking } = await import('../../api/admin-update-booking.js');
const { default: stopNotesApi } = await import('../../api/admin-stop-notes.js');

const notes: any = mergeStopNotes();
const CITY = 'Tour: Seoul City Full-Day Tour | 4 pax | EN driver | Pickup: L7 Myeongdong | Notes: none';
const city = { productType: 'charter_seoul_city', tourDate: '2027-01-13', paxCount: 4, pickupLocation: 'Test Hotel', memo: CITY };
const ids = (booking: any, n = notes) => bookingStops(booking, n).map((s: any) => s.id);
/** 화면이 보내는 꼴: 보이는 칸 모두 */
const form = (id: string, change: any = {}) => ({ ...Object.fromEntries(NOTE_FIELDS.map(([k]: any) => [k, notes[id]?.[k] || ''])), van: notes[id]?.van || 'unknown', ...change });
const text = (call: any[]) => String(call[2].text);
const http = async (handler: any, req: any) => {
  let status = 0; let body = '';
  await handler({ headers: {}, query: {}, ...req }, { writeHead: (s: number) => { status = s; }, end: (b: string) => { body = b; }, setHeader() {} });
  return { status, json: JSON.parse(body) };
};

beforeEach(() => { vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token'); [callBot, sendBotMessage, notify].forEach((m) => m.mockClear()); });
afterEach(() => { vi.unstubAllEnvs(); });

/** 사이트 일정에는 있지만 장소 이름이 아니거나 다른 곳의 이름이라 표에 넣지 않는 말. 이 시험에서만 쓴다. */
const SITE_WORDS: Record<string, string[]> = { bukchon: ['북촌'], 'banpo-hangang': ['반포대교'], palgakjeong: ['북악스카이웨이'], insadong: ['쌈지길'], 'chuncheon-dakgalbi': ['춘천 닭갈비'], mancheonha: ['만천하'], jagalchi: ['자갈치'], yongdusan: ['용두산'] };

describe('표', () => {
  it('사이트 투어가 들르는 곳과 배차 표가 같다', () => {
    const flat = (t: string) => t.toLowerCase().replace(/\s/g, '');
    for (const tour of TOURS) {
      const found = new Set<string>();
      for (const stop of tour.stops || []) {
        if (/^점심|집합|드랍오프/.test(stop.name.ko)) continue;
        const parts = stop.name.ko.split(/[·+—]|점심|쇼핑/).map((part) => part.trim());
        const hits = Object.values(notes).filter((n: any) => [...n.aliases, ...(SITE_WORDS[n.id] || [])].some((a: string) => flat(stop.name.ko).includes(flat(a))) || (n.area || []).some((a: string) => parts.includes(a)));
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
      for (const [k] of NOTE_FIELDS) expect((n[k] || '').length, `${id}.${k}`).toBeLessThanOrEqual(80);
      if (n.van === 'no' || n.van === 'tight') expect(n.vanWhy, id).toBeTruthy();
      expect(n.src.length, id).toBeGreaterThan(0);
      expect(n.src.every((u: string) => u.startsWith('http')), id).toBe(true);
      // 언론·블로그에서만 본 것은 기사님 글에 못 들어간다
      expect(JSON.stringify([n.parking, n.vanWhy, n.dropoff, n.closed, n.works, n.limits]), id).not.toMatch(/언론|블로그/);
      for (const name of [...n.aliases, ...(n.area || [])]) { expect(seen.get(name) || id, name).toBe(id); seen.set(name, id); expect(ids({ dropoffLocation: name }), name).toEqual([id]); }
    }
  });
  it('DMZ 쉬는 날 글은 투어 안내문과 같은 표에서 온다', () => {
    for (const id of ['third-tunnel', 'dora-observatory', 'tongilchon']) expect(notes[id].closed, id).toBe(closedDayNote('charter_dmz', { pickAnother: false })!.ko);
  });
});

describe('어디를 들르는지', () => {
  it('고른 이름이 표의 이름과 똑같을 때만 찾는다', () => {
    expect(ids({ memo: 'Stops: 해동 용궁사, Haeundae Beach, Gyeongbokgung Palace, 자갈치시장' })).toEqual(['yonggungsa', 'haeundae', 'gyeongbokgung', 'jagalchi']);
    expect(ids({ memo: 'Charter: ICN → Nami Island | 3 pax' })).toEqual(['nami-island']);
    for (const place of ['경복궁역', 'Gyeongbokgung Station', 'Gyeongbokgung Guesthouse', '광장시장 부산점', 'Haeundae Grand Hotel', 'Hotel near Bulguksa', '남산타워 근처 식당', 'Vivaldi Park Ocean World', '남산', '팔각정', '북악산로', '세빛섬', '반포대교', '설악산국립공원', '전동성당', '춘천 명동', '쌈지길', '경복궁-역', 'Gwangjang Market Busan', '']) {
      expect(ids({ dropoffLocation: place, memo: `Stops: ${place}` }), place).toEqual([]);
    }
  });
  it('제 이름이 똑같은 곳이 다른 이름보다 먼저이고, 두 곳이 같은 이름을 쓰면 짐작하지 않는다', () => {
    const more = mergeStopNotes({ 'own-1': { name: '서울타워', aliases: ['황리단길 카페', '첨성대 옆'] }, 'own-2': { name: '첨성대 카페', aliases: ['황리단길 카페'] } });
    expect(ids({ dropoffLocation: '서울타워' }, more)).toEqual(['own-1']);
    expect(ids({ dropoffLocation: '황리단길 카페' }, more)).toEqual([]);
    expect(ids({ dropoffLocation: '첨성대 옆' }, more)).toEqual(['own-1']);
    expect(ids({ dropoffLocation: '용궁사' }, more)).toEqual([]);
    expect(ids({ dropoffLocation: '광장시장' }, mergeStopNotes({ 'own-3': { name: '광장시장' } }))).toEqual([]);
  });
  it('적은 글, 배차 메모, 타는 곳에서는 짐작하지 않는다', () => {
    expect(ids({ pickupLocation: '경복궁', dispatchMemo: '경복궁', memo: 'Name: 경복궁 | Notes: 경복궁' })).toEqual([]);
    expect(ids({ memo: '경복궁 경유' })).toEqual([]);
    expect(ids({ memo: 'Tour: Fixture | 2 pax' })).toEqual([]);
  });
  it('손님이 메모를 고쳐 적어도 처음 투어를 알고, 앞에 붙은 공항 줄은 건너뛴다', () => {
    expect(ids({ ...city, memo: '늦게 출발', modifications: [{ changes: { memo: { from: CITY, to: '늦게 출발' } } }] })).toEqual(ids(city));
    expect(ids({ memo: `✈ 터미널 T1 · 편명 ZZ001 | ${CITY}` })).toEqual(ids(city));
  });
  it('차터 경유지 이름이 메모에 남는다', () => {
    expect(charterStopsMemo({ service: 'multi_day', waypoints: [{ lat: 1, lng: 2, name: '남이섬 | x, y' }, { lat: 1, lng: 2, address: 'Seorak-ro 1' }] })).toBe('Stops: 남이섬 x y, Seorak-ro 1');
    expect(charterStopsMemo({ service: 'day_tour', waypoints: [{ lat: 1, lng: 2, name: '남이섬' }] })).toBe('');
  });
});

describe('운영자가 고친 말', () => {
  const saved = (id: string, change: any) => mergeStopNotes({ [id]: stopNoteInput(id, form(id, change)).value } as any);
  it('고친 글이 통째로 대신하고, 수락 전에는 말이 있다는 것만 보인다', () => {
    const mine = saved('n-seoul-tower', { tell: '동쪽 정문', parking: '', works: '' });
    const stops = bookingStops(city, mine);
    expect(stopBriefLines(stops)).toContain('• N서울타워(남산): 운영자 안내 있음 (수락하면 보입니다)');
    expect(stopBriefLines(stops).join()).not.toMatch(/동쪽 정문/);
    const block = stopFullBlocks(stops).find((b: string) => b.includes('N서울타워'))!;
    expect(block).toMatch(/^5\. N서울타워\(남산\)\n동쪽 정문\n큰 차: 못 댐\. /);
    expect(block).not.toMatch(/주차: |공사: /);
  });
  it('큰 차 자리만 골라도 뜻이 가고, 화면에서 본 글이 그대로 저장된다', () => {
    const block = (id: string, change: any) => stopFullBlocks([(saved(id, change) as any)[id]])[0];
    expect(block('n-seoul-tower', { van: 'ok', vanWhy: '' })).toContain('큰 차: 댈 수 있음\n');
    expect(stopNoteInput('third-tunnel', form('third-tunnel', { van: 'ok' })).value).toEqual(form('third-tunnel', { van: 'ok' }));
    expect(block('gyeongbokgung', { van: 'no' })).toMatch(/큰 차: 못 댐\n/);
    expect(block('gyeongbokgung', { van: 'tight', vanWhy: '버스가 많아요' })).toContain('큰 차: 자리가 빠듯함. 버스가 많아요');
  });
  it('손님 연락처는 받지 않고, 시설 번호와 날짜와 요금은 받는다', () => {
    const save = (tell: string) => stopNoteInput('gyeongbokgung', form('gyeongbokgung', { tell })).error;
    for (const bad of ['010-0000-0000 손님', '01000000000', '010 0000 0000', '+1 (000) 000-0000', '+65 0000 0000', '０１０-0000-0000', '(010) 0000-0000', '카톡 guest@example.com', '02-000-0000', '031) 000-0000', '0000-0000', '000-0000', '010/0000/0000', '010 – 0000 – 0000', '010,0000,0000', '010~0000~0000', '2010-0000', '2012-2034', '2010-12-01-00', '010:0000:0000', '00000000', '02-3783-5900', 'guest @ example.com']) expect(save(bad), bad).toContain('적을 수 없어요');
    for (const fine of ['문의 1330', '2026-12-01 ~ 2027-02-28 공사', '2026-06-08부터 공사', '12월 1일부터 2027년 2월 28일까지 공사', '06~24시, 5분 400원, 하루 14,400원', '09:00-18:00', '소형 2,000 / 대형 4,000원', '주차장 1,500대', '2026년 12월']) expect(save(fine), fine).toBeUndefined();
    for (const id of Object.keys(STOP_NOTES)) expect(stopNoteInput(id, form(id)).error, id).toBeUndefined();
    expect(stopNoteInput('own-1', form('own-1', { name: '카페 010-0000-0000' })).error).toBeTruthy();
    expect(stopNoteInput('own-1', form('own-1', { name: '카페', aliases: ['010-0000-0000'] })).error).toBeTruthy();
  });
  it('저장된 글이나 장소 이름에 연락처가 남아 있으면 그 숫자만 빼고, 나머지 안내는 그대로 간다', () => {
    const stored: any = mergeStopNotes({
      palgakjeong: { ...form('palgakjeong'), tell: '문의 010-0000-0000 김', works: '2026-06-08부터 2026-12-31까지 공사' },
      'own-1': { name: '카페 010 0000 0000', aliases: ['카페'], tell: '골목 안쪽, guest@example.com', van: 'ok' },
    });
    const [pavilion, cafe] = stopFullBlocks([stored.palgakjeong, stored['own-1']]);
    expect(pavilion).toContain('문의 (번호 뺌) 김');
    expect(pavilion).toContain('공사: 2026-06-08부터 2026-12-31까지 공사');
    expect(pavilion).toContain('070-8676-1101');
    expect(cafe).toContain('2. 카페 (번호 뺌)\n골목 안쪽, (메일 뺌)');
    for (const id of Object.keys(STOP_NOTES)) expect(stopFullBlocks([(mergeStopNotes({ [id]: form(id) }) as any)[id]])[0], id).not.toContain('뺌)');
  });
  it('이상하거나 빠진 값은 받지 않는다', () => {
    for (const bad of [{ van: 'huge' }, { tell: 'x'.repeat(301) }, { tell: undefined }]) expect(stopNoteInput('gyeongbokgung', form('gyeongbokgung', bad)).error, JSON.stringify(bad)).toBeTruthy();
    expect(stopNoteInput('own-1', form('own-1')).error).toBeTruthy();
    expect(stopNoteInput('gyeongbokgung', form('gyeongbokgung', { name: '바꾸기', evil: 1, tell: ' 좁아요 ' })).value).not.toMatchObject({ name: expect.anything() });
  });
});

describe('가는 날에 쉬는 곳', () => {
  it('경복궁: 화요일, 공휴일과 겹치면 열고 다음 평일에 쉼', () => {
    const days = { '2027-01-12': true, '2027-01-13': false, '2027-02-09': false, '2027-02-10': true, '2027-09-14': false, '2027-09-16': false, '2027-09-17': true, 미정: false };
    for (const [day, closed] of Object.entries(days)) expect(isStopClosed('gyeongbokgung', day), day).toBe(closed);
  });
  it('자갈치 첫째·셋째·다섯째 화요일, DMZ 셔틀 월요일·평일 공휴일, 만천하 화요일(공휴일이면 엶)', () => {
    expect(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26', '2026-12-29'].map((d) => isStopClosed('jagalchi', d))).toEqual([true, false, true, false, true]);
    expect(['2027-01-04', '2027-01-01', '2027-01-05'].map((d) => isStopClosed('third-tunnel', d))).toEqual([true, true, false]);
    expect(['2027-01-05', '2027-02-09'].map((d) => isStopClosed('mancheonha', d))).toEqual([true, false]);
    expect(isStopClosed('myeongdong', '2027-01-05')).toBe(false);
  });
  it('운영자에게 어느 곳이 언제 쉬는지 말한다. 여러 날이면 여행 날짜를 모두 본다', () => {
    expect(closedNotice(city)).toBe('');
    expect(closedNotice({ ...city, tourDate: '2027-01-12' })).toContain('가는 날에 쉬는 곳이 있어요: 경복궁(1월 12일 화요일)');
    expect(closedNotice({ tourDate: '2027-01-11', memo: 'Charter: 3 pax | Last day: 2027-01-12 | Stops: 경복궁' })).toContain('여행 날짜 가운데 쉬는 곳이 있어요: 경복궁(1월 12일 화요일)');
    expect(closedNotice({ tourDate: '2027-01-11', memo: 'Tour: Korea Multi-City 3D2N (Seoul · Gyeongju · Busan) | 2 pax' })).toContain('경복궁(1월 12일 화요일)');
    expect(closedNotice({ ...city, tourDate: '' })).toBe('');
  });
});

describe('기사님께 가는 글', () => {
  const driver = { name: '기사', active: true };
  const seed = (booking: any, more = {}) => { db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': driver, ...more }); };
  const send = (booking: any) => sendDispatchToDriver({ orderID: 'ORD1', booking, driverChatId: '42' });
  const accept = () => handleAccept('tok', { chatId: 42, callbackId: 'c' }, db.collection('dispatch_messages').doc('ORD1_42'), { driverName: '기사', driverChatId: 42, telegramMessageId: 5 }, 'ORD1');
  /** 고친 말을 읽는 것만 고장 낸다 */
  const breakNotes = (get: () => Promise<any>) => { const real = db.collection.bind(db); db.collection = (name: string) => (name === 'stop_notes' ? { get } : real(name)); };

  it('수락 전 글에는 큰 차를 대기 어렵거나 공사 중인 곳만 한 줄씩', async () => {
    seed(city);
    expect(await send(city)).toMatchObject({ ok: true, notice: '' });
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
  it('운영자가 적은 말과 새로 넣은 장소는 수락한 기사에게만 간다', async () => {
    const b = { ...city, memo: 'Stops: Fixture Hotel, 경복궁 | Phone: +82 1000000000' };
    seed(b, { 'stop_notes/own-1': { name: 'Fixture Hotel', aliases: [], tell: '정문 앞 정차 금지', van: 'no' }, 'stop_notes/gyeongbokgung': { tell: '<b>손님 이름</b>', van: 'ok' } });
    await send(b);
    expect(text(callBot.mock.calls[0])).toContain('• 경복궁: 운영자 안내 있음');
    expect(text(callBot.mock.calls[0])).not.toMatch(/Fixture|정차 금지|손님 이름|1000000000/);
    await accept();
    const after = callBot.mock.calls.slice(1).filter((c) => c[1] === 'sendMessage').map(text).join();
    expect(after).toContain('정차 금지');
    expect(after).toContain('&lt;b&gt;손님 이름');
  });
  it('고친 말을 못 읽거나 늦으면 안내 없이 바로 보내고, 못 붙였다고 알린다', async () => {
    for (const get of [async () => { throw new Error('down'); }, () => new Promise(() => {})]) {
      callBot.mockClear();
      seed(city);
      breakNotes(get);
      const started = Date.now();
      const r = await send(city);
      expect(Date.now() - started).toBeLessThan(4000);
      expect([r.ok, r.notice]).toEqual([true, expect.stringContaining('안내를 못 붙이고')]);
      expect(text(callBot.mock.calls[0])).not.toMatch(/가는 곳/);
    }
  });
  it('자동, 수동, 전체 배차가 모두 저장된 예약으로 찾아 같은 글을 보낸다', async () => {
    seed({ ...city, memo: '늦게 출발', modifications: [{ changes: { memo: { from: CITY, to: '늦게 출발' } } }] });
    await send({ ...city, memo: '늦게 출발' });
    await broadcastDispatchToDrivers({ orderID: 'ORD1', booking: { ...city, memo: '늦게 출발' } });
    await handleDispatchCommand('admin', { chatId: 1, args: ['ORD1', '42'] });
    expect(callBot).toHaveBeenCalledTimes(3);
    for (const call of callBot.mock.calls) expect(text(call)).toContain('• 북촌한옥마을: ');
  });
  it('쉬는 날 배차: 자동, 관리자 화면, 봇 명령, 빠른 예약이 모두 진짜로 알린다. 고친 말을 못 읽어도, 쉬는 날 칸을 비워도 알린다', async () => {
    const tuesday = { ...city, tourDate: '2027-01-12' };
    const said = '경복궁(1월 12일 화요일)';
    const edited = { 'stop_notes/gyeongbokgung': { ...form('gyeongbokgung'), closed: '' } };
    for (const broken of [false, true]) {
      seed(tuesday, edited);
      if (broken) breakNotes(async () => { throw new Error('down'); });
      expect((await broadcastDispatchToDrivers({ orderID: 'ORD1', booking: tuesday })).notice).toContain(said);
      const saved = await http(updateBooking, { method: 'POST', body: { orderID: 'ORD1', action: 'dispatch', driverChatId: '42' } });
      expect(saved.json.data.notice).toContain(said);
      sendBotMessage.mockClear();
      await handleDispatchCommand('admin', { chatId: 1, args: ['ORD1', '42'] });
      await handleBroadcastDispatchCommand('admin', { chatId: 1, args: ['ORD1'] });
      await handleRedispatchCommand('admin', { chatId: 1, args: ['ORD1', '42'] });
      await handleQuickBookCallback('admin', { chatId: 1, callbackId: 'c', messageId: 7, callbackData: 'qb_dispatch:ORD1:42' });
      expect(sendBotMessage.mock.calls.filter((c) => String(c[2]).includes(said)).length).toBe(4);
    }
    // 받을 기사가 없어도 쉬는 날은 알린다
    db = createFakeFirestore({ 'bookings/ORD1': tuesday });
    expect(await broadcastDispatchToDrivers({ orderID: 'ORD1', booking: tuesday })).toMatchObject({ sent: 0, notice: expect.stringContaining(said) });
    db = null;
    expect(await broadcastDispatchToDrivers({ orderID: 'ORD1', booking: tuesday })).toMatchObject({ sent: 0, notice: expect.stringContaining(said) });
    // 보내기 전 배차 창
    seed(tuesday, edited);
    expect((await http(stopNotesApi, { method: 'GET', query: { orderID: 'ORD1' } })).json.closed).toContain(said);
  });
  it('고친 말을 못 읽어도 저장된 예약의 날짜로 쉬는 날을 따진다', async () => {
    seed({ ...city, tourDate: '2027-01-12' });
    breakNotes(async () => { throw new Error('down'); });
    expect((await send({ ...city, tourDate: '2027-01-13' })).notice).toContain('경복궁(1월 12일 화요일)');
  });
  it('전체배차: 받을 기사가 없으면 완료라고 하지 않는다', async () => {
    for (const drivers of [{}, { 'drivers/42': { name: '기사', active: false } }]) {
      sendBotMessage.mockClear();
      db = createFakeFirestore({ 'bookings/ORD1': city, ...drivers } as any);
      await handleBroadcastDispatchCommand('admin', { chatId: 1, args: ['ORD1'] });
      const last = String(sendBotMessage.mock.calls.at(-1)![2]);
      expect(last).toContain('받은 기사가 한 명도 없어요');
      expect(last).not.toContain('완료');
    }
  });
  it('빠른 예약 배차: 못 붙였다는 알림이 글로 안 가면 단추 응답 창에라도 뜬다', async () => {
    const press = () => handleQuickBookCallback('admin', { chatId: 1, callbackId: 'c', messageId: 7, callbackData: 'qb_dispatch:ORD1:42' });
    seed(city); breakNotes(async () => { throw new Error('down'); });
    await press();
    expect(String(sendBotMessage.mock.calls[0][2])).toContain('안내를 못 붙이고');
    callBot.mockClear();
    sendBotMessage.mockRejectedValueOnce(new Error('down'));
    await press();
    expect(callBot.mock.calls.find((c) => c[1] === 'answerCallbackQuery')![2]).toMatchObject({ show_alert: true, text: expect.stringContaining('못 붙이고') });
  });
  it('들르는 곳이 아주 많아도 배차 글은 한 통, 수락 뒤 안내는 여러 통', () => {
    const all = Object.values(notes) as any[];
    const long = all.map((n) => ({ ...n, van: 'no', vanWhy: '<'.repeat(300) }));
    const out = buildDispatchText('ORD1', city, long);
    expect(out.length).toBeLessThan(4096);
    expect(out).toContain('나머지는 수락하시면');
    const after = stopNoteMessages(all);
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
  });
  it('안내가 실패하거나 끝나지 않아도 수락 알림은 먼저 나가고, 못 보낸 것도 알린다', async () => {
    for (const get of [async () => { throw new Error('down'); }, () => new Promise(() => {})]) {
      notify.mockClear();
      seed(city, { 'dispatch_messages/ORD1_42': { status: 'sent' } });
      breakNotes(get);
      const done = accept();
      await vi.waitFor(() => expect(notify).toHaveBeenCalled());
      expect(String(notify.mock.calls[0][1])).toContain('✓ 배차 수락');
      await done;
      expect(String(notify.mock.calls[1][1])).toContain('다 보냈는지 모르겠어요');
      expect((await db.collection('bookings').doc('ORD1').get()).data().dispatchStatus).toBe('accepted');
    }
  });
});

describe('관리자 화면이 부르는 곳', () => {
  const post = (body: any) => ({ method: 'POST', body });
  it('비운 배차 메모는 옛것이 다시 가지 않는다', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': { ...city, dispatchMemo: '옛 메모' }, 'drivers/42': { name: '기사', active: true } });
    expect((await http(updateBooking, post({ orderID: 'ORD1', action: 'dispatch', driverChatId: '42', dispatchMemo: '' }))).status).toBe(200);
    expect(text(callBot.mock.calls[0])).not.toMatch(/옛 메모|운영자 안내 있음/);
  });
  it('안내 고치기: 통째로 저장, 미리 보기, 되돌리기, 새 장소', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': city });
    await http(stopNotesApi, post({ id: 'gyeongbokgung', fields: form('gyeongbokgung', { tell: '먼저 적은 말', limits: '옛말' }) }));
    const saved = await http(stopNotesApi, post({ id: 'gyeongbokgung', fields: form('gyeongbokgung', { tell: '동쪽 문으로', limits: '' }) }));
    expect(saved.json.stop).toMatchObject({ tell: '동쪽 문으로', limits: '', edited: true });
    const seen = await http(stopNotesApi, { method: 'GET', query: { orderID: 'ORD1' } });
    expect(seen.json.full[0]).toContain('동쪽 문으로');
    expect((await http(stopNotesApi, post({ id: 'gyeongbokgung', reset: true }))).json.stop).toEqual(JSON.parse(JSON.stringify(notes.gyeongbokgung)));
    const made = await http(stopNotesApi, post({ create: true, fields: form('new', { name: '비밀 카페', aliases: ['secret cafe'] }) }));
    expect(made.json.stop).toMatchObject({ name: '비밀 카페', added: true });
    for (const fields of [{ name: '광장 시장' }, { name: '비밀카페' }, { name: '다른 카페', aliases: ['Secret Cafe'] }, { name: '서울타워' }]) {
      const twice = await http(stopNotesApi, post({ create: true, fields: form('new', fields) }));
      expect([twice.status, twice.json.error], fields.name).toEqual([409, expect.stringContaining('이미')]);
    }
    expect((await http(stopNotesApi, post({ id: made.json.id, fields: form('new', { name: '비밀 카페', aliases: ['secret cafe'], tell: '골목 안쪽' }) }))).status).toBe(200);
    expect((await http(stopNotesApi, post({ id: 'own-gone', fields: form('new', { name: '없던 곳' }) }))).status).toBe(404);
  });
  it('관리자가 아니면 아무것도 못 본다', async () => {
    verifyAdminToken.mockResolvedValueOnce({ ok: false, status: 401, error: 'no' } as any);
    expect((await http(stopNotesApi, { method: 'GET' })).status).toBe(401);
  });
});
