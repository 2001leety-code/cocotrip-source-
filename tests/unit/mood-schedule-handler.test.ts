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
import { readPasteTiming } from '../../src/lib/moodPasteReview';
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

  it('9:00-11pm은 시작을 고르기 전에는 시간을 채우지 않고 20am은 분으로 읽는다', async () => {
    const rawText = '9:00-11pm 은행나무 픽업 → 하늘샵 드롭';
    respond([{ rawText, personOrPlace: '은행나무', timeHint: '9:00', action: 'pickup' },
      { rawText, personOrPlace: '하늘샵', timeHint: '11pm', action: 'dropoff' }]);
    const { stops } = await parse('1/8\n' + rawText);
    expect(stops[0]).toMatchObject({ timeUnclear: true, startChoices: ['09:00', '21:00'] });
    const timing = (start?: string) => readPasteTiming(stops, { minHours: 3, maxHours: 15 }, start);
    expect(timing().durationHours).toBeNull();
    expect(timing('09:00').durationHours).toBe(14);
    expect(timing('21:00').durationHours).toBe(3);
    expect(splitTimeRange('10:10-20am')).toEqual(['10:10am', '10:20am']);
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
