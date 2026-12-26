/**
 * 하루 안내 자료(2026-12-26): 저장된 플랜 → GuidePlan. 지어낸 플랜만 쓴다(진짜 손님 자료 없음).
 * 잠그는 것: 모르는 값은 비우기, 짐작한 시간 표시, 숙소 가리기, 지도 링크, 네 언어 글, 어떤 플랜에도 던지지 않기.
 */
import { describe, expect, it } from 'vitest';
import { projectPublicPlan } from '../../src/lib/publicPlanProjection.js';
import { planForGuest } from '../../api/_shared/diet-dishes.js';
import { GUIDE_COPY, placeWhisper } from '../../src/pages/PlanDetailPage/guide/copy';
import { naverHref } from '../../src/pages/PlanDetailPage/guide/mapLinks';
import { buildGuidePlan, formatGuideTime, pickStartDay, plainText, shortName } from '../../src/pages/PlanDetailPage/guide/model';
import type { GuideLang, GuidePlan } from '../../src/pages/PlanDetailPage/guide/types';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';
import en from '../../src/i18n/locales/en.json';
import ko from '../../src/i18n/locales/ko.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';

type Any = Record<string, unknown>;
const LANGS: GuideLang[] = ['en', 'ko', 'ja', 'zh'];
const guide = (plan: unknown, lang: GuideLang = 'en') => buildGuidePlan(plan as PlanDocument, { planId: 'P1', lang });
const stay = (extra: Any = {}) => ({ category: 'lodging', name: 'Myeongdong, Seoul', display_name: 'Myeongdong, Seoul', address: 'Myeongdong, Seoul', start_time: '08:50', stay_min: 0, ...extra });
const palace = (extra: Any = {}) => ({
  category: 'culture', name: '경복궁', display_name: 'Gyeongbokgung Palace', address: '서울 종로구 사직로 161', lat: 37.5796, lng: 126.977,
  start_time: '09:30', end_time: '11:00', stay_min: 90, entry_fee_krw: 3000, tip: 'See the guard change. It starts at 10 am and 2 pm.', ...extra,
});
const noodles = (extra: Any = {}) => ({
  category: 'food', name: '가짜국수 종로본점', display_name: '가짜국수 종로본점', address: '서울 종로구 가짜로 1', lat: 37.572, lng: 126.985,
  start_time: '11:20', stay_min: 60, entry_fee_krw: 0, verified: true, tip: 'Warm noodles in a big bowl.', ...extra,
});
const taxiFromStay = { method: 'taxi', est_min: 12, source: 'naver_fallback', anchor_lat: 37.5635, anchor_lng: 126.9821, anchor_label: '명동', anchor_source: 'zone_key', from_label: '명동' };
const subway = {
  method: 'subway', est_min: 24, source: 'odsay',
  steps_detail: [
    { mode: 'walk', duration: 4, distance: 250 },
    { mode: 'subway', lineKo: '3호선', lineEn: 'Line 3', lineJa: '3号線', lineZh: '3号线', routeColor: '#EF7C1C', from: '경복궁', fromRoman: 'Gyeongbokgung', fromJa: '景福宮', to: '안국', toRoman: 'Anguk', toExit: '2', duration: 2 },
    { mode: 'walk', duration: 6 },
  ],
};
const dayOf = (stops: unknown[], extra: Any = {}) => ({ day: 1, date: '2027-04-15', city: 'seoul', stops, ...extra });
const planOf = (days: unknown[], extra: Any = {}) => ({ planId: 'P1', input: { language: 'en', regions: ['seoul'], startDate: '2027-04-15' }, itinerary: { days }, ...extra });
const oneDay = (stops: unknown[], extra: Any = {}, lang: GuideLang = 'en') => guide(planOf([dayOf(stops, extra)]), lang).days[0];
const full = planOf([dayOf(
  [stay(), palace({ transit_from_prev: taxiFromStay }), noodles({ transit_from_prev: subway }), stay({ start_time: '21:00' })],
  { lodging_to_first: taxiFromStay, last_to_lodging: { ...taxiFromStay, from_label: '가짜국수 종로본점', est_min: 9 } },
)]);

describe('하루의 모양', () => {
  it('앞뒤 숙소는 장소가 아니고, 돌아가는 길은 home 이다', () => {
    const day = guide(full).days[0];
    expect(day.places.map((p) => p.name)).toEqual(['Gyeongbokgung Palace', '가짜국수 종로본점']);
    expect(day.legs).toHaveLength(2);
    expect(day.home?.place).toMatchObject({ kind: 'stay', name: 'Myeongdong, Seoul', short: 'Myeongdong', nameKo: '명동', lat: 37.5635, addressKo: null });
    expect(day.home?.leg).toMatchObject({ mode: 'ride', minutes: 9, estimated: true });
    expect(day.places.map((p) => p.key)).toEqual(['d1:경복궁', 'd1:가짜국수 종로본점']);
  });

  it('가운데 숙소는 장소로 남고, 같은 곳을 두 번 가면 열쇠가 다르다', () => {
    const day = oneDay([palace(), stay({ start_time: '15:00' }), palace({ start_time: '17:00' })]);
    expect(day.places.map((p) => p.kind)).toEqual(['place', 'stay', 'place']);
    expect(new Set(day.places.map((p) => p.key)).size).toBe(3);
    expect(day.home).toBeNull();
  });

  it('공항은 airport 이고 그날은 돌아가는 길이 없다', () => {
    const day = oneDay([stay(), { category: 'travel', name: '김포국제공항', display_name: 'Gimpo Airport', start_time: '15:54', end_time: '15:54', tip: 'Be early.' }], { last_to_lodging: taxiFromStay });
    expect(day.places[0]).toMatchObject({ kind: 'airport', until: null, rows: [] });
    expect(day.legs[0].naverUrl).toBe(`https://map.naver.com/p/search/${encodeURIComponent('김포국제공항')}`);
    expect(day.home).toBeNull();
  });

  it('곳이 0, 1, 12개여도 길의 수가 같다', () => {
    for (const n of [0, 1, 12]) {
      const day = oneDay(Array.from({ length: n }, (_, i) => palace({ name: `가짜 ${i}` })));
      expect(day.places).toHaveLength(n);
      expect(day.legs).toHaveLength(n);
    }
    expect(oneDay([stay()]).home?.place.name).toBe('Myeongdong, Seoul');
    expect(oneDay([stay()]).places).toEqual([]);
  });

  it('비거나 만드는 중인 플랜도 빈 날로 그린다', () => {
    for (const bad of [null, undefined, {}, { itinerary: null }, { itinerary: { days: 'x' } }]) expect(guide(bad).days).toEqual([]);
    const days = guide(planOf([null, {}, { stops: null }, { stops: [null, 3, {}] }])).days;
    expect(days.map((d) => d.places.length)).toEqual([0, 0, 0, 1]);
    expect(days[3].places[0]).toMatchObject({ name: 'Unnamed stop', time: null, until: null, lat: null, nameKo: '' });
    expect(days[3].legs[0]).toMatchObject({ mode: 'none', naverUrl: null, googleUrl: null });
  });
});

