import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  key: vi.fn(), generate: vi.fn(), usage: vi.fn(), places: vi.fn(), mock: vi.fn(), capture: vi.fn(),
}));
vi.mock('../../api/_shared/llm/index.js', () => ({
  wantsLlmMock: h.mock, resolveLlmApiKey: h.key,
  createLlmModel: () => ({ modelId: 'fake', generateContent: h.generate }),
  runWithLlmContext: (_: unknown, run: () => unknown) => run(),
}));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordUsageFromResponse: h.usage }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ get: h.places }) }),
}));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, emailVerified: true }) }));
vi.mock('../../api/_shared/mood-allowlist.js', () => ({ getMoodAllowlist: async () => ({}), isAllowedEmail: () => true }));
vi.mock('../../api/_shared/mood-route.js', () => ({ geocodeAddress: async () => ({ ok: true, lat: 37.6, lng: 127 }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: h.capture }));

import handler from '../../api/mood-parse-schedule.js';
import { readPasteTiming, reviewPaste, stopsOfDay, type PasteDay, type PasteMissing, type PasteStop } from '../../src/lib/moodPasteReview';
import { splitTimeRange } from '../../api/_shared/mood-schedule-read.js';

const first = `1월 8일 차량 요청
10:05 은행나무 픽업_이사님
10:30 하늘샵_하나, 이사님, 포토실장님
11:00 성동구 다솜로17길 4

11:30 행사 종료

>은행나무에서 종료, 당일 변동될 수 있음`;
const places = [
  { id: 'shop', name: '하늘샵', address: '서울 강남구 가온로78길 14' },
  { id: 'tree', name: '은행나무아파트', aliases: ['은행나무'], address: '서울 송파구 나래로 10' },
  { id: 'director', name: '이사님댁', aliases: ['이사님'], address: '나래로 10', isDirector: true },
];
async function parse(text: string) {
  let body = '';
  const res = { writeHead: () => res, end: (value: string) => { body = value; } };
  await handler({ method: 'POST', headers: {}, body: { text } }, res);
  return JSON.parse(body);
}
const respond = (stops: unknown[]) => h.generate.mockResolvedValue({ response: { text: () => JSON.stringify({ stops }) } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-30T10:00:00+09:00'));
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  h.places.mockResolvedValue(places.map((p) => ({ id: p.id, data: () => ({ ...p, lat: 37.5, lng: 127 }) })));
  h.mock.mockReturnValue(false);
  h.key.mockReturnValue('fake');
  respond([{ rawText: '10:30 하늘샵', personOrPlace: '하늘샵', timeHint: '10:30' }]);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('확인되지 않은 배차 정보', () => {
  const shop = { id: 'lemon', name: '레몬샵', address: '서울 중구 소담로 49' };
  const book = [shop, { id: 'home', name: '루비댁', address: '솔솔로 51' },
    { id: 'bay', name: '물결관', address: '안개로 8' }, { id: 'sun', name: '해든관', address: '안개로 81' }];
  const load = (entries = book) => h.places.mockResolvedValue(entries.map(p => ({
    id: p.id, data: () => ({ ...p, lat: 37.5, lng: 127 }),
  })));
  beforeEach(() => { load(); });
  const checks = (stops: PasteStop[], day: PasteDay | null = null, missing?: PasteMissing[]) => {
    const timing = readPasteTiming(stops, { minHours: 3, maxHours: 15 });
    return reviewPaste({ stops, day, missing, date: day?.date || '2027-02-11', startTime: timing.startTime || '',
      durationHours: timing.durationHours || 3, timing, service: 'vehicle', touched: {} });
  };

  it('1. 등록된 집만 묻지 않고, 모르는 괄호는 확인할 것에 넣는다', async () => {
    const { stops } = await parse('2/11\n08:40 레몬샵(여의도) 픽업\n12:30 물결관(루비) 드롭');
    expect(stops).toMatchObject([{ people: ['여의도'], address: shop.address }, { people: ['루비'], address: '안개로 8' }]);
    expect(checks(stops).filter(c => c.code === 'person-guess').map(c => c.text)).toEqual([
      "'여의도'를 타는 사람 이름으로 읽었어요. 지점이나 동네 이름이면 장소를 고쳐 주세요.",
    ]);
    const rawText = '08:40 레몬샵(여의도) 픽업';
    respond([{ rawText, personOrPlace: '레몬샵', timeHint: '08:40', action: 'pickup' }]);
    const ai = await parse('2/11\n' + rawText + '\n다른 줄이 낯설어요');
    expect(ai.readBy).toBe('ai');
    expect(ai.stops[0].unconfirmedPeople).toEqual(['여의도']);
  });

  it('2. 정확한 별명도 저장된 번지·시·구가 다르면 좌표를 쓰지 않는다', async () => {
    for (const written of ['소담로 4', '부산 중구 소담로 49', '서울 북구 소담로 49']) {
      const alias = { ...shop, aliases: [written] };
      load([alias]);
      for (const mock of [false, true]) {
        h.mock.mockReturnValue(mock);
        const rawText = '08:40 ' + written + ' 픽업';
        respond([{ rawText, personOrPlace: '레몬', addressHint: written, action: 'pickup', timeHint: '08:40' }]);
        const body = await parse('2/11\n' + rawText);
        expect(body.stops[0]).toMatchObject({ address: written, matchedFromPlacebook: false, lat: 37.6 });
      }
    }
    load();
    const rawText = '08:40 레몬샵(부산 중구 소담로 49) 픽업';
    respond([{ rawText, personOrPlace: '레몬샵', addressHint: '소담로 49', action: 'pickup', timeHint: '08:40' }]);
    expect((await parse(rawText)).stops[0]).toMatchObject({ address: '부산 중구 소담로 49', matchedFromPlacebook: false });
  });

  const outward = ['08:40 레몬샵 픽업', '11:20 물결관 도착'];
  function mockStops(lines: string[], dateHint = '2/11') {
    return lines.map(rawText => ({
      rawText, dateHint, personOrPlace: rawText.split(' ')[1], timeHint: rawText.slice(0, 5),
      action: /픽업|탑승/.test(rawText) ? 'pickup' : /도착/.test(rawText) ? 'arrive' : 'dropoff',
    }));
  }
  function questions(body: { stops: PasteStop[]; days: PasteDay[]; missing: PasteMissing[] }, index = 0) {
    const day = body.days[index];
    return checks(stopsOfDay(body.stops, day.key), day, day.missing || body.missing).map(c => c.text);
  }
  const noDestination = '내리는 곳이 글에 없어요. 아래에서 넣어 주세요.';
  const lastQuestions = (lines: string[]) => lines.filter(line => /내리는 곳이 글에|왕복이라고|마지막 장소/.test(line));
  const viaShop = ['08:40 루비댁 픽업', '09:10 레몬샵 도착', '10:30 레몬샵 픽업', '11:20 물결관 도착'];
  const branch = { id: 'river', name: '레몬샵 여의도', address: '들꽃로 57' };
  describe('줄 배치가 달라도 같은 근거로 확인', () => {
    const base = '새솔시 나래구 나래로 10 ';
    const addresses = [base + '101동', base + '102동'];
    const homes = ['08:40 루비댁 픽업', '09:00 하나댁 픽업', '12:30 물결관 하차'];
    const labels = addresses.map(address => '픽업위치주소: ' + address);
    const text = (above: boolean) => ['2/11', ...homes.slice(0, 2).flatMap((home, i) =>
      above ? [labels[i], home] : [home, labels[i]]), homes[2]].join('\n');
    const saved = [{ id: 'ruby', name: '루비댁', address: addresses[0] },
      { id: 'hana', name: '하나댁', address: addresses[1] }, book[2]];

    it.each([true, false])('1. 이름 위·아래 두 동은 주소록과 일치한 줄만 연결한다 · 위 %s', async above => {
      load(saved);
      h.mock.mockReturnValue(true);
      for (const hints of [[], addresses, [...addresses].reverse()]) {
        respond(mockStops(homes).map((stop, i) => ({ ...stop, addressHint: hints[i] || '' })));
        const body = await parse(text(above));
        expect(body.stops).toMatchObject([
          { address: addresses[0], matchedFromPlacebook: true, sourceLines: [1, 2], notInText: false },
          { address: addresses[1], matchedFromPlacebook: true, sourceLines: [3, 4], notInText: false },
          { action: 'dropoff', sourceLines: [5] },
        ]);
        expect(questions(body)).toEqual([]);
      }
    });
    it.each([true, false])('1. 겹친 주소 줄은 AI가 동까지 적어도 주소록 근거 없이는 쓰지 않는다 · 위 %s', async above => {
      h.mock.mockReturnValue(true);
      respond(mockStops(homes).map((stop, i) => ({ ...stop, addressHint: addresses[i] })));
      const body = await parse(text(above));
      expect(body.stops.slice(0, 2)).toMatchObject([
        { geocodeOk: false, ambiguousAddress: true }, { geocodeOk: false, ambiguousAddress: true },
      ]);
      expect(questions(body).filter(q => q.includes('어느 주소'))).toHaveLength(2);
      expect(lastQuestions(questions(body))).toHaveLength(1);
    });
    it('1. 두 주소를 서로 멀리 써도 주소록 근거 없이는 둘 다 묻는다', async () => {
      load([book[2]]);
      respond(mockStops(homes));
      const body = await parse(['2/11', labels[0], homes[0], homes[1], labels[1], homes[2]].join('\n'));
      expect(body.stops).toMatchObject([{ geocodeOk: false }, { geocodeOk: false }, { action: 'dropoff' }]);
      expect(questions(body).filter(q => q.includes('어느 주소'))).toHaveLength(2);
      expect(lastQuestions(questions(body))).toEqual([noDestination]);
    });
    it.each([true, false])('1. 규칙으로 읽어도 두 주소를 이름의 위아래에서 찾는다 · 위 %s', async above => {
      load(saved);
      const body = await parse(text(above).replace('하차', '드롭'));
      expect(body.readBy).toBe('shape');
      expect(body.stops).toMatchObject([{ address: addresses[0], sourceLines: [1, 2] },
        { address: addresses[1], sourceLines: [3, 4] }, { action: 'dropoff' }]);
      expect(questions(body)).toEqual([]);
    });
    it('1. 일차로 구분한 날에도 번지만 맞는 주소록은 동을 고를 근거가 아니다', async () => {
      load([{ ...saved[0], address: base.trim() }, ...saved.slice(1)]);
      respond([...mockStops(homes, '1일차'), ...mockStops(outward, '2일차')]);
      const body = await parse([text(true).replace('2/11', '1일차'), '2일차', ...outward].join('\n'));
      expect(body.stops[0]).toMatchObject({ ambiguousAddress: true, geocodeOk: false });
      expect(body.stops[1]).toMatchObject({ address: addresses[1], matchedFromPlacebook: true });
      expect(lastQuestions(questions(body, 1))).toEqual([]);
    });

    it.each(['→', ', ', '\n'])('2. 앞줄에 출발이 있으면 대기 끝은 하차 시각이 아니다 · %s', async separator => {
      const wait = '레몬샵 13:00~16:00 픽업', end = '물결관 드롭';
      for (const ai of [true, false]) {
        if (!ai && separator.startsWith(',')) continue;
        h.mock.mockReturnValue(ai);
        respond([{ ...mockStops(['11:00 루비댁 출발'])[0], action: 'pickup' },
          { rawText: wait, personOrPlace: shop.name, action: 'pickup', timeHint: '13:00', dateHint: '2/11' },
          { rawText: end, personOrPlace: '물결관', action: 'dropoff', timeHint: '16:00', dateHint: '2/11' }]);
        const body = await parse(['2/11', '11:00 루비댁 출발', wait + separator + end].join('\n'));
        expect(body.readBy).toBe(ai ? 'ai' : 'shape');
        expect(body.stops).toMatchObject([{ timeHint: '11:00' }, { timeHint: '13:00', leaveTime: '16:00' }, { timeHint: '' }]);
        expect(questions(body)).toContainEqual(expect.stringContaining('끝나는 시각'));
      }
    });
    it('2. 같은 날 뒤쪽에 다른 정차가 있어도 앞의 범위는 대기다', async () => {
      const body = await parse('2/11\n레몬샵 13:00~16:00 픽업 → 물결관 드롭\n해든관 드롭');
      expect(body.stops).toMatchObject([{ leaveTime: '16:00' }, { timeHint: '' }, { timeHint: '' }]);
    });
    it('2. 다른 날 시각은 분명한 운행 범위에 간섭하지 않는다', async () => {
      const body = await parse('2/11\n10:00~18:00 레몬샵 픽업 → 물결관 드롭\n2/12\n' + outward.join('\n'));
      expect(body.stops.slice(0, 2)).toMatchObject([{ timeHint: '10:00', leaveTime: '' }, { timeHint: '18:00' }]);
      expect(questions(body)).toEqual([]);
    });

    it.each([', ', ' → ', ' ', '\n'])('3. 같은 상호의 앞·뒤 지점을 조각별로 읽는다 · %s', async sep => {
      load([...book, branch]);
      h.mock.mockReturnValue(true);
      const route = ['08:40 레몬샵 픽업', '10:00 물결관 도착', '13:00 레몬샵 하차'];
      for (const at of [0, 2]) {
        const lines = route.map((line, i) => i === at ? line.replace('레몬샵', '레몬샵(여의도)') : line);
        for (const hint of ['', branch.name]) {
          respond(mockStops(route).map((s, i) => ({ ...s, rawText: sep === '\n' ? lines[i] : lines.join(sep),
            addressHint: i === 1 ? '' : hint })));
          const body = await parse('2/11\n' + lines.join(sep));
          expect(body.stops[at].address).toBe(branch.address);
          expect(body.stops[2 - at].address).toBe(shop.address);
          expect(questions(body)).toEqual([]);
        }
      }
    });
    it('3. 같은 이름을 어느 조각에 붙일지 알 수 없으면 지점을 정하지 않는다', async () => {
      load([...book, branch]);
      for (const start of ['', '08:40 ']) {
        const rawText = start + '레몬샵 픽업 물결관 도착 레몬샵(여의도) 하차';
        respond(mockStops([...outward, '13:00 레몬샵 하차']).map(s => ({ ...s, rawText })));
        const body = await parse('2/11\n' + rawText);
        expect(questions(body)).toContainEqual(expect.stringContaining('어느 주소'));
        expect(body.stops[0].geocodeOk).toBe(false);
      }
    });

    const second = ['09:20 레몬샵 픽업', '13:30 해든관 도착'];
    it('1. 픽업이 한 번이어도 다른 사람의 동이나 행사장 후문을 호텔에 붙이지 않는다', async () => {
      const hotel = '09:00 새봄호텔 픽업', end = '12:30 물결관 드롭';
      for (const ai of [false, true]) {
        h.mock.mockReturnValue(ai);
        respond([{ ...mockStops(homes)[0], rawText: '장소: 루비댁', action: 'via' }, ...mockStops([hotel, end])]);
        const trip = await parse(['2/11', '08:40', '장소: 루비댁', '픽업위치주소: 솔솔로 51 101동', hotel, end].join('\n'));
        expect(trip.readBy).toBe(ai ? 'ai' : 'shape');
        expect(trip.stops.slice(0, 2)).toMatchObject([{ ambiguousAddress: true }, { ambiguousAddress: true, sourceLines: [4] }]);
        expect(trip.missing).toContain('destination');
        respond(mockStops([hotel, end]));
        const event = await parse(['2/11', hotel, end, '픽업위치주소: 안개로 8 후문', '14:00 행사 종료'].join('\n'));
        expect(event.stops[0]).toMatchObject({ ambiguousAddress: true, sourceLines: [1], geocodeOk: false });
        expect(event.stops[1]).toMatchObject({ action: 'dropoff', ambiguousAddress: true });
        expect(event.missing).toContain('destination');
      }
    });
    it('2. 두 곳 사이의 대기 범위로 출발이나 하차 시각을 만들지 않는다', async () => {
      h.mock.mockReturnValue(true);
      const [a, b, c] = mockStops([homes[0], outward[0], homes[2]]);
      const wait = '13:00~16:00';
      for (const start of ['', '11:00 ']) {
        const line = start + '루비댁 픽업 후 (' + wait + ') 레몬샵 대기';
        respond([{ ...a, rawText: line, timeHint: wait }, { ...b, rawText: line, timeHint: '16:00' }, { ...c, rawText: '17:00 물결관 하차', timeHint: '17:00' }]);
        const trip = await parse('2/11\n' + line + '\n17:00 물결관 하차');
        expect(trip.stops).toMatchObject([{ timeHint: start.trim(), leaveTime: '' }, { timeHint: '', leaveTime: '' }, { timeHint: '17:00' }]);
        if (!start) expect(trip.missing).toContain('start');
      }
      for (const rawText of ['레몬샵 도착 후 13:00~16:00 대기하고 물결관 하차', '레몬샵 13:00~16:00 대기 후 물결관 하차']) {
        respond([a, { ...b, rawText, timeHint: wait }, { ...c, rawText, timeHint: wait }]);
        const body = await parse(['2/11', homes[0], rawText].join('\n'));
        expect(body.stops[2]).toMatchObject({ timeHint: '', leaveTime: '' });
        expect(questions(body)).toContainEqual(expect.stringContaining('끝나는 시각'));
        if (rawText.includes('대기 후')) expect(body.stops[1]).toMatchObject({ timeHint: '13:00', leaveTime: '16:00' });
      }
    });
    it('3. 일차 범위의 가운데 날에도 돌아올 장소를 묻는다', async () => {
      respond([...mockStops(outward), ...mockStops(second, '2/12'), ...mockStops(outward, '2/13')]);
      for (const days of ['1-3일차 매일', '1~3일차', '1일차부터 3일차', '1일차-3일차']) {
        const body = await parse([days + ' 왕복', '2/11', ...outward, '2/12', ...second, '2/13', ...outward].join('\n'));
        expect(body.days[1].missing).toContain('destination');
        expect(body.stops[2].roundTrip).toBe(true);
      }
    });
    it('4. 같은 곳에서 다시 타도 첫 하차와 그 앞의 출발 질문을 지킨다', async () => {
      const lines = ['11:20 물결관 드롭', '14:00 물결관 픽업', '15:30 루비댁 드롭'];
      respond(mockStops(lines));
      for (const ai of [false, true]) {
        h.mock.mockReturnValue(ai);
        const body = await parse(['2/11', lines[0], lines[1], '픽업위치주소: 안개로 8', lines[2]].join('\n'));
        expect(body.stops[0]).toMatchObject({ action: 'dropoff', timeHint: '11:20' });
        if (ai) expect(body.stops[1]).toMatchObject({ action: 'pickup', timeHint: '14:00' });
        else expect(body.stops[0]).toMatchObject({ picksUp: true, leaveTime: '14:00', sourceLines: [1, 2] });
        expect(body.missing).toEqual(expect.arrayContaining(['origin', 'start']));
      }
      const rawText = lines[0] + ', 픽업위치주소: 안개로 8';
      respond([{ ...mockStops(lines)[0], rawText, addressHint: '안개로 8' }, mockStops(lines)[2]]);
      const trip = await parse(['2/11', rawText, lines[2]].join('\n'));
      expect(trip.stops[0].action).toBe('dropoff');
      expect(trip.missing).toEqual(expect.arrayContaining(['origin', 'start']));
    });
    it('5. 쉼표 뒤에 직접 쓴 주소를 이사님 집으로 바꾸지 않는다', async () => {
      load([...book, ...places]);
      const addressHint = places[0].address;
      const rawText = '08:40 이사님 픽업, 주소: ' + addressHint;
      respond([{ ...mockStops(homes)[0], rawText, personOrPlace: '이사님', kind: 'person', addressHint }, mockStops(homes)[2]]);
      const body = await parse(['2/11', rawText, homes[2]].join('\n'));
      expect(body.stops[0]).toMatchObject({ address: addressHint, isDirector: true, sourceLines: [1] });
    });
    it('이사님이 등록된 샵에서 타도 차량으로 추천한다', async () => {
      load([...book, ...places]);
      const rawText = '08:40 이사님, 하늘샵에서 픽업';
      respond([{ ...mockStops(homes)[0], rawText, personOrPlace: '이사님', kind: 'person', addressHint: '하늘샵' }, mockStops(homes)[2]]);
      const body = await parse(['2/11', rawText, '픽업위치주소: ' + places[0].address, homes[2]].join('\n'));
      expect(body).toMatchObject({ serviceGuess: 'vehicle', hasDirector: true });
      expect(body.stops[0]).toMatchObject({ address: places[0].address, sourceLines: [1, 2], isDirector: true });
    });
    it('6. 여러 장소 사이의 괄호는 지점이나 탑승자로 확정하지 않는다', async () => {
      load([...book, branch]);
      const rawText = '11:00 루비댁 픽업 후 (여의도) 레몬샵 13:00~16:00 대기';
      const [a, b, c] = mockStops([homes[0], outward[0], '17:00 물결관 하차']);
      respond([{ ...a, rawText, timeHint: '11:00' }, { ...b, rawText, timeHint: '13:00~16:00' }, c]);
      const body = await parse(['2/11', rawText, c.rawText].join('\n'));
      expect(body.stops[0].people).toEqual([]);
      expect(body.stops[1]).toMatchObject({ ambiguousAddress: true, geocodeOk: false, timeHint: '', leaveTime: '' });
      expect(questions(body)).toContainEqual(expect.stringContaining('레몬샵'));
    });
    it('7. 같은 동을 두 번 적으면 두 사람 모두에게 주소를 묻는다', async () => {
      load(saved);
      respond(mockStops(homes).map(s => ({ ...s, addressHint: addresses[0] })));
      for (const ai of [false, true]) {
        h.mock.mockReturnValue(ai);
        const body = await parse(text(false).replace(labels[1], labels[0]));
        expect(body.stops.slice(0, 2)).toMatchObject([{ geocodeOk: false, sourceLines: [1] }, { geocodeOk: false, sourceLines: [3] }]);
        expect(questions(body).filter(q => q.includes('어느 주소'))).toHaveLength(2);
      }
    });
    it('주소록에 없으면 두 곳 사이에 적힌 하나의 픽업 주소만 붙인다', async () => {
      load([book[2]]);
      const lines = ['08:40 새봄호텔 픽업', '12:30 물결관 드롭'];
      respond(mockStops(lines));
      for (const ai of [false, true]) {
        h.mock.mockReturnValue(ai);
        const body = await parse(['2/11', lines[0], labels[0], lines[1]].join('\n'));
        expect(body.stops[0]).toMatchObject({ address: addresses[0], sourceLines: [1, 2], geocodeOk: true });
        expect(questions(body)).toEqual([]);
      }
    });
    it('8. 짧은 주소 줄로 원문의 동과 문을 지우지 않는다', async () => {
      for (const ai of [false, true]) {
        h.mock.mockReturnValue(ai);
        for (const detail of ['102동', '후문']) {
          const address = '솔솔로 51 ' + detail;
          const rawText = '08:40 루비댁(' + address + ') 픽업';
          respond([{ ...mockStops(homes)[0], rawText, addressHint: '솔솔로 51' }, mockStops(homes)[2]]);
          const body = await parse(['2/11', rawText, '픽업위치주소: 솔솔로 51', homes[2]].join('\n'));
          expect(body.stops[0]).toMatchObject({ address, sourceLines: [1], ambiguousAddress: true, geocodeOk: false });
          expect(questions(body)).toContainEqual(expect.stringContaining('어느 주소'));
        }
      }
    });
    describe.each([false, true])('하루의 픽업 주소 · AI %s', ai => {
      beforeEach(() => { h.mock.mockReturnValue(ai); load(saved); });
      it.each([true, false])('시각과 장소가 한 줄이든 두 줄이든 주소록의 동으로 찾는다 · 위 %s', async above => {
        for (const start of [[homes[0]], ['08:40 픽업', '장소: 루비댁']]) {
          const [a, b, end] = mockStops(homes);
          respond([{ ...a, rawText: start.at(-1) }, { ...b, addressHint: addresses[0] }, end]);
          const pair = above ? [labels[0], ...start] : [...start, labels[0]];
          const body = await parse(['2/11', ...pair, homes[1], '12:30 물결관 드롭'].join('\n'));
          expect(body.readBy).toBe(ai ? 'ai' : 'shape');
          expect(body.stops).toMatchObject([
            { address: addresses[0], sourceLines: pair.map((_, i) => i + 1), matchedFromPlacebook: true },
            { address: addresses[1], sourceLines: [pair.length + 1], matchedFromPlacebook: true }, { address: '안개로 8' },
          ]);
          expect(questions(body)).toEqual([]);
        }
      });
      it.each(['도착', '드롭', '하차'])('두 집의 주소가 맞으면 마지막 %s은 다시 묻지 않는다', async verb => {
        respond(mockStops(homes));
        const body = await parse(text(false).replace('하차', verb));
        expect(body.readBy).toBe(ai ? 'ai' : 'shape');
        expect(body.stops).toMatchObject([{ address: addresses[0] }, { address: addresses[1] }, { address: '안개로 8' }]);
        expect(questions(body)).toEqual([]);
      });
      it.each(['도착', '드롭', '하차'])('주소가 맞아도 한 줄 끝의 하차를 바꾸지 않는다 · %s', async verb => {
        load();
        const route = [outward[0], '11:20 물결관 ' + verb];
        const label = '픽업위치주소: 안개로 8';
        respond(mockStops(route));
        for (const lines of [[route.join(' → '), label], [label, route.join(' → ')]]) {
          const body = await parse(['2/11', ...lines, '14:00 행사 종료'].join('\n'));
          expect(body.readBy).toBe(ai ? 'ai' : 'shape');
          expect(body.stops).toMatchObject([{ address: shop.address }, { address: '안개로 8', action: verb === '도착' ? 'pickup' : 'dropoff' }]);
          if (verb !== '도착') expect(body.stops[0].ambiguousAddress).toBe(true);
          expect(lastQuestions(questions(body))).toEqual([noDestination]);
        }
      });
      it('출발지에 직접 적힌 번지도 다른 주소로 덮지 않는다', async () => {
        const start = '08:40 솔솔로 51 픽업';
        const end = '12:30 물결관 드롭';
        respond([{ ...mockStops([start])[0], personOrPlace: '솔솔로 51' }, ...mockStops([end])]);
        const body = await parse(['2/11', start, '픽업위치주소: 솔솔로 52', end].join('\n'));
        expect(body.stops[0]).toMatchObject({ sourceLines: [1], ambiguousAddress: true, geocodeOk: false });
        expect(lastQuestions(questions(body))).toEqual([noDestination]);
      });
      it('동이나 문이 어긋나면 한 사람이어도 주소와 마지막 장소를 묻는다', async () => {
        for (const detail of ['102동 정문', '101동 후문', '101동 정문']) {
          load([{ ...saved[0], address: addresses[0] + ' 정문' }, book[2]]);
          const lines = [homes[0], '12:30 물결관 도착'];
          respond(mockStops(lines));
          const body = await parse(['2/11', ...lines, '픽업위치주소: ' + base + detail].join('\n'));
          if (detail === '101동 정문') expect(questions(body)).toEqual([]);
          else {
            expect(body.stops[0]).toMatchObject({ ambiguousAddress: true, geocodeOk: false });
            expect(lastQuestions(questions(body))).toEqual([noDestination]);
          }
        }
      });
    });
    it.each([true, false])('주소록에 없고 동선 밖에 쓴 주소는 혼자 타도 묻는다 · 위 %s', async above => {
      h.mock.mockReturnValue(true);
      load([book[2]]);
      for (const n of [1, 2]) {
        const lines = [...homes.slice(0, n), homes[2]];
        respond(mockStops(lines).map(stop => ({ ...stop, addressHint: addresses[0] })));
        const body = await parse(['2/11', ...(above ? [labels[0], ...lines] : [...lines, labels[0]])].join('\n'));
        expect(body.stops[n].address).toBe('안개로 8');
        expect(body.stops[0].address).not.toBe(addresses[0]);
        expect(questions(body).filter(q => q.includes('어느 주소'))).toHaveLength(n);
        expect(lastQuestions(questions(body))).toEqual([noDestination]);
      }
    });
    it('주소록 근거가 없으면 한 줄을 공유하거나 출발 말이 없는 곳에 붙이지 않는다', async () => {
      load([book[2]]);
      h.mock.mockReturnValue(true);
      for (const join of [' → ', '\n']) {
        const route = [join === '\n' ? '08:40 루비댁' : homes[0], homes[2]];
        const [a, b] = mockStops(route);
        respond([{ ...a, addressHint: addresses[0], action: 'pickup' }, b]);
        const body = await parse(['2/11', labels[0], route.join(join)].join('\n'));
        expect(body.stops[0].address).not.toBe(addresses[0]);
        expect(questions(body)).toContainEqual(expect.stringContaining('어느 주소'));
        expect(lastQuestions(questions(body))).toEqual([noDestination]);
      }
    });
    it('끝에 적힌 주소로 앞 동작을 바꾸지 않는다', async () => {
      load([book[2]]);
      const route = ['08:40 루비댁 출발', homes[2]];
      respond(mockStops(route).map(stop => ({ ...stop, action: 'dropoff' })));
      const body = await parse(['2/11', ...route, labels[0]].join('\n'));
      expect(body.stops[0]).toMatchObject({ ambiguousAddress: true, sourceLines: [1], action: 'dropoff' });
      expect(body.missing).toEqual(expect.arrayContaining(['origin', 'start', 'destination']));
    });
    it.each(['레몬샵 13:00~16:00', '레몬샵(13:00~16:00)', '13:00~16:00 레몬샵', '레몬샵 오후 1시~오후 4시', '레몬 샵 13:00~16:00'])('한 곳에만 적힌 시각을 살린다 · %s', async wait => {
      const rawText = '11:00 루비댁 픽업 후 ' + wait + ' 대기 17:00 물결관 하차';
      respond(mockStops([homes[0], outward[0], homes[2]]).map((stop, i) => ({
        ...stop, rawText, timeHint: i === 2 ? '16:00' : '13:00',
      })));
      const body = await parse('2/11\n' + rawText);
      const clear = wait.startsWith('13:00');
      expect(body.stops).toMatchObject([{ timeHint: '11:00', leaveTime: '' },
        { timeHint: clear ? '13:00' : '', leaveTime: clear ? '16:00' : '' }, { timeHint: '17:00', leaveTime: '' }]);
      if (clear) expect(questions(body)).toEqual([]);
      else expect(body.leftoverTimes).toHaveLength(2);
    });
    it.each([false, true])('같은 줄 하차지의 번지는 출발지와 비교하지 않는다 · AI %s', async ai => {
      h.mock.mockReturnValue(ai);
      const [start, end] = [homes[0], '12:30 안개로 8 드롭'];
      respond([mockStops([start])[0], { ...mockStops([end])[0], personOrPlace: '안개로 8' }]);
      const body = await parse(['2/11', start + ' → ' + end, '픽업위치주소: 솔솔로 51'].join('\n'));
      expect(body.stops).toMatchObject([{ address: '솔솔로 51', sourceLines: [1, 2] }, { address: '안개로 8', sourceLines: [1] }]);
      expect(questions(body)).toEqual([]);
    });
    it.each(['', '11:00 '])('픽업 후로 이은 대기는 주인을 묻는다 · 출발 %s', async time => {
      const wait = '레몬샵 13:00~16:00';
      const start = time + '루비댁 ' + (time ? '출발' : '픽업');
      const end = time ? '물결관 드롭' : '17:00 물결관 하차';
      const lines = time ? [start, wait + ' 픽업 후 ' + end] : [start + ' 후 ' + wait + ' 대기', end];
      for (const copied of [false, true]) {
        respond([{ rawText: start, personOrPlace: '루비댁', timeHint: time.trim() || (copied ? '13:00' : ''), action: 'pickup' },
          { rawText: wait, personOrPlace: shop.name, timeHint: '13:00', action: 'pickup' },
          { rawText: end, personOrPlace: '물결관', timeHint: time ? (copied ? '16:00' : '') : '17:00', action: 'dropoff' }]);
        const body = await parse(['2/11', ...lines].join('\n'));
        expect(body.stops).toMatchObject([{ timeHint: time.trim(), leaveTime: '' },
          { timeHint: '', leaveTime: '' }, { timeHint: time ? '' : '17:00', leaveTime: '' }]);
        expect(body.leftoverTimes).toEqual(['13:00', '16:00']);
        expect(checks(body.stops).map(c => c.code)).toContain(time ? 'time-end' : 'time-start');
      }
    });
    it.each(['/', ', ', '·', '&', '와 ', '과 ', ' 및 ', '-', '~', '부터 '])('왕복을 적은 일차만 포함한다 · %s', async sep => {
      respond([...mockStops(outward), ...mockStops(second, '2/12'), ...mockStops(outward, '2/13')]);
      const body = await parse(['1일차' + sep + '3일차 왕복 부탁드립니다', '2/11', ...outward, '2/12', ...second, '2/13', ...outward].join('\n'));
      const range = sep === '-' || sep === '~' || sep.startsWith('부터');
      expect(body.days.map((d: PasteDay) => d.lines?.includes(0))).toEqual([true, range, true]);
      expect([0, 1, 2].map(i => lastQuestions(questions(body, i)))).toEqual([[noDestination], range ? [noDestination] : [], [noDestination]]);
    });
    it('1일차/2일차 왕복은 실제 날짜 둘 다에 남는다', async () => {
      respond([...mockStops(outward), ...mockStops(second, '2/12')]);
      const body = await parse(['1일차/2일차 왕복 부탁드립니다', '2/11', ...outward, '2/12', ...second].join('\n'));
      for (const i of [0, 1]) expect(lastQuestions(questions(body, i))).toEqual([noDestination]);
    });
    it('픽업 후에 나오는 장소의 번지를 출발지에 복사하지 않는다', async () => {
      const rawText = '08:40 루비댁 픽업 후 레몬샵 소담로 49 도착';
      respond(mockStops([homes[0], outward[0]]).map(stop => ({ ...stop, rawText, addressHint: '소담로 49' })));
      const body = await parse('2/11\n' + rawText);
      expect(body.stops[0].address).toBe(book[1].address);
    });
    it.each([0, 2])('다른 조각에서 가져온 지점 번지는 버린다 · 지점 위치 %i', async at => {
      load([...book, branch]);
      const route = [outward[0], '10:00 물결관 도착', '13:00 레몬샵 하차'];
      const rawText = route.map((s, i) => i === at ? s.replace(shop.name, '레몬샵(여의도) ' + branch.address) : s).join(', ');
      respond(mockStops(route).map((s, i) => ({ ...s, rawText, addressHint: i === 1 ? '' : branch.address })));
      const body = await parse('2/11\n' + rawText);
      expect(body.stops[at].address).toBe(branch.address);
      expect(body.stops[2 - at].address).toBe(shop.address);
      expect(questions(body)).toEqual([]);
    });
    it.each([true, false])('사람 이름 다음 쉼표 뒤의 픽업 장소를 쓴다 · 집 등록 %s', async known => {
      load([...book, places[0], ...(known ? [places[2]] : [])]);
      const rawText = '08:40 이사님, 하늘샵에서 픽업';
      respond([{ rawText, personOrPlace: '이사님', kind: 'person', addressHint: '하늘샵', timeHint: '08:40', action: 'pickup' },
        mockStops(outward)[1]]);
      const body = await parse(['2/11', rawText, outward[1]].join('\n'));
      expect(body.stops[0].address).toBe(places[0].address);
      expect(questions(body)).toEqual([]);
    });
    it.each(['1일차~2일차', '1일차, 2일차', '1, 2일차', '2/11, 2/12'])('4. 요청에 적힌 날에만 왕복을 묻는다 · %s', async request => {
      const [a, b, c] = request.includes('/') ? ['2/11', '2/12', '2/13'] : ['1일차', '2일차', '3일차'];
      respond([...mockStops(outward, a), ...mockStops(second, b), ...mockStops(outward, c)]);
      const body = await parse([request + ' 왕복 부탁드립니다', a, ...outward, b, ...second, c, ...outward].join('\n'));
      expect([0, 1, 2].map(i => lastQuestions(questions(body, i)))).toEqual([[noDestination], [noDestination], []]);
    });
    it.each([0, 1])('4. 돌아올때 표시는 해당 동선 안에만 남긴다 · %i', async index => {
      const back = [outward[0], '11:20~14:20 물결관 도착', '[돌아올때]', '16:00 루비댁 드롭'];
      const routes = [0, 1].map(i => i === index ? back : second);
      for (const ai of [false, true]) {
        h.mock.mockReturnValue(ai);
        respond(routes.flatMap((route, i) => mockStops(route.filter(l => !l.startsWith('[')), '2/1' + (i + 1))));
        const body = await parse(['2/11', ...routes[0], '2/12', ...routes[1]].join('\n'));
        expect(body.readBy).toBe(ai ? 'ai' : 'shape');
        expect(lastQuestions(questions(body, index))).toEqual([expect.stringContaining('왕복이라고')]);
        expect(lastQuestions(questions(body, 1 - index))).toEqual([]);
      }
    });

    it.each([' → ', ', ', ' '])('5. 같은 줄의 두 곳과 픽업 주소 뒤 행사 종료는 하차지가 아니다 · %s', async sep => {
      const route = ['08:40 레몬샵 탑승', outward[1]];
      for (const address of ['안개로 8', '다래로 47']) {
        const label = '픽업위치주소: ' + address;
        for (const action of ['arrive', 'dropoff']) {
          const [first, last] = mockStops(route);
          respond([first, { ...last, action }]);
          for (const lines of [[route.join(sep), label], [label, route.join(sep)]]) {
            const body = await parse(['2/11', ...lines, '14:00 행사 종료'].join('\n'));
            expect(lastQuestions(questions(body))).toHaveLength(1);
            expect(body.stops[0].address).toBe(shop.address);
          }
        }
      }
    });
    it.each([false, true])('6. 괄호 지점보다 서문까지 적힌 이름의 좌표가 먼저다 · AI %s', async ai => {
      h.mock.mockReturnValue(ai);
      const mall = { id: 'mall', name: '레몬몰 여의도', address: '다래로 32' };
      const gate = { id: 'gate', name: '레몬몰 여의도 서문', address: '다래로 34' };
      h.places.mockResolvedValue([...book, mall, gate].map(p => ({
        id: p.id, data: () => ({ ...p, lat: p.id === gate.id ? 37.7 : 37.5, lng: 127 }),
      })));
      const lines = ['08:40 레몬몰(여의도) 서문 픽업', '12:30 물결관 드롭'];
      const [start, end] = mockStops(lines);
      for (const personOrPlace of ['레몬몰', mall.name, gate.name]) {
        respond([{ ...start, personOrPlace }, end]);
        const body = await parse(['2/11', ...lines].join('\n'));
        expect(body.readBy).toBe(ai ? 'ai' : 'shape');
        expect(body.stops[0]).toMatchObject({ label: gate.name, address: gate.address, lat: 37.7, matchedFromPlacebook: true });
        expect(questions(body)).toEqual([]);
      }
    });
    it.each([false, true])('지명 이동 뒤 번지는 하차 근거가 아니다 · AI %s', async ai => {
      h.mock.mockReturnValue(ai);
      const name = '새솔시 나래구 이동 88';
      const rawText = '12:30 ' + name;
      respond([mockStops(outward)[0], { rawText, personOrPlace: name, timeHint: '12:30', action: 'dropoff', dateHint: '2/11' }]);
      const body = await parse(['2/11', outward[0], rawText].join('\n'));
      expect(lastQuestions(questions(body))).toEqual(["마지막 장소 '" + name + "'에서 내리는 것이 맞나요?"]);
    });
  });

  it('같은 번지의 두 집은 각 픽업 아래의 동을 쓴다', async () => {
    const base = '서울 송파구 나래로 10 ';
    const [a, b, end] = mockStops(['08:40 루비댁 픽업', '09:00 하나댁 픽업', '12:30 물결관 하차']);
    load([...book, { id: 'second', name: '하나댁', address: base + '102동' }]);
    respond([{ ...a, addressHint: '나래로 10' }, { ...b, addressHint: '나래로 10' }, end]);
    const above = '주소: ' + base + '101동', below = '주소: ' + base + '102동';
    const body = await parse(['2/11', a.rawText, above, b.rawText, below, end.rawText].join('\n'));
    expect(body.stops[0].address).toBe(base + '101동');
    expect(body.stops[1]).toMatchObject({ address: base + '102동', matchedFromPlacebook: true, sourceLines: [3, 4] });
    const reversed = await parse(['2/11', above, a.rawText, below, b.rawText, end.rawText].join('\n'));
    expect(reversed.stops[0].address).toBe(base + '101동');
    expect(reversed.stops[1].address).toBe(base + '102동');
    respond([{ ...b, addressHint: '나래로 10' }, end]);
    const unclear = await parse(['2/11', above, b.rawText, below, end.rawText].join('\n'));
    expect(unclear.stops[0].geocodeOk).toBe(false);
    expect(questions(unclear)).toContainEqual(expect.stringContaining('어느 주소'));
  });
  it.each(['양일', '이틀 모두', '매일', '두 날 다', ''])('공통 왕복은 날짜와 일차 모두 묻는다 · %s', async word => {
    const second = ['09:20 레몬샵 픽업', '13:30 해든관 도착'];
    for (const [a, b] of [['2/11', '2/12'], ['1일차', '2일차']]) {
      respond([...mockStops(outward, a), ...mockStops(second, b)]);
      const request = (word + ' 왕복 부탁드립니다').trim();
      const body = await parse([...(a === '1일차' ? [request, a] : [a, request]), ...outward, b, ...second].join('\n'));
      for (const i of [0, 1]) expect(lastQuestions(questions(body, i))).toEqual([noDestination]);
    }
  });
  it('일차가 적힌 왕복은 그날에만 묻는다', async () => {
    respond([...mockStops(outward, '1일차'), ...mockStops(outward, '2일차')]);
    const body = await parse(['1일차만 왕복', ...outward, '2일차', ...outward].join('\n'));
    expect(lastQuestions(questions(body))).toEqual([noDestination]);
    expect(lastQuestions(questions(body, 1))).toEqual([]);
    const both = await parse(['1일차 양일 왕복', ...outward, '2일차', ...outward].join('\n'));
    expect(lastQuestions(questions(both, 1))).toEqual([noDestination]);
  });
  it('같은 상호가 반복돼도 중간 지점과 대기 시간은 그곳에만 붙인다', async () => {
    load([...book, branch]);
    const rawText = '레몬샵 출발 → 레몬샵(여의도) 13:00~16:00 픽업 → 레몬샵 하차';
    respond(['pickup', 'pickup', 'dropoff'].map(action => ({ rawText, personOrPlace: shop.name, action })));
    const { stops } = await parse('2/11\n' + rawText);
    expect(stops).toMatchObject([{ address: shop.address, timeHint: '' },
      { address: branch.address, timeHint: '13:00', leaveTime: '16:00' }, { address: shop.address, timeHint: '' }]);
  });
  it('괄호 지점과 적힌 주소가 다르면 어느 주소인지 묻는다', async () => {
    load([...book, branch]);
    const rawText = '08:40 레몬샵(여의도) 픽업';
    respond([{ rawText, personOrPlace: shop.name, addressHint: shop.address, timeHint: '08:40', action: 'pickup' },
      ...mockStops(['12:30 물결관 하차'])]);
    for (const end of ['드롭', '하차']) {
      const body = await parse(['2/11', rawText, '주소: ' + shop.address, '12:30 물결관 ' + end].join('\n'));
      expect(checks(body.stops).some(c => c.code === 'address-difference')).toBe(true);
    }
  });
  describe.each(['shape', 'ai'])('원문으로 다시 확인 · %s', readBy => {
    async function read(lines: string[], stops: unknown[]) {
      h.mock.mockReturnValue(readBy === 'ai');
      respond(stops);
      const body = await parse(lines.join('\n'));
      expect(body.readBy).toBe(readBy);
      return body;
    }
    it('중간 장소의 대기 시간은 양끝에 쓰지 않는다', async () => {
      const rawText = '루비댁 출발 → 레몬샵 13:00~16:00 픽업 → 물결관 드롭';
      const body = await read(['2/11', rawText], [
        { rawText, personOrPlace: '루비댁', timeHint: '13:00', action: 'pickup' },
        { rawText, personOrPlace: '레몬샵', timeHint: '13:00~16:00', action: 'pickup' },
        { rawText, personOrPlace: '물결관', timeHint: '16:00', action: 'dropoff' },
      ]);
      expect(body.stops).toMatchObject([{ timeHint: '' }, { timeHint: '13:00', leaveTime: '16:00' }, { timeHint: '' }]);
      expect(readPasteTiming(body.stops, { minHours: 3, maxHours: 15 }).durationHours).toBeNull();
      expect(checks(body.stops).map(c => c.code)).toEqual(expect.arrayContaining(['time-start', 'time-end']));
    });
    it('앞뒤 괄호로 확인한 지점 주소를 쓴다', async () => {
      load([...book, branch]);
      for (const place of ['(여의도) 레몬샵', '레몬샵(여의도)']) {
        const lines = ['08:40 ' + place + ' 픽업', readBy === 'ai' ? '12:30 물결관 하차' : '12:30 물결관 드롭'];
        const [start, end] = mockStops(lines);
        const body = await read(['2/11', ...lines], [{ ...start, personOrPlace: shop.name }, end]);
        expect(body.stops[0]).toMatchObject({ address: branch.address, matchedFromPlacebook: true, people: [] });
      }
    });
    it('픽업 주소 뒤에 행사 종료가 와도 하차지를 묻는다', async () => {
      const body = await read(['2/11', ...outward, '픽업위치주소: 안개로 8', '14:00 행사 종료'], mockStops(outward));
      expect(body.stops[1].action).toBe('pickup');
      expect(lastQuestions(questions(body))).toEqual([noDestination]);
    });
    it('지명 속 이동과 목록 기호는 하차 근거가 아니다', async () => {
      for (const place of ['새솔시 나래구 방이동 88', '새솔시 이동면 77', '> 물결관', '- 물결관', '• 물결관']) {
        const name = place.replace(/^[>•-] /, '');
        const rawText = place.replace(name, '12:30 ' + name);
        const body = await read(['2/11', outward[0], rawText], [mockStops(outward)[0],
          { rawText, personOrPlace: name, action: 'dropoff', timeHint: '12:30' }]);
        expect(lastQuestions(questions(body))).toEqual(["마지막 장소 '" + name + "'에서 내리는 것이 맞나요?"]);
      }
    });
    it('A. 귀가가 다 읽혔어도 왕복이라고 쓴 날만 마지막 장소를 확인한다', async () => {
      const body = await read(['2/11 왕복 일정', ...viaShop, '2/12', ...outward],
        [...mockStops(viaShop), ...mockStops(outward, '2/12')]);
      expect(lastQuestions(questions(body))).toEqual(["왕복이라고 적혀 있어요. 마지막에 내려 주는 곳이 '물결관'이 맞나요?"]);
      expect(lastQuestions(questions(body, 1))).toEqual([]);
    });
    it('B · 1. 장소 앞의 괄호도 일반 주소록 이름으로는 사람임을 확인할 수 없다', async () => {
      load([...book, { id: 'isle', name: '여의도', address: '나래로 23' }]);
      for (const place of ['(여의도) 레몬샵', '레몬샵(여의도)', '(루비) 레몬샵']) {
        const lines = [`08:40 ${place} 픽업`, '12:30 물결관 드롭'];
        const stops = mockStops(lines);
        stops[0].personOrPlace = '레몬샵';
        const body = await read(['2/11', ...lines], stops);
        expect(questions(body).filter(line => line.includes('사람 이름'))).toEqual(place.includes('루비') ? [] : [
          "'여의도'를 타는 사람 이름으로 읽었어요. 지점이나 동네 이름이면 장소를 고쳐 주세요.",
        ]);
      }
    });
    it('C. 마지막 장소에 하차 표현이 없으면 행동을 드롭으로 읽었어도 묻는다', async () => {
      const lines = [outward[0], '12:30 물결관'];
      const body = await read(['2/11', ...lines], mockStops(lines));
      expect(lastQuestions(questions(body))).toEqual(["마지막 장소 '물결관'에서 내리는 것이 맞나요?"]);
    });
    it('D. 글에서 채운 12시간부터 이용 시간을 확인한다', async () => {
      for (const hours of [11, 12, 14]) {
        const lines = [outward[0], `${8 + hours}:40 물결관 드롭`];
        const body = await read(['2/11', ...lines], mockStops(lines));
        expect(questions(body).filter(line => line.startsWith('이용 시간이 ')))
          .toEqual(hours < 12 ? [] : [`이용 시간이 ${hours}시간으로 읽혔어요. 맞나요?`]);
      }
    });
    it('E. 시·구와 띄어쓰기만 다르면 묻지 않고 주소록에만 동이 있으면 묻는다', async () => {
      const lines = ['08:40 레몬샵 픽업(소담로 49)', '12:30 물결관 드롭'];
      const [start, end] = mockStops(lines);
      for (const extra of ['', ' 101동']) {
        const address = '서울 중구 소담로49' + extra;
        load([...book.slice(1), { ...shop, address }]);
        const body = await read(['2/11', ...lines], [{ ...start, addressHint: '소담로 49' }, end]);
        expect(body.stops[0]).toMatchObject({ address, matchedFromPlacebook: true });
        expect(questions(body).filter(line => line.includes('주소록 주소로')))
          .toEqual(extra ? [`글에는 '소담로 49', 주소록에는 '${address}'로 적혀 있어요. 주소록 주소로 갈까요?`] : []);
      }
    });
    it('6. 마지막 픽업위치주소는 내리는 곳이 아니다', async () => {
      const address = '서울 송파구 올림픽로 300';
      const rawText = '📍픽업위치주소: ' + address;
      const body = await read(['2/11', outward[0], '12:30', rawText], [mockStops(outward)[0],
        { rawText, dateHint: '2/11', timeHint: '12:30', personOrPlace: address, addressHint: address, action: 'dropoff' }]);
      expect(body.stops[1].action).toBe('pickup');
      expect(lastQuestions(questions(body))).toEqual([noDestination]);
    });
    it('한 줄 이용 범위의 끝은 첫 장소의 재출발이 아닌 마지막 하차 시각이다', async () => {
      const rawText = '10:00~18:00 레몬샵 픽업 → 물결관 드롭';
      const body = await read(['2/11', rawText], [
        { rawText, personOrPlace: '레몬샵', timeHint: '10:00~18:00', action: 'pickup' },
        { rawText, personOrPlace: '물결관', timeHint: '', action: 'dropoff' },
      ]);
      expect(body.stops).toMatchObject([{ timeHint: '10:00', leaveTime: '' }, { timeHint: '18:00', leaveTime: '' }]);
      expect(readPasteTiming(body.stops, { minHours: 3, maxHours: 15 }).durationHours).toBe(8);
    });
  });

  it.each(['shape', 'ai'])('2. 같은 번지라도 다른 동과 출입문은 글을 따르고 주소록 좌표를 쓰지 않는다 · %s', async readBy => {
    for (const [saved, detail] of [['101동', '102동'], ['정문', '후문'], ['1번 출입구', '2번 출입구']]) {
      const base = '서울 송파구 나래로 10 ';
      const written = base + detail;
      h.mock.mockReturnValue(readBy === 'ai');
      const rawText = `08:40 은행나무아파트(${written}) 픽업`;
      const end = '12:30 레몬샵 드롭';
      for (const addressHint of [written, base.trim()]) {
        const apartment = { ...places[1], address: base + saved, aliases: addressHint === written ? [] : [written] };
        load([...book, apartment]);
        respond([{ rawText, personOrPlace: '은행나무아파트', action: 'pickup', timeHint: '08:40', addressHint }, ...mockStops([end])]);
        const body = await parse(['2/11', rawText, end].join('\n'));
        expect(body.readBy).toBe(readBy);
        expect(body.stops[0]).toMatchObject({ address: written, matchedFromPlacebook: false, lat: 37.6 });
        expect(questions(body).some(line => line.includes('주소록 주소로'))).toBe(false);
      }
    }
  });
  it('AI가 다음 줄 주소에서 동을 빼도 원문에 적힌 동을 남긴다', async () => {
    load([...book, { ...places[1], address: '서울 송파구 나래로 10 101동' }]);
    const rawText = '08:40 은행나무아파트 픽업';
    h.mock.mockReturnValue(true);
    respond([{ rawText, personOrPlace: '은행나무아파트', action: 'pickup', timeHint: '08:40', addressHint: '나래로 10' },
      ...mockStops(['12:30 레몬샵 드롭'])]);
    const body = await parse(['2/11', rawText, '주소: 서울 송파구 나래로 10 102동', '12:30 레몬샵 드롭'].join('\n'));
    expect(body.stops[0]).toMatchObject({ address: '서울 송파구 나래로 10 102동', matchedFromPlacebook: false });
  });

  it.each(['2/11~12 왕복', '왕복 차량 요청', '돌아올 때도 부탁해요'])('공통 왕복 문구가 앞이나 뒤에 있어도 두 날의 실제 마지막 장소를 각각 묻는다 · %s', async line => {
    const second = [...viaShop.slice(0, -1), '12:30 해든관 도착'];
    respond([...mockStops(viaShop), ...mockStops(second, '2/12')]);
    const lines = ['2/11', ...viaShop, '2/12', ...second];
    if (line.startsWith('돌아')) lines.push(line);
    else lines.unshift(line);
    const body = await parse(lines.join('\n'));
    expect(lastQuestions(questions(body))).toEqual(["왕복이라고 적혀 있어요. 마지막에 내려 주는 곳이 '물결관'이 맞나요?"]);
    expect(lastQuestions(questions(body, 1))).toEqual(["왕복이라고 적혀 있어요. 마지막에 내려 주는 곳이 '해든관'이 맞나요?"]);
  });
  it('3. 날짜 범위에 적힌 왕복은 두 날 모두 내리는 곳만 한 번 묻는다', async () => {
    const second = ['09:20 레몬샵 픽업', '12:30 물결관 도착'];
    respond([...mockStops(outward), ...mockStops(second, '2/12')]);
    const body = await parse(['2/11~12 이틀 모두 왕복', '2/11', ...outward, '2/12', ...second].join('\n'));
    for (const i of [0, 1]) {
      expect(body.days[i].lines).toContain(0);
      expect(lastQuestions(questions(body, i))).toEqual([noDestination]);
    }
  });
  it('4. 행사 전 샵에서 다시 태워도 행사 종료 뒤 내릴 곳이 빠졌으면 묻는다', async () => {
    const body = await roundTrip([...viaShop, '14:00 행사 종료']);
    expect(lastQuestions(questions(body))).toEqual([noDestination]);
  });
  it('5. 날짜 위의 공통 시간은 두 날 모두 오전·오후 선택 전까지 이용 시간을 비운다', async () => {
    const rawText = '레몬샵 승차 → 물결관 하차';
    respond(['2/11', '2/12'].flatMap(dateHint => [
      { dateHint, rawText, personOrPlace: '레몬샵', action: 'pickup', timeHint: '09:00' },
      { dateHint, rawText, personOrPlace: '물결관', action: 'dropoff', timeHint: '11pm' },
    ]));
    const body = await parse(['이틀 모두 차량 이용 9:00-11pm', '2/11', rawText, '2/12', rawText].join('\n'));
    for (const i of [0, 1]) {
      const stops = stopsOfDay<PasteStop>(body.stops, body.days[i].key);
      expect(stops[0].startChoices).toEqual(['09:00', '21:00']);
      expect(readPasteTiming(stops, { minHours: 3, maxHours: 15 }).durationHours).toBeNull();
      expect(questions(body, i)).toContain('시작 시각이 오전인지 오후인지 골라 주세요.');
    }
  });

  async function twoDays(request: string) {
    const first = [...outward];
    if (request.includes('물결관')) first[1] = request;
    respond([...mockStops(first), ...mockStops(outward, '2/12')]);
    return parse(['2/11', ...first, ...(first.includes(request) ? [] : [request]), '2/12', ...outward].join('\n'));
  }
  it('3. 중간에 적힌 귀가 부탁은 두 날짜의 원문과 질문에 모두 남긴다', async () => {
    const body = await twoDays('두 차례 다 귀가까지 부탁해요');
    expect(body.days).toMatchObject([0, 1].map(() => ({ missing: ['destination'], lines: expect.arrayContaining([3]) })));
  });

  async function roundTrip(lines: string[]) {
    respond(mockStops(lines.filter(line => !line.includes('종료'))));
    return parse(['2/11 왕복 일정', ...lines].join('\n'));
  }
  it('4. 가는 길 두 번 승차 뒤 하차와 종료만으로는 어느 경로도 왕복을 완성하지 않는다', async () => {
    const lines = [outward[0], '09:20 해든관 픽업', '11:20 물결관 드롭', '14:00 행사 종료'];
    for (const mock of [false, true]) {
      h.mock.mockReturnValue(mock);
      expect((await roundTrip(lines)).missing).toContain('destination');
    }
    expect((await roundTrip([...lines, '15:20 레몬샵 주차장에서 하차'])).missing).not.toContain('destination');
  });

  async function range(text: string, timeHint: string, end: string) {
    const rawText = '레몬샵 승차 → 해든관 하차';
    respond([{ rawText, personOrPlace: '레몬샵', action: 'pickup', timeHint },
      { rawText, personOrPlace: '해든관', action: 'dropoff', timeHint: end }]);
    return parse(['2/11', text, rawText].join('\n'));
  }
  it('5. 따로 쓴 범위의 첫 시각을 묻고 18pm을 18분으로 만들지 않는다', async () => {
    expect(splitTimeRange('9:10-18pm')).toEqual(['9:10', '18pm']);
    const { stops } = await range('9:10-18pm', '9:10', '18pm');
    expect(stops[1].timeHint).toBe('18:00');
    expect(checks(stops)).toContainEqual(expect.objectContaining({ code: 'time-conflict' }));
    const next = await range('차량 이용 9:00-11pm', '09:00', '11pm');
    expect(next.stops[0].startChoices).toEqual(['09:00', '21:00']);
  });

  it('같은 출발 시각이어도 다른 날짜의 범위는 섞지 않는다', async () => {
    const lines = ['08:40 레몬샵 탑승', '10:30 해든관 하차'];
    respond([...mockStops(lines), ...mockStops(lines, '2/12')]);
    const { stops } = await parse(['2/11', '8:40-10:30pm', ...lines, '2/12', ...lines].join('\n'));
    expect(stops[0].startChoices).toEqual(['08:40', '20:40']);
    expect(stops[2].startChoices).toBeUndefined();
  });

  it('같은 곳에서 내렸다 다시 탈 때 뒤의 괄호 질문도 유지한다', async () => {
    const { stops } = await parse('2/11\n08:40 레몬샵 픽업\n10:00 물결관 도착\n13:00 물결관(솔내) 픽업\n14:00 해든관 드롭');
    expect(stops[2]).toMatchObject({ people: ['솔내'], action: 'pickup' });
    expect(checks(stops)).toContainEqual(expect.objectContaining({ text: expect.stringContaining("'솔내'를 타는") }));
  });

  // 원문 12개. 질문은 실제 확인 목록이나 날짜별로 빠진 장소에서 확인한다.
  it.each([
    ['레몬샵(바다숲) 픽업', '바다숲', '타는'],
    ['물결관(한솔) 드롭', '한솔', '내리는'],
    ['해든관 (채운 픽업)', '채운', '타는'],
  ])('괄호 · %s', async (line, name, action) => {
    const body = await parse('2/11\n08:40 ' + line);
    expect(checks(body.stops)).toContainEqual({ code: 'person-guess', text: expect.stringContaining("'" + name + "'을 " + action) });
  });
  it.each([
    ['운행마다 복귀 포함이에요', [true, true]],
    ['2/11만 회송 희망', [true, false]],
    ['11:20 물결관 도착 후 귀가', [true, false]],
  ] as const)('귀가 범위 · %s', async (line, expected) => {
    const { days } = await twoDays(line);
    expect(days.map((d: { missing: string[] }) => d.missing.includes('destination'))).toEqual(expected);
  });
  it.each([
    [['08:40 레몬샵 탑승', '09:45 해든관 탑승', '11:20 물결관 하차'], true],
    [[...outward, '13:20 물결관 탑승', '14:50 해든관 하차'], false],
    [[...outward, '13:50 촬영 종료', '14:40 해든관 지상주차장 드롭'], false],
  ] as const)('왕복 순서 · %s', async (lines, missing) => {
    expect((await roundTrip([...lines])).missing.includes('destination')).toBe(missing);
  });
  it.each([
    ['대관 6:00~7:30am\n차량 8:25 – 10:15 PM', '8:25', '10:15 PM', ['08:25', '20:25']],
    ['운행 7시부터 밤 9시', '7시', '밤 9시', ['07:00', '19:00']],
    ['차량 시간 6:35～8pm', '18:35', '8pm', ['06:35', '18:35']],
  ] as const)('시간 범위 · %s', async (line, from, end, choices) => {
    const { stops } = await range(line, from, end);
    expect(stops[0].startChoices).toEqual(choices);
    expect(checks(stops)).toContainEqual(expect.objectContaining({ code: 'time-guess' }));
  });
});

describe('배차 글 읽기 API', () => {
  it('글 전체를 읽으면 키, AI 호출, 사용 기록이 모두 없다', async () => {
    h.key.mockReturnValue('');
    const body = await parse(first);
    expect(body).toMatchObject({ ok: true, readBy: 'shape', missing: [], hasDirector: true, serviceGuess: 'vehicle' });
    expect(body.stops).toHaveLength(4);
    expect(body.stops[0]).toMatchObject({ people: ['이사님'], isDirector: true, address: places[1].address });
    expect(body.stops[2]).toMatchObject({ sourceLines: [3, 5], timeHint: '11:00', leaveTime: '11:30' });
    expect(body.stops[3]).toMatchObject({ sourceLines: [7], timeHint: '' });
    expect(body.memos).toContain('당일 변동될 수 있음');
    expect(body.signals).not.toContainEqual(expect.objectContaining({ kind: 'lost-line' }));
    expect(h.places).toHaveBeenCalledTimes(1);
    expect(h.key).not.toHaveBeenCalled();
    expect(h.generate).not.toHaveBeenCalled();
    await vi.dynamicImportSettled();
    expect(h.usage).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith({ readBy: 'shape', why: 'ok' });
  });

  it('모르는 줄이 있으면 글 전체를 한 번 보내고 AI가 덧붙인 주소록 키와 줄 번호는 버린다', async () => {
    const text = first + '\n10:00 새봄홀 김하나 픽업';
    respond([{ rawText: '10:30 하늘샵', personOrPlace: '하늘샵', timeHint: '10:30', lines: [7], placeKey: 'tree', people: ['이사님'] }]);
    const body = await parse(text);
    expect(h.places).toHaveBeenCalledTimes(1);
    expect(h.places).toHaveBeenCalledBefore(h.key);
    expect(h.generate).toHaveBeenCalledTimes(1);
    expect(h.generate.mock.calls[0][0].contents[0].parts[0].text).toBe(text);
    expect(body).toMatchObject({ readBy: 'ai', memos: [], missing: ['origin', 'start'], hasDirector: false });
    expect(body.stops).toMatchObject([{ address: places[0].address, sourceLines: [2], people: [] }]);
    await vi.dynamicImportSettled();
    expect(h.usage).toHaveBeenCalledTimes(1);
  });

  it('모의 요청은 모양이 맞아도 AI 경로를 탄다', async () => {
    h.mock.mockReturnValue(true);
    expect(await parse(first)).toMatchObject({ ok: true, readBy: 'ai' });
    expect(h.generate).toHaveBeenCalledTimes(1);
  });

  it('주소록이 열리지 않아도 적힌 주소와 여러 줄의 시각을 읽는다', async () => {
    h.places.mockRejectedValueOnce(new Error('010-0000-0000'));
    const body = await parse(`1/9 (김하나)_체육대회 촬영
(매니저동행)
8:00 출발
주소 : 양천구 다온로 19길 30
9:30
도착장소 : 새봄공원 축구장3
송파구 나래동49-2(주차장)
14:00 일정 종료예정 (새봄공원 → 다온동)
도착지 : 양천구 다온로 19길 30`);
    expect(body.readBy).toBe('shape');
    expect(body.memos).toContain('(새봄공원 → 다온동)');
    expect(body.stops[1]).toMatchObject({
      sourceLines: [4, 5, 6, 7], address: '송파구 나래동 49-2', timeHint: '09:30', leaveTime: '14:00', timeUnclear: true,
    });
    expect(h.places).toHaveBeenCalledTimes(1);
    expect(h.key).not.toHaveBeenCalled();
    expect(vi.mocked(console.log).mock.calls).toEqual([[{ readBy: 'shape', why: 'ok' }]]);
  });

  it('주소록의 도로명만으로 청담을 확인할 수 없으면 원문과 선택한 곳을 함께 보낸다', async () => {
    const body = await parse(`1월13일_하나커플
11:30 은행나무 서문
12:00 하늘샵청담
1:40pm ~ 2:00 새봄카페
📍픽업위치주소: 충남 당진시 누리면 바다로366-11
[돌아올때]
📍은행나무 서문`);
    expect(body.readBy).toBe('shape');
    expect(body.stops[1]).toMatchObject({
      label: '하늘샵청담', address: places[0].address, guessedPlaceName: '하늘샵',
      matchedFromPlacebook: true, searchGuessed: true,
    });
    expect(body.stops[0].searchGuessed).toBe(false);
    expect(h.generate).not.toHaveBeenCalled();
  });

  it('AI 오류에도 붙여넣은 글과 연락처는 기록하지 않는다', async () => {
    h.mock.mockReturnValue(true);
    h.generate.mockRejectedValueOnce(new Error(first + ' 010-0000-0000'));
    expect(await parse(first)).toMatchObject({ ok: false, code: 'AI_PARSE_FAILED' });
    const [error, context] = h.capture.mock.calls[0];
    expect(error.message).toBe('AI_PARSE_FAILED');
    expect(context).toEqual({ readBy: 'ai', why: 'AI_PARSE_FAILED' });
    expect(vi.mocked(console.log).mock.calls).toEqual([[{ readBy: 'ai', why: 'mock' }]]);
  });

  it('문 이름을 남기고 해당 주소록 좌표를 쓰며 빈 줄이 늘어도 줄 번호가 맞는다', async () => {
    const body = await parse('1/10(일)\n\n\n9:20am 은행나무아파트 서문(이도윤픽업)');
    expect(body).toMatchObject({ readBy: 'shape', missing: ['destination'] });
    expect(body.stops[0]).toMatchObject({ label: '은행나무아파트 서문', matchedFromPlacebook: true, sourceLines: [3] });
  });

  it('양쪽 경로 모두 원문과 메모를 포함한 응답에 전화번호를 남기지 않는다', async () => {
    const text = first + '\n박담당자 에게 연락 010-0000-0000';
    const body = await parse(text);
    expect(body.readBy).toBe('shape');
    expect(JSON.stringify(body)).not.toContain('010-0000');
    h.mock.mockReturnValue(true);
    respond([{ personOrPlace: '하늘샵 010-0000-0000', timeHint: '10:30' }]);
    expect(JSON.stringify(await parse(text))).not.toContain('010-0000');
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('010-0000');
  });
  it('AI 요청 전에 띄어 쓴 전화번호와 0507 번호만 지우고 편명과 금액은 남긴다', async () => {
    h.mock.mockReturnValue(true);
    await parse('10:30 하늘샵\n010 - 0000 - 0000\n0507-0000-0000\nZZ02 1200000원');
    const sent = h.generate.mock.calls[0][0].contents[0].parts[0].text;
    expect(sent.trim().split(/\n+/).map((line: string) => line.trim()).filter(Boolean)).toEqual(['10:30 하늘샵', 'ZZ02 1200000원']);
  });

  it('제목이나 메모에 돌아온다고 쓰면 종료 뒤 장소가 없을 때 AI도 하차지를 묻는다', async () => {
    const rows = ['09:00 은행나무 픽업', '10:00 하늘샵 도착', '13:00 일정 종료'];
    respond([{ rawText: rows[0], personOrPlace: '은행나무', action: 'pickup', timeHint: '09:00' },
      { rawText: rows[1], personOrPlace: '하늘샵', action: 'arrive', timeHint: '10:00' }]);
    for (const word of ['왕복', '복귀', '귀가', '돌아오', '회차', '회송']) {
      const text = ['1/8 ' + word + ' 일정', ...rows].join('\n');
      expect(await parse(text)).toMatchObject({ readBy: 'ai', missing: ['destination'] });
    }
    expect(await parse(['1/8', ...rows, '귀가 부탁'].join('\n'))).toMatchObject({ missing: ['destination'] });
    const full = ['1/8 왕복 일정', ...rows, '>은행나무'].join('\n');
    expect(await parse(full)).toMatchObject({ readBy: 'shape', missing: [] });
    h.mock.mockReturnValue(true);
    respond([{ rawText: rows[0], personOrPlace: '은행나무', timeHint: '09:00' },
      { rawText: rows[1], personOrPlace: '하늘샵' }, { rawText: '>은행나무', personOrPlace: '은행나무', action: 'dropoff' }]);
    expect(await parse(full)).toMatchObject({ readBy: 'ai', missing: [] });
  });

  it('AI가 읽은 첫 장소가 도착·하차면 타는 곳을, 마지막이 픽업이면 내리는 곳을 묻는다', async () => {
    const rawText = '1/8 하늘샵 도착 부탁드려요';
    for (const action of ['arrive', 'dropoff']) {
      const first = { rawText, action, personOrPlace: '하늘샵', dateHint: '1/8' };
      respond([first]);
      expect(await parse(rawText)).toMatchObject({ readBy: 'ai', missing: ['origin', 'start'] });
      respond([first, { rawText: '은행나무 픽업', personOrPlace: '은행나무', action: 'pickup' }]);
      expect((await parse(rawText + '\n은행나무 픽업')).missing).toEqual(['origin', 'start', 'destination']);
    }
  });

  it('시각 없이 날짜와 픽업만 있는 한 곳도 AI 결과를 보여 준다', async () => {
    const rawText = '1/8 하늘샵에서 픽업 부탁드려요';
    respond([{ rawText, personOrPlace: '하늘샵', dateHint: '1/8', action: 'pickup' }]);
    const body = await parse(rawText);
    expect(body.missing).toContain('destination');
    expect(body).toMatchObject({ ok: true, readBy: 'ai', stops: [{ action: 'pickup', timeHint: '' }] });
  });

  it('두 경로 모두 30번지를 300번지 별명이나 저장 주소로 바꾸지 않는다', async () => {
    const address = '다온로 30';
    const rawText = '09:00 다온로 30 픽업';
    h.places.mockResolvedValue([{ id: 'rain', data: () => ({ name: '빗방울', aliases: ['다온로 300'], address: '서울 다온로 300', lat: 37.5, lng: 127 }) }]);
    for (const mock of [false, true]) {
      h.mock.mockReturnValue(mock);
      respond([{ rawText, action: 'pickup', timeHint: '09:00', personOrPlace: '빗방울', addressHint: address }]);
      const body = await parse('1/8\n' + rawText + (mock ? ' (빗방울)' : ''));
      expect(body.readBy).toBe(mock ? 'ai' : 'shape');
      expect(body.stops[0]).toMatchObject({ address, matchedFromPlacebook: false, lat: 37.6 });
    }
  });

  it('날짜 앞의 왕복이나 매일 귀가 요청은 두 날 모두 확인한다', async () => {
    const rawText = '09:00 은행나무 픽업\n12:00 하늘샵 도착';
    respond(['1/8', '1/9'].flatMap(dateHint => [
      { dateHint, rawText: '09:00 은행나무 픽업', personOrPlace: '은행나무', action: 'pickup', timeHint: '09:00' },
      { dateHint, rawText: '12:00 하늘샵 도착', personOrPlace: '하늘샵', action: 'arrive', timeHint: '12:00' },
    ]));
    const days = '1/8\n' + rawText + '\n1/9\n' + rawText;
    for (const text of ['왕복 부탁\n' + days, days + '\n매일 귀가']) {
      expect((await parse(text)).days).toMatchObject([{ missing: ['destination'] }, { missing: ['destination'] }]);
    }
  });

  it('주차 안내는 귀가가 아니고 두 번째 픽업 뒤 드롭은 왕복이다', async () => {
    const lines = ['09:00 은행나무 픽업', '10:00 하늘샵 도착', '14:00 하늘샵 픽업', '15:00 은행나무 드롭'];
    const stops = lines.map((rawText, i) => ({ rawText, personOrPlace: rawText.split(' ')[1], timeHint: rawText.slice(0, 5),
      action: ['pickup', 'arrive', 'pickup', 'dropoff'][i] }));
    const title = '1/8 왕복 일정\n';
    respond(stops.slice(0, 2));
    expect((await parse(title + lines.slice(0, 2).join('\n') + '\n13:00 종료\n하늘샵 지하주차장 이용')).missing).toContain('destination');
    const range = '10:00~13:00 하늘샵 촬영';
    respond([stops[0], { ...stops[1], rawText: range, timeHint: '10:00~13:00' }]);
    expect((await parse([title, lines[0], range, '하늘샵 지하주차장 이용'].join('\n'))).missing).toContain('destination');
    respond(stops);
    for (const mock of [false, true]) {
      h.mock.mockReturnValue(mock);
      expect(await parse(title + lines.join('\n'))).toMatchObject({ readBy: mock ? 'ai' : 'shape', missing: [] });
    }
  });

  it('9:00-11pm은 시작을 고르기 전에는 시간을 채우지 않고 20am도 임의로 고치지 않는다', async () => {
    const rawText = '9:00-11pm 은행나무 픽업 → 하늘샵 드롭';
    respond([{ rawText, personOrPlace: '은행나무', timeHint: '9:00', action: 'pickup' },
      { rawText, personOrPlace: '하늘샵', timeHint: '11pm', action: 'dropoff' }]);
    const { stops } = await parse('1/8\n' + rawText);
    expect(stops[0]).toMatchObject({ timeUnclear: true, startChoices: ['09:00', '21:00'] });
    const timing = (start?: string) => readPasteTiming(stops, { minHours: 3, maxHours: 15 }, start);
    expect(timing().durationHours).toBeNull();
    expect(timing('09:00').durationHours).toBe(14);
    expect(timing('21:00').durationHours).toBe(3);
    expect(splitTimeRange('10:10-20am')).toEqual(['10:10', '20am']);
  });

  it('같은 곳에서 다시 태우면 합쳐도 마지막 하차지를 묻는다', async () => {
    const body = await parse('1/8\n09:00 은행나무 픽업\n10:00 하늘샵 드롭\n13:00 하늘샵 픽업');
    expect(body).toMatchObject({ readBy: 'shape', missing: ['destination'] });
    expect(body.stops[1]).toMatchObject({ picksUp: true, leaveTime: '13:00' });
  });

  it('장소 이름만 있으면 일정 글인지 묻는다', async () => {
    respond([{ personOrPlace: '하늘샵' }]);
    expect(await parse('하늘샵')).toMatchObject({ ok: false, error: '일정 글이 아닌 것 같아요.' });
  });
});
