/**
 * 투어 글이 실제 일정·계절·만나는 곳과 어긋나지 않게 한다(2026-12-23). 소개 글에는 없는 곳을 적고, 낮에 떠나는
 * 곳을 야경이라 하고, 겨울에 멈추는 분수를 일 년 내내라 하고, 만나는 곳 방향이 화면마다 달랐다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TOURS } from '../../src/data/tours';
import { getTourScenes } from '../../src/components/tours/tourSceneData';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const tour = (id: string) => TOURS.find((t) => t.id === id)!;

describe('나이트투어 만나는 곳 — 3번 출구는 남산 쪽이다', () => {
  it.each(['src/data/tours.ts', 'src/lib/meetingPoint.ts', 'api/_shared/booking-details.js', 'src/components/tours/TourBookingDialog.tsx'])('%s 어디에도 "3번 출구 = 명동성당 방향"이 없다', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/faces Myeongdong Cathedral|toward Myeongdong Cathedral|명동성당 방향|明洞聖堂方面|明洞圣堂方向/);
  });
});

describe('반포 분수 — 4~10월에만 돈다', () => {
  const season = /4\s*[~–〜-]\s*10|April–October|Apr[–-]Oct|April to October|April-October/;
  it.each(LANGS)('나이트투어 요약과 소개(%s)', (lang) => {
    for (const text of [tour('tour-seoul-night').summary[lang], tour('tour-seoul-night').description[lang]]) expect(text).toMatch(season);
  });
  it('플래너가 읽는 한강 자전거 자료에 일 년 내내 돈다는 시간이 없다', () => {
    for (const file of ['src/data/zone_courses/seoul_hangang_bike_banpo_standard.json', 'api/_hangang_bike_index.json']) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toContain('12:00-23:00');
      expect(text, file).toMatch(season);
    }
  });
});

describe('호텔 카드', () => {
  it('여러 호텔이 나눠 쓰던 그림을 호텔 사진처럼 보이지 않는다', () => {
    const page = readFileSync('src/pages/TourDetailPage.tsx', 'utf8');
    const card = page.slice(page.indexOf('className="tour-detail-hotel-media"'), page.indexOf('className="tour-detail-hotel-body"'));
    expect(card).toContain('{hotel.region}');
    expect(card).not.toContain('<img');
    expect(readFileSync('src/data/hotels.ts', 'utf8')).not.toContain('tripcdn.com/images');
  });
});

describe('소개 글과 일정', () => {
  it('나이트투어의 야경 공원(21:40)은 어느 계절에나 해가 진 뒤다', () => {
    const stop = tour('tour-seoul-night').stops!.find((s) => s.name.en.includes('Bugundang'))!;
    expect(stop.time >= '21:00').toBe(true); // 서울에서 해가 가장 늦게 지는 때가 19:57쯤이다
    expect(stop.description.ko).toContain('어느 계절에나 해가 진 뒤');
    expect(stop.description.en).toContain('after dark in every season');
  });
  it('동궁과 월지(17:00~18:15): 10월과 2월을 해 지기 전이라고 단정하지 않는다', () => {
    const pond = tour('tour-gyeongju').stops!.find((s) => s.name.en.startsWith('Donggung'))!;
    expect(pond.tip!.en).toContain('depending on the date');
    expect(Object.values(pond.tip!).join(' ')).not.toMatch(/2~10월|February to October|2〜10月|2月至10月/);
  });
  it('N서울타워: 전용 차량이 정상까지 가지 않는다고 네 언어 모두 밝힌다', () => {
    const tower = TOURS.flatMap((t) => t.stops || []).find((s) => s.name.en.startsWith('N Seoul Tower'))!;
    expect(tower.description.ko).toContain('전용 차량은 정상까지 갈 수 없어');
    expect(tower.description.en).toContain('cannot drive to the top');
    expect(tower.description.ja).toContain('循環バスに乗り換え');
    expect(tower.description.zh).toContain('需换乘缆车或循环巴士');
  });
  it('나이트투어의 노을은 강에 있는 동안 해가 지는 달(4~8월)과 맑은 날만 말한다', () => {
    const night = tour('tour-seoul-night');
    const river = night.stops!.find((s) => s.name.en.startsWith('Banpo'))!;
    expect(river.time <= '18:53').toBe(true); // 4월 1일 서울 일몰 18:53, 가장 늦은 때가 19:57쯤(천문 계산)
    const end = Number(river.time.slice(0, 2)) * 60 + Number(river.time.slice(3)) + river.stay_min;
    expect(end).toBeGreaterThanOrEqual(19 * 60 + 55);
    for (const text of [night.summary, night.description, river.description]) {
      expect(text.ko).toMatch(/4~8월/); expect(text.en).toMatch(/Apr–Aug|April to August/); expect(text.ja).toContain('4〜8月'); expect(text.zh).toContain('4–8月');
    }
    expect([night.description.ko, night.description.en, night.description.ja, night.description.zh].every((t, i) => t.includes(['맑은 날', 'clear days', '晴れた日', '晴天'][i]))).toBe(true);
  });
  it('서울 하루 투어(18~19시 한강)는 분수 공연도 일 년 내내 노을도 약속하지 않는다', () => {
    const seoul = tour('tour-seoul-city');
    const river = seoul.stops!.find((s) => s.time === '18:00')!;
    const scene = getTourScenes('tour-seoul-city').slice(-1)[0];
    const promises = [river.name, river.description, seoul.description, scene.title, ...seoul.highlights.map((h) => h.text)].flatMap((m) => Object.values(m)).join(' ');
    expect(promises).not.toMatch(/분수|Fountain|噴水|喷泉|일몰|노을|sunset|夕日|日落/i);
    expect(scene.body.en).toContain('start after this tour leaves');
    for (const lang of LANGS) expect(scene.body[lang], lang).toMatch(/4월부터 10월|April to October|4〜10月|4–10月/);
  });
  it('3일 투어 둘째 날은 안동과 불국사·석굴암이다', () => {
    const { description } = tour('tour-multicity-3d');
    expect(description.ko).toContain('안동 하회마을');
    expect(description.en).toContain('Andong Hahoe Village');
    expect(description.ja).toContain('安東河回村');
    expect(description.zh).toContain('安东河回村');
    expect(Object.values(description).join(' ')).not.toMatch(/첨성대|황리단길|Cheomseongdae|Hwangridangil|瞻星台|黄理団|皇理团/);
  });
  it('16시에 끝나는 부산 일정에 다리 야경을 약속하지 않는다', () => {
    const stop = tour('tour-multicity-3d').stops!.find((s) => s.time === 'D3 12:00')!;
    expect(Object.values(stop.description).join(' ')).not.toMatch(/야경|夜景|night/i);
  });
  it('DMZ 표를 현장에서만 판다고 하지 않는다', () => {
    const tips = Object.values(tour('tour-dmz').stops![0].tip!).join(' ');
    expect(tips).not.toMatch(/현장에서만|on site only|現地販売のみ|仅当天现场/);
  });
  it('경주 투어: 황리단길은 일정에 없는 곳이라고 밝힌다', () => {
    const scene = getTourScenes('tour-gyeongju').find((s) => s.title.ko.includes('황리단길'))!;
    expect(scene.body.ko).toContain('정해진 일정에는 들어 있지 않고');
    expect(scene.body.en).toContain('not a scheduled stop');
  });
});