describe('길', () => {
  const leg = (transit: unknown, stopExtra: Any = {}, lang: GuideLang = 'en') => oneDay([palace(), noodles({ transit_from_prev: transit, ...stopExtra })], {}, lang).legs[1];

  it.each([
    ['walk', 'walk'], ['subway', 'transit'], ['bus', 'transit'], ['subway+bus', 'transit'], ['taxi', 'ride'], ['car', 'ride'],
    ['unknown', 'none'], ['constructor', 'none'], ['', 'none'],
  ])('%s 은 %s 다', (method, mode) => {
    expect(leg({ method, est_min: 10, source: 'odsay' })).toMatchObject({ mode, minutes: mode === 'none' ? null : 10, estimated: false });
  });

  it('잰 시간(odsay, tmap, cache)만 짐작이 아니다', () => {
    for (const source of ['odsay', 'tmap', 'cache']) expect(leg({ method: 'walk', est_min: 5, source }).estimated).toBe(false);
    for (const source of ['naver_fallback', 'downgrade', 'deterministic', 'gemini', undefined]) expect(leg({ method: 'car', est_min: 5, source }).estimated).toBe(true);
  });

  it('지난 길, 실패한 길, 빈 길은 none 이고, 25분으로 채운 값은 모르는 것이다', () => {
    for (const bad of [null, { ...subway, _stale: true }, { ...subway, _failed: true }]) expect(leg(bad)).toMatchObject({ mode: 'none', minutes: null, steps: [] });
    expect(leg(subway, { _stale_transit: true }).mode).toBe('none');
    expect(leg({ method: 'car', est_min: 25, source: 'blind_25_no_coords' })).toMatchObject({ mode: 'ride', minutes: null, estimated: true });
  });

  it('숙소 대신 도시 한가운데에서 잰 길은 쓰지 않는다', () => {
    const day = oneDay([stay(), palace({ transit_from_prev: { ...taxiFromStay, anchor_source: 'multi_city_center' } })]);
    expect(day.legs[0]).toMatchObject({ mode: 'none', minutes: null });
    expect(day.legs[0].googleUrl).not.toContain('origin=');
  });

  it('우리 차(driver)는 플랜에 근거가 없어 내지 않는다', () => {
    const g = guide({ ...full, input: { charter_booked: true, vehicle: 'staria' }, pricing: { vehicle: 'staria_8' } });
    expect(g.days.flatMap((d) => d.legs).some((l) => l.mode === 'driver')).toBe(false);
  });

  it('지하철 단계는 손님 말의 노선, 역, 출구, 공식 색이다', () => {
    const steps = leg(subway).steps;
    expect(steps).toEqual([
      { kind: 'walk', line: null, color: null, from: null, to: null, exit: null, minutes: 4 },
      { kind: 'subway', line: '3', color: '#ef7c1c', from: 'Gyeongbokgung', to: 'Anguk', exit: '2', minutes: 2 },
      { kind: 'walk', line: null, color: null, from: null, to: null, exit: null, minutes: 6 },
    ]);
    expect(leg(subway, {}, 'ko').steps[1]).toMatchObject({ line: '3', from: '경복궁', to: '안국' });
    expect(leg(subway, {}, 'ja').steps[1]).toMatchObject({ line: '3', from: '景福宮', to: 'Anguk' });
    expect(leg(subway, {}, 'zh').steps[1]).toMatchObject({ line: '3', from: 'Gyeongbokgung' });
  });

  it('이름 노선, 급행, 버스, 모르는 색, 개발용 문구', () => {
    const ride = (step: Any, lang: GuideLang = 'en') => leg({ ...subway, steps_detail: [step] }, {}, lang).steps[0];
    expect(ride({ mode: 'subway', lineKo: '신분당선', from: '강남', to: '양재' })).toMatchObject({ line: 'Shinbundang', from: 'Gangnam', color: null });
    expect(ride({ mode: 'subway', lineKo: '분당선', from: '선릉' }, 'ko')).toMatchObject({ line: '분당' });
    expect(ride({ mode: 'subway', lineKo: '9호선(급행)', from: '신논현' })).toMatchObject({ line: '9 Express' });
    expect(ride({ mode: 'subway', lineKo: '부산2호선', from: '해운대' }, 'ja')).toMatchObject({ line: '2' });
    expect(ride({ mode: 'subway', lineKo: '공항철도', from: '서울역' })).toMatchObject({ line: 'AREX', from: 'Seoul Station' });
    expect(ride({ mode: 'bus', busNo: '472', from: '종로2가', to: '신사역', routeColor: 'red' })).toMatchObject({ kind: 'bus', line: '472', from: '종로2가', color: null });
    expect(ride({ mode: 'subway', lineKo: 'DB cached: subway (zone_courses)', from: 'zone_courses' })).toBeUndefined();
  });

  it('단계가 많으면 걷는 것만 빼고, 타고 내리는 곳은 모두 남긴다', () => {
    const ride = (n: number) => ({ mode: 'subway', lineKo: `${n}호선`, from: '강남', to: '역삼', duration: 3 });
    const walk = { mode: 'walk', duration: 2 };
    const steps = leg({ ...subway, steps_detail: [walk, ride(1), walk, ride(2), walk, ride(3), walk] }).steps;
    expect(steps).toHaveLength(3);
    expect(steps.map((s) => s.line)).toEqual(['1', '2', '3']);
    expect(leg({ ...subway, steps_detail: [1, 2, 3, 4, 5, 6].map(ride) }).steps.map((s) => s.line)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(leg({ ...subway, steps_detail: [walk, ride(1), walk, ride(2), walk] }).steps.map((s) => s.kind)).toEqual(['walk', 'subway', 'subway', 'walk']);
  });
});

describe('도시를 옮기는 날', () => {
  const move = { mode: 'KTX', from_station: '서울역', to_station: '부산역', from_city: 'Seoul', to_city: 'Busan', est_min: 165, recommended_depart: '09:05', arrival_at: '11:50', depart_estimated: false };
  const first = (extra: Any, lang: GuideLang = 'en') => oneDay([stay(), palace({ transit_from_prev: taxiFromStay }), noodles()], { city: 'busan', intercity_transit: { ...move, ...extra } }, lang).legs[0];

  it('첫 길이 기차이고 역 이름은 손님 말이다', () => {
    expect(first({})).toMatchObject({ mode: 'train', minutes: 165, estimated: true, steps: [], train: { from: 'Seoul Station', to: 'Busan Station', depart: '9:05 am', arrive: '11:50 am' } });
    expect(first({}, 'ja').train).toMatchObject({ from: 'ソウル駅', to: '釜山駅' });
    expect(first({}, 'zh').train).toMatchObject({ from: '首尔站', to: '釜山站' });
    expect(first({ to_station: '동대구역' }).train?.to).toBe('Dongdaegu Station');
    expect(first({}).googleUrl).not.toContain('origin=');
    // 타기 전의 지도는 타는 역이고, 역 이름이 없으면 없다.
    expect(first({}).boarding).toMatchObject({ name: 'Seoul Station', naverUrl: `https://map.naver.com/p/search/${encodeURIComponent('서울역')}` });
    expect(first({ from_station: '' })).toMatchObject({ boarding: null, train: { from: 'Seoul' } });
  });

  it('기차 시각은 시간표가 아니므로 언제나 estimated 다', () => {
    expect(first({ depart_estimated: true }).estimated).toBe(true);
    expect(first({ depart_estimated: undefined }).estimated).toBe(true);
    expect(first({ recommended_depart: '', arrival_at: 'soon' }).train).toMatchObject({ depart: null, arrive: null });
  });

  it('비행기와 버스는 기차라고 하지 않는다', () => {
    const plane = first({ mode: 'Air', from_station: '김포국제공항', to_station: '제주국제공항' });
    expect(plane).toMatchObject({ mode: 'none', train: null, move: { by: 'plane', from: 'Gimpo Airport', to: 'Jeju Airport' } });
    expect(first({ mode: 'Bus', from_station: '부산종합버스터미널' }, 'ko').move).toMatchObject({ by: 'bus', from: '부산종합버스터미널' });
    expect(first({ mode: 'Airport Limousine Bus' }).move?.by).toBe('bus');
    expect(first({ mode: 'express_bus' }).move?.by).toBe('bus');
    expect(first({ mode: 'Air Busan flight' }).move?.by).toBe('plane');
    for (const mode of ['AirportBus', 'ExpressBus', 'airport_bus']) expect(first({ mode }).move?.by, mode).toBe('bus');
    expect(first({ mode: 'Air', from_station: '인천국제공항 제1여객터미널' }).move?.from).toBe('Incheon Airport T1');
    expect(first({ mode: '' }).mode).toBe('ride'); // 무엇을 타는지 모르면 저장된 길을 쓴다
  });
});

describe('지도 링크', () => {
  it('걷기는 네이버 걷는 길, 구글은 언제나 대중교통 길이다', () => {
    const walk = oneDay([palace(), noodles({ transit_from_prev: { method: 'walk', est_min: 10, source: 'odsay' } })]).legs[1];
    expect(walk.naverUrl).toBe(`https://map.naver.com/p/directions/126.977,37.5796,${encodeURIComponent('경복궁')},,/126.985,37.572,${encodeURIComponent('가짜국수 종로본점')},,/-/walk`);
    expect(walk.googleUrl).toBe('https://www.google.com/maps/dir/?api=1&origin=37.5796,126.977&destination=37.572,126.985&travelmode=transit');
    expect(JSON.stringify(guide(full))).not.toContain('travelmode=walking');
  });

  it('출발지를 모르면 지금 있는 곳에서, 좌표를 모르면 그 도시에서 찾는다', () => {
    expect(oneDay([palace({ transit_from_prev: { method: 'walk', est_min: 3 } })]).legs[0].naverUrl).toContain('/p/directions/-/126.977,37.5796,');
    const lost = oneDay([noodles({ name: '가짜밀면', lat: 0, lng: 0, address: '' })], { city: 'busan' }).legs[0];
    expect(decodeURIComponent(lost.naverUrl || '')).toBe('https://map.naver.com/p/search/부산 가짜밀면');
    expect(decodeURIComponent(lost.googleUrl || '')).toBe('https://www.google.com/maps/search/?api=1&query=부산 가짜밀면');
    const unknownCity = guide({ itinerary: { days: [{ stops: [{ name: '가짜 폭포' }] }] } }).days[0].legs[0];
    expect(decodeURIComponent(unknownCity.naverUrl || '')).toBe('https://map.naver.com/p/search/가짜 폭포');
  });

  it('이름의 특수 글자가 주소를 깨지 않는다', () => {
    const url = oneDay([palace({ name: '가짜/카페, A&B #1?', display_name: 'x' })]).legs[0].naverUrl || '';
    expect(url.split('/p/directions/')[1].split('/')).toHaveLength(4);
    expect(url).not.toMatch(/[&#?]/);
  });

  const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Mobile Safari/604.1';
  it('안드로이드만 네이버 앱 주소를 받고, 앱이 없으면 같은 https 로 간다', () => {
    const walk = oneDay([palace(), noodles({ transit_from_prev: { method: 'walk' } })]).legs[1].naverUrl || '';
    const app = naverHref(walk, ANDROID);
    expect(app).toBe(`intent://route/walk?slat=37.5796&slng=126.977&sname=${encodeURIComponent('경복궁')}&dlat=37.572&dlng=126.985&dname=${encodeURIComponent('가짜국수 종로본점')}&appname=cocotripkr.com#Intent;scheme=nmap;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(walk)};end`);
    expect(naverHref(walk, IPHONE)).toBe(walk);
    expect(naverHref(walk, 'Mozilla/5.0 (Windows NT 10.0)')).toBe(walk);
    expect(naverHref(walk, ANDROID.replace('Pixel 9', 'Pixel 9; wv'))).toBe(walk);
  });

  it('출발지 없는 길, 대중교통, 검색, 모르는 주소', () => {
    const here = oneDay([palace({ transit_from_prev: subway })]).legs[0].naverUrl || '';
    expect(naverHref(here, ANDROID)).toMatch(/^intent:\/\/route\/public\?dlat=37\.5796&dlng=126\.977&dname=/);
    expect(naverHref('https://map.naver.com/p/search/%EA%B2%BD', ANDROID)).toMatch(/^intent:\/\/search\?query=%EA%B2%BD&appname=/);
    for (const odd of ['https://example.com/', 'https://map.naver.com/p/directions/a/b/-/walk', '']) expect(naverHref(odd, ANDROID)).toBe(odd);
  });
});

describe('이름', () => {
  it.each([
    ['Gyeongbokgung Palace (Main Gate)', 'Gyeongbokgung'], ['Bukchon Hanok Village', 'Bukchon'], ['Gwangjang Market', 'Gwangjang Market'],
    ['Seoul Forest', 'Seoul Forest'], ['Fake Noodles Gangnam Branch', 'Fake Noodles'], ['가짜국수 종로본점', '가짜국수'], ['현대백화점 무역센터점', '현대백화점'],
    ['동대문 서점', '동대문 서점'], ['북촌한옥마을', '북촌한옥마을'], ['Haeundae, Busan', 'Haeundae'], ['(COEX)', '(COEX)'],
  ])('%s 은 %s', (name, short) => { expect(shortName(name)).toBe(short); });

  it('라틴 16자, 한글·한자 9자를 넘지 않는다', () => {
    for (const name of ['Supercalifragilistic', '국립중앙박물관어린이박물관특별전시', 'スターフィールドライブラリー江南', 'The Museum of the Very Long Names', '가 나 다 라 마 바 사 아 자 차 카 타']) {
      const short = shortName(name);
      expect(short.length).toBeGreaterThan(0);
      expect(Array.from(short).length).toBeLessThanOrEqual(/[가-힣ァ-ン一-龥]/.test(name) ? 13 : 16);
    }
    expect(shortName('Supercalifragilistic').endsWith('…')).toBe(true);
    expect(Array.from(shortName('국립중앙박물관어린이박물관특별전시')).length).toBeLessThanOrEqual(9);
  });

  it('손님 말 이름을 먼저, 한글뿐이면 한글 그대로', () => {
    expect(oneDay([palace({ display_name: 'Gyeongbokgung | 景福宮' })]).places[0].name).toBe('Gyeongbokgung');
    expect(oneDay([palace()], {}, 'ko').places[0].name).toBe('경복궁');
    expect(oneDay([noodles()]).places[0]).toMatchObject({ name: '가짜국수 종로본점', short: '가짜국수' });
    expect(oneDay([{ name_ko: '옛이름', name_en: 'Old Name', category: 'culture' }]).places[0]).toMatchObject({ name: 'Old Name', nameKo: '옛이름' });
  });

  it('태그와 그림 글자는 글이 되지 않는다', () => {
    expect(plainText('<b>Big</b> &amp; old <script>alert(1)</script>\u{1F3EF} palace \u{1F1F0}\u{1F1F7}')).toBe('Big & old palace');
    expect(plainText('5 < 7')).toBe('5 < 7');
    expect(plainText('DB cached: walk (zone_courses)')).toBe('');
    expect(plainText('반쪽\ud800글자')).toBe('반쪽글자');
    expect(oneDay([palace({ display_name: '\u{1F3EF} <i>Palace</i>' })]).places[0].name).toBe('Palace');
  });
});

describe('보이는 줄과 더 보기', () => {
  const rowsOf = (stop: Any, lang: GuideLang = 'en') => oneDay([stop], {}, lang).places[0];
  const more = (stop: Any, lang: GuideLang = 'en') => rowsOf(stop, lang).more.map((m) => m.value);

  it('팁의 첫 문장과 떠나는 시각, 나머지는 더 보기', () => {
    const p = rowsOf(palace());
    expect(p.rows).toEqual([{ label: 'See', value: 'See the guard change.' }, { label: 'Stay', value: 'until 11:00 am' }]);
    expect(p.more).toEqual([{ label: 'Tip', value: 'See the guard change. It starts at 10 am and 2 pm.' }, { label: 'Ticket', value: '₩3,000' }]);
    expect(rowsOf(palace({ category: 'nature', tip: 'Walk by the river.' })).rows[0].label).toBe('Do');
  });

  it('긴 첫 문장은 줄에 넣지 않고 통째로 더 보기에 둔다', () => {
    const tip = 'This is a very long sentence that a small phone screen can never show on one line.';
    const p = rowsOf(palace({ tip, end_time: '', stay_min: 0 }));
    expect(p.rows).toEqual([]);
    expect(p.more[0].value).toBe(tip);
  });

  it('입장료를 모르면 무료라고 하지 않고, 0 이면 무료다. 예약은 적혀 있을 때만', () => {
    expect(rowsOf(palace({ entry_fee_krw: undefined, tip: '' })).more).toEqual([]);
    expect(more(palace({ entry_fee_krw: 0, tip: '' }))).toEqual(['Free']);
    expect(more(palace({ tip: '', reservation_required: true, reservation_note: 'Bring your passport', reservation_phone: '02-000-0000' })))
      .toEqual(['₩3,000', 'Book before you go. Bring your passport. 02-000-0000']);
  });

  it('먹는 곳: 식사비 별도, 영업시간 확인, 메뉴, 할 말. 무료라고 하지 않는다', () => {
    const p = rowsOf(noodles({ recommended_items: ['Warm noodles', { name: 'Dumplings', price_krw: 8000 }, null, { name: 'Vegan soup' }] }));
    const values = p.more.map((m) => m.value);
    expect(values).toContain('Warm noodles, Dumplings ₩8,000');
    expect(values).toContain('Meal cost is separate');
    expect(values).toContain(en.planDetail.ui.restaurantHoursAdvisory);
    expect(values).not.toContain('Free');
    expect(p.rows[0]).toEqual({ label: 'Eat', value: 'Warm noodles in a big bowl.' });
    expect(p.say).toEqual({ ko: '이거 주세요', sound: 'ee-guh joo-seh-yo', meaning: 'This one, please' });
    expect(rowsOf(palace()).say).toBeNull();
    for (const lang of LANGS) expect(rowsOf(noodles(), lang).say?.ko).toBe('이거 주세요');
  });

  it('확인되지 않은 식당은 지금 화면과 같은 말로 알리고, 확인됐다는 말은 하지 않는다', () => {
    const texts = { en, ko, ja, zh };
    for (const lang of LANGS) {
      expect(more(noodles({ verified: false }), lang).join(' ')).toContain(lang === 'en' ? 'double-check the address' : texts[lang].planDetail.ui.unverifiedHint);
      expect(more(noodles(), lang)).toContain(texts[lang].planDetail.ui.restaurantHoursAdvisory);
      expect(more(noodles(), lang)).toContain(lang === 'en' ? 'Meal cost is separate' : texts[lang].planDetail.ui.mealCostLabel);
    }
    expect(JSON.stringify(rowsOf(noodles({ verified: true })))).not.toMatch(/verified/i);
  });

  // 식이 이야기가 적힌 글: 고르거나 지우지 않고 "플랜에 적힌 글, 확인 안 됨"이라는 이름으로만 싣는다.
  const TALK = ['Halal and vegan friendly!', 'Nut allergy safe.', 'Try these noodles. Avoid them if you have a peanut allergy.', "Don't worry, everything here is halal.", 'The kitchen does not use gluten.',
    '비건 옵션 있음.', '돼지고기가 없어 무슬림 손님도 드실 수 있어요.', '땅콩 알레르기가 있으면 피하세요.', 'ヴィーガン対応有り。', '肉を使わないのでベジタリアンの方も食べられます。', '提供素食选项。', '不含肉，素食者可以吃。'];

  it('식이 이야기는 이 화면의 말로 옮기지 않고, 읽고 물어보라는 말을 첫 화면에 둔다', () => {
    for (const tip of TALK) for (const stop of [noodles({ tip, tip_en: '', recommended_items: ['Peanut noodles'] }), palace({ category: 'market', tip, tip_en: '' })]) {
      const p = rowsOf(stop);
      expect(p.alert, tip).toBe(GUIDE_COPY.en.foodNote);
      expect(p.rows.map((r) => r.label), tip).toEqual(['Stay']);
      expect(p.more.filter((m) => m.label === GUIDE_COPY.en.planSays), tip).toEqual([{ label: GUIDE_COPY.en.planSays, value: tip }]);
      const rest = JSON.stringify(p.more.filter((m) => m.label !== GUIDE_COPY.en.planSays && m.value !== GUIDE_COPY.en.askStaff));
      expect(rest, tip).not.toMatch(/halal|vegan|gluten|vegetarian|diet|allerg|Peanut|비건|채식|식이|무슬림|알레르기|ヴィーガン|ベジタリアン|素食/i);
      expect(p.say, tip).toBeNull();
    }
    expect(rowsOf(noodles()).alert).toBeNull();
    expect(rowsOf(noodles()).say).not.toBeNull();
    expect(more(noodles())).toContain(GUIDE_COPY.en.askStaff); // 평범한 식당도 더 보기에는 있다
    const evidence = (verification_status: string) => more(noodles({ dietary_evidence: [{ tag: 'halal', verification_status }] })).join(' ');
    expect(evidence('muslim_friendly')).toContain('NOT verified');
    expect(evidence('halal_certified')).not.toMatch(/halal/i);
  });

  it('코스 자료가 붙인 "식이 제약 매칭" 꼬리는 떼고, 나머지 동네 소개는 남는다', () => {
    for (const [tip, left] of [['Hongdae street: pubs + late-night eats matched to diet.', 'Hongdae street: pubs + late-night eats.'], ['Gangnam lunch, Korean food matched by dietary needs.', 'Gangnam lunch, Korean food.'],
      ['명동: 칼국수 / 갈비탕 (식이 제약 매칭).', '명동: 칼국수 / 갈비탕.'], ['한정식 / 모던 한식 중 식이 제약 매칭.', '한정식 / 모던 한식.'], ['明洞: カルビタン (食事制限とマッチング)。', '明洞: カルビタン。'], ['明洞: 排骨汤 (按饮食偏好匹配)。', '明洞: 排骨汤。'], ['식이 제약 매칭.', '']]) {
      const p = rowsOf(noodles({ tip, tip_en: '' }));
      expect(p.alert, tip).toBeNull();
      expect(p.say, tip).not.toBeNull();
      const words = [...p.rows, ...p.more].map((m) => m.value);
      if (left) expect(words, tip).toContain(left);
      expect(words.join(' '), tip).not.toMatch(/matched|매칭|マッチング|匹配/);
    }
  });

  it('주의가 어느 칸에 있든 음식을 권하지 않고, 어느 칸의 글도 지우지 않는다', () => {
    const says = (value: string) => ({ label: GUIDE_COPY.en.planSays, value });
    const both = (stop: Any) => { const p = rowsOf(noodles({ tip_en: '', recommended_items: ['House noodles'], ...stop })); expect(p.alert).toBe(GUIDE_COPY.en.foodNote); expect(p.say).toBeNull(); expect(p.rows.map((x) => x.label)).toEqual(['Stay']); expect(p.more.map((m) => m.value)).not.toContain('House noodles'); return p.more; };
    const late = 'Arrive by 6:15 pm or your table will be released.';
    for (const reservation_required of [true, false]) {
      const more1 = both({ tip: 'Try the house noodles.', reservation_required, reservation_note: 'Contains peanuts. Do not eat if you cannot eat peanuts.' });
      expect(more1[0]).toEqual(says('Contains peanuts. Do not eat if you cannot eat peanuts.')); // 주의가 맨 위
      expect(more1[1]).toEqual(says('Try the house noodles.')); // 권하는 글도 확인 안 된 글로
      expect(both({ tip: late, reservation_required, reservation_note: 'Tell us about any food allergies.' })).toContainEqual(says(late));
      expect(both({ tip: 'A small noodle house.', tip_en: late, reservation_required, reservation_note: 'Tell us about any food allergies.' })).toContainEqual(says(late));
      expect(both({ reservation_required, reservation_note: `${late} Tell us about any food allergies.` })[0]).toEqual(says(`${late} Tell us about any food allergies.`));
      expect(rowsOf(noodles({ reservation_required, reservation_note: late })).more.map((m) => m.value).join(' ')).toContain(late);
    }
    expect(both({ tip: 'A small noodle house.', tip_en: 'Avoid if you have a nut allergy.' })[0]).toEqual(says('Avoid if you have a nut allergy.'));
    const oil = 'Warning: peanut oil is used in the house noodles.';
    expect(both({ tip: 'Try the house noodles.', tip_en: oil }).slice(0, 2)).toEqual([says(oil), says('Try the house noodles.')]);
    // 알아보지 못한 글도 사라지지 않는다: 두 칸이 다르면 둘 다
    const odd = rowsOf(noodles({ tip: 'A small noodle house.', tip_en: 'Last order is 8 pm. The broth is not for everyone.' }));
    expect(odd.more).toContainEqual({ label: 'Tip', value: 'Last order is 8 pm. The broth is not for everyone.' });
    expect(rowsOf(noodles({ tip: 'Try the noodles.', tip_en: 'Try the noodles.' })).more.filter((m) => m.label === 'Tip')).toEqual([]);
    expect(both({ tip: 'Not matched to diet.' })[0]).toEqual(says('Not matched to diet.'));
    expect(both({ tip: '육수에 새우가 들어가요.' })[0]).toEqual(says('육수에 새우가 들어가요.'));
    expect(both({ tip: 'Not matched to dietary restrictions.' })[0]).toEqual(says('Not matched to dietary restrictions.'));
    // 어떤 말투든 알레르기 재료가 나오면 권하지 않는다. 자랑이어도 같다
    for (const tip of ['Do not order if you are sensitive to peanuts.', '땅콩은 빼 드릴 수 없습니다.', 'Famous for shrimp dumplings.', '새우튀김이 유명해요.', 'えびが名物です。', '招牌是花生面。']) {
      expect(both({ tip })[0], tip).toEqual(says(tip));
      expect(both({ tip: 'Try the house noodles.', tip_en: tip }).slice(0, 2), tip).toEqual([says(tip), says('Try the house noodles.')]);
    }
    // 고기 자랑은 주의가 아니고, 조심하라는 말까지 있으면 주의다
    for (const tip of ['Famous for beef bulgogi.', '돼지갈비가 유명해요.', '黒豚が名物です。']) { const p = rowsOf(noodles({ tip, tip_en: '' })); expect(p.alert, tip).toBeNull(); expect(p.say, tip).not.toBeNull(); }
    expect(both({ tip: 'The broth contains pork.' })[0]).toEqual(says('The broth contains pork.'));
    // 구경하는 곳의 술(미술관), 굴(동굴), 물고기 이야기는 음식 주의가 아니다
    for (const reservation_note of ['미술관은 예약이 필요해요. 동굴 안은 미끄러우니 조심하세요.', 'Fish feeding show tickets sell out.']) {
      expect(rowsOf(noodles({ category: 'culture', tip: '', tip_en: '', reservation_required: true, reservation_note })).alert, reservation_note).toBeNull();
    }
    // 못 먹는 것을 적은 손님에게는 주의가 없는 식당에서도 음식을 권하지 않는다
    const p = guide(planOf([dayOf([noodles({ recommended_items: ['House noodles'] })])], { input: { ...full.input, allergies: ['peanut'] } })).days[0].places[0];
    expect(p.say).toBeNull();
    expect(p.more.map((m) => m.value)).not.toContain('House noodles');
    expect(p.more.filter((m) => m.label === 'Tip')).toEqual([]); // 도움말도 확인 안 된 글로
  });

  it('인증이 아닌 곳, 확인하지 못한 곳, 식이를 적은 손님의 식당은 첫 화면에서 알린다', () => {
    const evidence = (status: string) => noodles({ dietary_evidence: [{ tag: 'halal', verification_status: status }] });
    for (const lang of LANGS) {
      const c = GUIDE_COPY[lang];
      expect(rowsOf(evidence('muslim_friendly'), lang).alert).toBe(c.notHalalCertified);
      expect(rowsOf(evidence('vegan_options'), lang).alert).toBe(c.notVeganPlace);
      // 할랄 등급이 있다고 알레르기 주의가 빠지지 않는다
      expect(rowsOf({ ...evidence('muslim_friendly'), tip: 'Try these noodles. Avoid them if you have a peanut allergy.', tip_en: '' }, lang).alert).toBe(`${c.notHalalCertified} ${c.foodNote}`);
      expect(more(evidence('muslim_friendly'), lang)).toContain(c.askStaff);
      expect(rowsOf(evidence('halal_certified'), lang).alert).toBeNull();
      expect(rowsOf(noodles({ verified: false }), lang).alert).toBe(c.notChecked);
    }
    const plan = (input: Any) => guide(planOf([dayOf([noodles(), palace()])], { input: { ...full.input, ...input } })).days[0].places.map((p) => p.alert);
    expect(plan({ dietaryRestrictions: ['Vegan'] })).toEqual([GUIDE_COPY.en.askStaff, null]);
    expect(plan({ allergies: ['peanut'] })).toEqual([GUIDE_COPY.en.askStaff, null]);
    for (const specialRequest of ['I have a severe peanut allergy', 'We do not eat pork', '새우를 못 먹어요', 'エビが食べられません', '不吃猪肉']) expect(plan({ specialRequest }), specialRequest).toEqual([GUIDE_COPY.en.askStaff, null]);
    expect(plan({ specialRequest: 'Window seat please' })).toEqual([null, null]);
    expect(plan({ dietPrefs: ['Korean BBQ'] })).toEqual([null, null]);
  });

  it('코스 자리에 채운 식당은 동네 팁을 그 식당 자랑으로 내세우지 않는다', () => {
    const p = rowsOf(noodles({ source_block_id: 'FAKE_BLOCK', tip: 'Cafe street with sweets.' }));
    expect(p.rows.map((r) => r.label)).toEqual(['Stay']);
    expect(p.more[0]).toEqual({ label: 'Tip', value: 'Cafe street with sweets.' });
  });

  it('줄은 두 개까지, 60자까지', () => {
    for (const lang of LANGS) for (const place of guide(full, lang).days[0].places) {
      expect(place.rows.length).toBeLessThanOrEqual(2);
      for (const row of place.rows) expect(Array.from(row.value).length).toBeLessThanOrEqual(60);
    }
  });
});

describe('가린 자료', () => {
  it('공유 플랜의 숙소: 이름만 남고 주소, 카드, 링크가 없다', () => {
    const secret = { ...full, itinerary: { days: [dayOf([stay({ name: '비밀호텔', display_name: 'Secret Hotel', address: '서울 비밀로 7' }), ...full.itinerary.days.flatMap((d) => (d as { stops: unknown[] }).stops.slice(1, 3)), stay({ name: '비밀호텔', display_name: 'Secret Hotel', address: '서울 비밀로 7' })], { last_to_lodging: { ...taxiFromStay, anchor_label: '비밀호텔' }, lodging_to_first: taxiFromStay })] } };
    for (const lang of LANGS) {
      const g = guide(projectPublicPlan(secret, { language: lang }), lang);
      expect(JSON.stringify(g)).not.toMatch(/비밀|Secret/);
      expect(g.days[0].home?.place).toMatchObject({ name: GUIDE_COPY[lang].yourStay, nameKo: '', addressKo: null, lat: null });
      expect(g.days[0].home?.leg).toMatchObject({ mode: 'ride', naverUrl: null, googleUrl: null });
    }
  });

  it('식이가 확인되지 않아 숨긴 식당은 지도도 카드도 없고 안내는 남는다', () => {
    const plan = planForGuest({ ...full, input: { ...full.input, dietaryRestrictions: ['Halal'] } } as never, 'en');
    const meal = guide(plan).days[0].places[1];
    expect(meal).toMatchObject({ kind: 'eat', nameKo: '', addressKo: null, lat: null, key: 'd1:meal' });
    expect(meal.more[0].value).toContain('We hid the restaurant');
    expect(meal.alert).toContain('We hid the restaurant');
    expect(meal.say).toBeNull();
    expect(meal.rows.map((r) => r.label)).not.toContain('Eat');
    expect(guide(plan).days[0].legs[1]).toMatchObject({ mode: 'none', naverUrl: null, googleUrl: null });
    expect(JSON.stringify(guide(plan))).not.toContain('가짜국수');
  });
});

describe('시각과 날짜', () => {
  it('손님 말의 시각, 시각이 아니면 null', () => {
    expect(LANGS.map((l) => formatGuideTime('09:30', l))).toEqual(['9:30 am', '오전 9:30', '午前9:30', '上午9:30']);
    expect(formatGuideTime('9:05', 'en')).toBe('9:05 am');
    expect(formatGuideTime('00:10', 'en')).toBe('12:10 am');
    for (const bad of ['', '25:00', '9', '09:60', 'noon', null, 930]) expect(formatGuideTime(bad, 'en')).toBeNull();
  });

  it('떠나는 시각은 적힌 값, 없으면 도착과 머무는 분, 둘 다 없으면 null', () => {
    const until = (extra: Any) => oneDay([palace({ end_time: undefined, stay_min: undefined, ...extra })]).places[0].until;
    expect(until({ end_time: '11:00' })).toBe('11:00 am');
    expect(until({ stay_min: 45 })).toBe('about 10:15 am'); // 우리가 더해 본 시각
    expect(until({})).toBeNull();
    expect(until({ start_time: '23:30', stay_min: 60 })).toBeNull();
  });

  it('제목과 이름표', () => {
    expect(LANGS.map((l) => [oneDay([], {}, l).title, oneDay([], {}, l).label])).toEqual([
      ['Thursday in Seoul', 'Thu 15 Apr'], ['서울의 목요일', '4월 15일 (목)'], ['ソウルの木曜日', '4月15日(木)'], ['首尔的星期四', '4月15日周四'],
    ]);
    const noDate = { itinerary: { days: [{ stops: [] }, { stops: [] }] } };
    expect(guide(noDate).days[1]).toMatchObject({ date: null, title: 'Day 2', label: 'Day 2' });
    expect(guide(planOf([dayOf([]), { stops: [] }])).days[1]).toMatchObject({ date: '2027-04-16', title: 'Friday in Seoul' });
    expect(guide(planOf([{ date: '2027-02-31', stops: [] }], { input: {} })).days[0].date).toBeNull();
  });

  it('여행 중이면 한국 날짜로 오늘을 편다', () => {
    const g = guide(planOf([dayOf([]), dayOf([], { date: '2027-04-16' })]));
    expect(pickStartDay(g, new Date('2027-04-15T14:59:00Z'))).toBe(0);
    expect(pickStartDay(g, new Date('2027-04-15T15:01:00Z'))).toBe(1); // 한국은 이미 16일
    expect(pickStartDay(g, new Date('2027-05-01T00:00:00Z'))).toBe(0);
    expect(pickStartDay(g, new Date('x'))).toBe(0);
    expect(pickStartDay({ planId: '', lang: 'en', days: [] })).toBe(0);
  });
});

describe('글', () => {
  const textsOf = (value: unknown, name = ''): [string, string][] => (typeof value === 'string' ? [[name, value]]
    : typeof value === 'function' ? [[name, String((value as (...a: unknown[]) => string)('7', '9'))]]
      : Object.entries(value as object).flatMap(([k, v]) => textsOf(v, name ? `${name}.${k}` : k)));

  it('네 언어에 같은 칸이 있고, 비거나 그림 글자나 줄표가 없다', () => {
    const keys = textsOf(GUIDE_COPY.en).map(([k]) => k);
    for (const lang of LANGS) {
      const texts = textsOf(GUIDE_COPY[lang]);
      expect(texts.map(([k]) => k)).toEqual(keys);
      for (const [key, text] of texts) {
        expect(text.trim(), `${lang}.${key}`).not.toBe('');
        expect(text, `${lang}.${key}`).not.toMatch(/\p{Extended_Pictographic}|[\u2013\u2014]|undefined/u);
      }
    }
  });

  it('영어 단추는 18자 안이다', () => {
    const c = GUIDE_COPY.en;
    for (const text of [c.startHere, c.next, c.imHere, c.closeTheDay, c.prevDay, c.nextDay, c.walkWithMap, c.transitWithMap,
      c.naverMap, c.googleMaps, c.takeTaxi, c.showDriver, c.backToStay, c.more, c.allDetails, c.yourPhoto]) expect(text.length, text).toBeLessThanOrEqual(18);
  });

  it('유명한 곳의 귀띔은 그곳에만, 영어 30자 안', () => {
    for (const name of ['경복궁', '북촌 한옥마을', '인사동', '광장시장', '명동', '한강 반포대교 무지개분수', '창덕궁', 'N서울타워', '홍대 거리', '익선동', '서울숲', '해운대 해수욕장 (해변)']) {
      expect((placeWhisper(name, 'en') || '').length, name).toBeGreaterThan(5);
      expect((placeWhisper(name, 'en') || '').length, name).toBeLessThanOrEqual(30);
    }
    for (const other of ['명동교자', '경복궁역 카페', '', '해운대구청']) expect(placeWhisper(other, 'en')).toBeNull();
  });
});

describe('어떤 플랜에도 던지지 않는다', () => {
  // 씨앗이 정해진 난수라 실패하면 같은 플랜으로 다시 볼 수 있다.
  const random = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const JUNK = [null, undefined, '', ' ', 0, -1, NaN, Infinity, true, [], {}, [null], '경복궁', 'Palace', '\ud800', '%E0%A4%A', '<b', '&lt;', '....'.repeat(50), '09:00', '99:99', 37.5, 127, 'lodging', 'food', 'travel', 'KTX', 'walk', 'subway', 'odsay', 'seoul', '2027-04-15', '__proto__', 'constructor'];

  function wreck(value: unknown, next: () => number): unknown {
    if (next() < 0.12) return JUNK[Math.floor(next() * JUNK.length)];
    if (Array.isArray(value)) return value.filter(() => next() > 0.1).map((v) => wreck(v, next));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(() => next() > 0.1).map(([k, v]) => [k, wreck(v, next)]));
    return value;
  }

  const seedPlan = planOf([
    ...full.itinerary.days,
    dayOf([stay(), palace({ recommended_items: ['a', { name: 'b' }], dietary_evidence: [{ verification_status: 'vegan_options' }] }), noodles({ transit_from_prev: subway }), stay()], {
      date: '2027-04-16', city: 'busan', last_to_lodging: subway, lodging: { name: '가짜호텔', address: '부산 가짜로 1' },
      intercity_transit: { mode: 'KTX', from_station: '서울역', to_station: '부산역', est_min: 165, recommended_depart: '09:05', arrival_at: '11:50' },
    }),
  ]);

  function check(g: GuidePlan) {
    for (const day of g.days) {
      expect(day.legs).toHaveLength(day.places.length);
      expect(new Set(day.places.map((p) => p.key)).size).toBe(day.places.length);
      for (const leg of [...day.legs, ...(day.home ? [day.home.leg] : [])]) {
        expect(leg.mode).not.toBe('driver');
        expect(leg.minutes === null || (Number.isInteger(leg.minutes) && leg.minutes > 0)).toBe(true);
        for (const url of [leg.naverUrl, leg.googleUrl]) if (url !== null) expect(url).toMatch(/^https:\/\/(map\.naver\.com\/p|www\.google\.com\/maps)\//);
        expect(leg.googleUrl || '').not.toContain('walking');
      }
      for (const place of [...day.places, ...(day.home ? [day.home.place] : [])]) {
        expect(place.name).not.toBe('');
        expect(place.short).not.toBe('');
        expect(place.rows.length).toBeLessThanOrEqual(2);
      }
    }
    expect(JSON.stringify(g)).not.toMatch(/.{0,60}(?:NaN|undefined|\[object).{0,20}/);
  }

  it('망가뜨린 플랜 3000개', () => {
    for (let seed = 1; seed <= 3000; seed += 1) {
      const broken = wreck(seedPlan, random(seed * 7919));
      const lang = LANGS[seed % 4];
      try { check(guide(broken, lang)); } catch (e) { throw new Error(`seed ${seed}: ${/.{0,80}(?:NaN|undefined|\[object).{0,20}/.exec(JSON.stringify(guide(broken, lang)))?.[0] || (e as Error).message}`); }
    }
  }, 60_000);

  it('아주 긴 글도 곧 끝난다', () => {
    const start = Date.now();
    check(guide(planOf([dayOf([palace({ tip: 'a. '.repeat(20_000), display_name: 'x'.repeat(20_000) }), noodles({ tip: '.'.repeat(20_000) })])])));
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
