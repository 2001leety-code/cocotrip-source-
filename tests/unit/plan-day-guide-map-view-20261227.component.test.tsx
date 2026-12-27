// @vitest-environment jsdom
/** 화면 안 지도(반반 지도, 밀어 올리는 큰 지도)의 눌러 보기 검사. 지도 엔진과 위치는 가짜이고, 자료는 모두 지어낸 것이다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUIDE_COPY } from '../../src/pages/PlanDetailPage/guide/copy';
import { createLegMap } from '../../src/pages/PlanDetailPage/guide/legMap';
import { trackSteps } from '../../src/pages/PlanDetailPage/guide/whichStep';
import { mountGuide, type GuideMaps } from '../../src/pages/PlanDetailPage/guide/view';
import type { Fix, NoFix } from '../../src/pages/PlanDetailPage/guide/whereAmI';
import type { GuideLang, GuideLeg, GuidePlace, GuidePlan } from '../../src/pages/PlanDetailPage/guide/types';
import type { LngLat } from '../../src/lib/maps/streetWay';

const at = (x: number, y: number): LngLat => [126.98 + x * 0.001, 37.57 + y * 0.001];
const place = (key: string, x: number, y: number, more: Partial<GuidePlace> = {}): GuidePlace => ({
  key, kind: 'place', act: 'see', name: `Place ${key}`, short: `Place ${key}`, nameKo: `장소 ${key}`, time: null, until: null, lat: at(x, y)[1], lng: at(x, y)[0],
  addressKo: '서울특별시 지어낸로 1', photo: null, rows: [], more: [], alert: null, say: null, ...more,
});
const leg = (more: Partial<GuideLeg> = {}): GuideLeg => ({ mode: 'walk', minutes: 10, estimated: false, steps: [], naverUrl: 'https://map.naver.com/p/search/a', googleUrl: 'https://www.google.com/maps/search/?api=1&query=a', fromHere: { naverUrl: null, googleUrl: null }, train: null, ...more });
const way = { kind: 'subway' as const, line: '3', color: '#ef7c1c', from: 'Anguk', to: 'Jongno', exit: '8', path: [at(6, 6), at(10, 10)], start: at(6, 6), end: at(10, 10) };
const walk = { kind: 'walk' as const, line: null, color: null, from: null, to: null, exit: null, path: null, start: null, end: null };
function trip(lang: GuideLang = 'en'): GuidePlan {
  return { planId: 'invented', lang, days: [{
    index: 0, date: null, title: 'Day one', label: 'Day 1',
    places: [place('a', 5, 5), place('b', 12, 12), place('c', 20, 14), place('d', 21, 15, { lat: null, lng: null })],
    legs: [leg({ start: at(0, 0) }), leg({ mode: 'transit', minutes: 25, start: at(5, 5), ways: [walk, way, walk], steps: [{ kind: 'walk', line: null, color: null, from: null, to: null, exit: null, minutes: 2 }, { kind: 'subway', line: '3', color: '#ef7c1c', from: 'Anguk', to: 'Jongno', exit: '8', minutes: 9 }, { kind: 'walk', line: null, color: null, from: null, to: null, exit: null, minutes: 2 }] }), leg({ mode: 'ride', start: at(12, 12) }), leg()],
    home: null,
  }] };
}
const tick = (ms = 0) => new Promise((done) => { setTimeout(done, ms); });
let root: HTMLElement;
let view: { destroy: () => void } | null = null;
let onFix: ((fix: Fix) => void) | null = null;
let onNone: ((why: NoFix) => void) | null = null;
const calls = { base: 0, gone: 0, stopped: 0, warm: 0 };
let wanted = false;
const $ = (sel: string) => root.querySelector<HTMLElement>(sel);
const go = async () => { root.querySelector<HTMLElement>('.pg-ui .pg-go')!.click(); await tick(2); };
const words = GUIDE_COPY.en.map;
const maps = (): GuideMaps => ({
  base: () => { calls.base += 1; const node = document.createElement('div'); return { node, look() {}, destroy() { calls.gone += 1; node.remove(); } }; },
  warm: () => { calls.warm += 1; },
  better: async (steps) => steps.map((step) => ({ ...step, rough: false })), // 진짜 길을 찾았다고 치자
  watch: (a, b) => { onFix = a; onNone = b; wanted = true; return () => { calls.stopped += 1; }; },
  wants: () => wanted,
  forget: () => { wanted = false; },
});
async function mount(lang: GuideLang = 'en', more: Partial<GuideMaps> = {}) {
  view = mountGuide(root, { guide: trip(lang), who: 'u-me', at: { screen: 'board', day: 0, stop: 0 }, maps: { ...maps(), ...more }, onFullPlan: vi.fn() });
  await tick();
}
const fix = (x: number, y: number, weak = false) => onFix!({ at: at(x, y), weak });

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, '', '/my-plans/invented');
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  Object.assign(calls, { base: 0, gone: 0, stopped: 0, warm: 0 });
  wanted = false; onFix = null; onNone = null;
  root = document.body.appendChild(document.createElement('section'));
});
afterEach(async () => {
  view?.destroy(); view = null;
  root.remove();
  await tick(5);
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('화면 안 지도', () => {
  it('누르기 전에는 위치를 묻지 않고, 누르면 점이 서고 남은 분이 줄어든다', async () => {
    await mount();
    await go();
    expect($('.pg-map-ask')!.textContent).toBe(words.showMe);
    expect(onFix).toBeNull();
    expect(root.querySelectorAll('.pg-ui .pg-go')).toHaveLength(1);
    $('.pg-map-ask')!.click();
    expect($('.pg-map-ask')!.textContent).toBe(words.looking);
    fix(2.6, 2.6);
    expect($('.pg-map-ask')!.textContent).toBe(words.hideMe);
    expect($('.pg-board')!.textContent).toMatch(/5\s*min/);
  });
  it('길에서 벗어나거나 지하철을 탈 때는 남은 분을 지어내지 않는다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    fix(4, 4);
    expect($('.pg-board')!.textContent).toMatch(/^\s*[23]\s*min/);
    fix(20, 20);
    expect($('.pg-board')!.textContent).toMatch(/10\s*min/);
    await go(); await go();
    fix(10, 10);
    expect($('.pg-board')!.textContent).toMatch(/25\s*min/);
  });
  it('다 오면 단추의 말이 바뀌고, 다시 멀어지면 돌아온다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    fix(5, 5);
    expect($('.pg-go-label')!.textContent).toBe(words.near);
    fix(4.4, 4.4);
    expect($('.pg-go-label')!.textContent).toBe(words.near);
    fix(2, 2);
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    expect($('.pg-go-hot')).toBeNull();
  });
  it('진짜 길을 모르면(점선) 점을 옮기거나 분을 줄이지 않고, 점선이 어림이라고 말한다', async () => {
    await mount('en', { better: async (steps) => steps });
    await go();
    $('.pg-map-ask')!.click();
    fix(2.6, 2.6);
    expect($('.pg-board')!.textContent).toMatch(/10\s*min/);
    onNone!('denied');
    expect(root.textContent).toContain(words.dotted);
    expect(root.textContent).not.toContain(words.follow);
  });
  it('위치를 끄면 다음 길에서 저절로 켜지지 않는다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    fix(2, 2);
    $('.pg-map-ask')!.click();
    expect(calls.stopped).toBeGreaterThan(0);
    expect($('.pg-map-ask')!.textContent).toBe(words.showMe);
    onFix = null;
    await go(); await go();
    expect($('.pg-map-ask')!.textContent).toBe(words.showMe);
    expect(onFix).toBeNull();
  });
  it('바로 옆으로 가는 길은 떠나자마자 다 왔다고 하지 않고, 오차가 큰 위치로도 그러지 않는다', async () => {
    const near = trip();
    near.days[0].places[0] = place('a', 0.35, 0);
    view = mountGuide(root, { guide: near, who: 'u-me', at: { screen: 'board', day: 0, stop: 0 }, maps: maps(), onFullPlan: vi.fn() });
    await tick();
    await go();
    $('.pg-map-ask')!.click();
    fix(0, 0);
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    onFix!({ at: at(0.35, 0), weak: false, error: 100 });
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    onFix!({ at: at(0.2, 0), weak: false, error: 20 }); // 떠난 곳에 서 있는데 폰이 18m 앞을 알려 준 것
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    onFix!({ at: at(0.35, 0), weak: false, error: 10 });
    expect($('.pg-go-label')!.textContent).toBe(words.near);
    fix(0, 0);
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
  });
  it('백 미터 남짓한 길에서 오차 안에 떠난 곳이 아직 들어 있으면 다 왔다고 하지 않는다', async () => {
    const near = trip();
    near.days[0].places[0] = place('a', 1.2, 0);
    view = mountGuide(root, { guide: near, who: 'u-me', at: { screen: 'board', day: 0, stop: 0 }, maps: maps(), onFullPlan: vi.fn() });
    await tick();
    await go();
    $('.pg-map-ask')!.click();
    onFix!({ at: at(0.7, 0), weak: false, error: 63 });
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    onFix!({ at: at(1.1, 0), weak: false, error: 20 });
    expect($('.pg-go-label')!.textContent).toBe(words.near);
  });
  it('수첩을 넘기다 둘째 손가락이 닿아도 단추가 멈추지 않는다', async () => {
    const two = trip();
    two.days.push({ ...two.days[0], index: 1, title: 'Day two', label: 'Day 2' });
    view = mountGuide(root, { guide: two, who: 'u-me', at: { screen: 'board', day: 0, stop: 0 }, maps: maps(), onFullPlan: vi.fn() });
    await tick();
    const touch = (node: EventTarget, type: string, id: number, x: number) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId: id, isPrimary: id === 1, clientX: x, clientY: 300 }));
    const stage = $('.pg-stage')!;
    touch(stage, 'pointerdown', 1, 200); touch(window, 'pointermove', 1, 170);
    touch(stage, 'pointerdown', 2, 100); touch(window, 'pointermove', 2, 40); touch(window, 'pointerup', 2, 40);
    touch(window, 'pointercancel', 1, 170);
    await tick(5);
    expect(root.querySelectorAll('.pg-next-page')).toHaveLength(0);
    await go();
    expect($('.pg-map-ask')).not.toBeNull();
  });
  it('흐린 자리로는 다 왔다고 하지 않는다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    fix(5, 5, true);
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
  });
  it('아직 먼 나라에 있으면 점을 놓지 않고 한 번만 알려 준다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    onFix!({ at: [-0.1, 51.5], weak: false });
    expect(root.textContent).toContain(words.far);
    expect($('.pg-board')!.textContent).toMatch(/10\s*min/);
    fix(5, 5);
    expect($('.pg-go-label')!.textContent).toBe(words.near);
    onFix!({ at: [2.35, 48.86], weak: false });
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    expect($('.pg-board')!.textContent).toMatch(/10\s*min/);
  });
  it('거절하면 막히지 않고 말해 주고, 단추로 다시 켤 수 있다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    fix(5, 5);
    onNone!('denied'); // 쓰다가 폰 설정에서 끈 때도 같다
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    expect(root.textContent).toContain(words.denied);
    expect($('.pg-map-ask')!.textContent).toBe(words.showMe);
    await go();
    expect($('h1')!.textContent).toContain('Place a');
  });
  it('지하철은 할 일을 하나씩 보여 주고, 누르면 다음 할 일, 위치를 켜면 저절로 넘어간다', async () => {
    await mount();
    await go(); await go(); await go();
    const plate = () => $('.pg-map-now')!.textContent || '';
    expect(plate()).toContain('1/3');
    expect(plate()).toContain('Anguk');
    $('.pg-map-now')!.click();
    expect(plate()).toContain('2/3');
    expect(plate()).toMatch(/Anguk . Jongno/);
    $('.pg-map-ask')!.click();
    fix(8, 8); fix(8.1, 8.1);
    expect(plate()).toContain('2/3');
    fix(11.5, 11.5, true); fix(11.5, 11.5, true); // 지하에서 튄 흐린 위치
    expect(plate()).toContain('2/3');
    fix(11.5, 11.5);
    expect(plate()).toContain('2/3');
    fix(11.6, 11.6);
    expect(plate()).toContain('3/3');
    expect(plate()).toContain('Place b');
    // 미리 본 것은 한 번 되돌리고, 손님이 또 고르면 그 말을 따른다.
    const clock = vi.spyOn(performance, 'now'); let time = performance.now();
    const later = () => { time += 9000; clock.mockReturnValue(time); fix(11.6, 11.6); };
    $('.pg-map-now')!.click(); expect(plate()).toContain('1/3');
    later(); expect(plate()).toContain('3/3');
    $('.pg-map-now')!.click(); later(); later();
    expect(plate()).toContain('1/3');
    clock.mockRestore();
  });
  /** 역의 자리를 모르는 길: 걷기 2분, 지하철, 걷기. 떠나는 곳은 (5, 5), 갈 곳은 (12, 12). */
  const blindWay = async () => {
    const guide = trip();
    guide.days[0].legs[1].ways = [walk, { ...way, path: null, start: null, end: null }, walk];
    view = mountGuide(root, { guide, who: 'u-me', at: { screen: 'board', day: 0, stop: 0 }, maps: maps(), onFullPlan: vi.fn() });
    await tick();
    await go(); await go(); await go();
    $('.pg-map-ask')!.click();
    return () => $('.pg-map-now')!.textContent || '';
  };
  it('타는 곳의 자리를 모르는 길도, 걸어서 못 올 만큼 가면 타는 안내로, 다 오면 마지막 안내로 넘어간다', async () => {
    const plate = await blindWay();
    fix(5.5, 5.5); fix(6.5, 6.5); // 걸어서 2분인 역까지
    expect(plate()).toContain('1/3');
    fix(9, 9, true); // 흐린 위치로는 넘기지 않는다
    expect(plate()).toContain('1/3');
    fix(9, 9);
    expect(plate()).toContain('2/3');
    fix(11.9, 11.9);
    expect(plate()).toContain('3/3');
    expect($('.pg-go')!.textContent).toContain(words.near);
  });
  it('자리를 모르는 길: 멀리서 위치를 켠 손님은 아직 안 떠났을 수 있다. 떠난 곳에 왔다가 멀어질 때만 넘긴다', async () => {
    const plate = await blindWay();
    fix(8, 8); fix(7.8, 7.8); // 산책하던 곳에서 켰다
    expect(plate()).toContain('1/3');
    fix(6.5, 6.5); fix(5, 5);
    expect(plate()).toContain('1/3');
    fix(8, 8);
    expect(plate()).toContain('2/3');
    fix(5, 5); // 숙소로 돌아왔다
    expect(plate()).toContain('1/3');
  });
  it('자리를 모르는 길: 열차 안에서 처음 켜도 더 멀어지면 타는 안내로 넘어간다', async () => {
    const plate = await blindWay();
    fix(8, 8);
    expect(plate()).toContain('1/3');
    fix(10, 10);
    expect(plate()).toContain('2/3');
  });
  it('자리를 모르는 길: 열차가 갈 곳 옆을 지나쳐 가면 타는 안내로 되돌린다', async () => {
    const plate = await blindWay();
    fix(5, 5); fix(9, 9); fix(12, 12);
    expect(plate()).toContain('3/3');
    fix(13, 13); // 둘레를 조금 걷는 것은 지나친 것이 아니다
    expect(plate()).toContain('3/3');
    fix(14, 14);
    expect(plate()).toContain('2/3');
    expect($('.pg-go')!.textContent).not.toContain(words.near);
    fix(12, 12);
    expect(plate()).toContain('3/3');
  });
  it('자리를 모르는 길: 손님이 다시 고른 안내는 다음 일이 생길 때까지 그대로 둔다', async () => {
    const plate = await blindWay();
    const clock = vi.spyOn(performance, 'now'); let time = performance.now();
    const later = () => { time += 9000; clock.mockReturnValue(time); fix(9, 9); };
    fix(5, 5); fix(9, 9);
    expect(plate()).toContain('2/3');
    $('.pg-map-now')!.click(); $('.pg-map-now')!.click();
    expect(plate()).toContain('1/3');
    later(); later(); later();
    expect(plate()).toContain('1/3');
    fix(12, 12);
    expect(plate()).toContain('3/3');
    clock.mockRestore();
  });
  it('길을 다시 그린 것은 새 위치로 세지 않고, 다른 앱에 다녀오면 전의 자리를 잊는다', async () => {
    let found: () => void = () => {};
    await mount('en', { better: (steps) => new Promise((done) => { found = () => done(steps.map((step) => ({ ...step, rough: false }))); }) });
    await go(); found(); await go(); await go();
    const plate = () => $('.pg-map-now')!.textContent || '';
    $('.pg-map-ask')!.click();
    fix(11.5, 11.5);
    found(); await tick(2);
    expect(plate()).toContain('1/3');
    fix(11.6, 11.6);
    expect(plate()).toContain('3/3');
    fix(12, 12);
    expect($('.pg-go-label')!.textContent).toBe(words.near);
    onNone!('away');
    expect($('.pg-go-label')!.textContent).toBe(GUIDE_COPY.en.tapWhenThere);
    expect($('.pg-map-ask')!.textContent).toBe(words.looking);
    fix(12, 12);
    expect($('.pg-map-ask')!.textContent).toBe(words.hideMe);
  });
  it('어림으로 이은 짧은 끝 토막에서는 남은 분을 더 줄이지 않는다', async () => {
    await mount('en', { better: async (steps) => steps.map((step) => ({ ...step, rough: false, path: [at(0, 0), at(4.7, 4.7), at(5, 5)], loose: [false, true] })) });
    await go();
    $('.pg-map-ask')!.click();
    fix(2.6, 2.6);
    expect($('.pg-board')!.textContent).toMatch(/5\s*min/);
    fix(4.85, 4.85);
    expect($('.pg-board')!.textContent).toMatch(/5\s*min/);
    onNone!('denied');
    expect(root.textContent).toContain(words.follow);
  });
  it('모르는 토막이 길면 얼마나 돌아갈지 몰라서 플랜의 분을 그대로 둔다', async () => {
    await mount('en', { better: async (steps) => steps.map((step) => ({ ...step, rough: false, path: [at(0, 0), at(3, 3), at(5, 5)], loose: [false, true] })) });
    await go();
    $('.pg-map-ask')!.click();
    fix(2.6, 2.6);
    expect($('.pg-board')!.textContent).toMatch(/10\s*min/);
    onNone!('denied');
    expect(root.textContent).toContain(words.dotted);
  });
  it('택시는 종이가 먼저이고, 단추를 누르면 화면 안 지도가 열린다. 지도 앱은 그 안에 있다', async () => {
    await mount();
    for (let k = 0; k < 5; k += 1) await go();
    expect($('.pg-slip-name')!.textContent).toBe('장소 c');
    expect($('.pg-map-main')!.textContent).toBe(words.ridingMap);
    $('.pg-map-main')!.click();
    await tick(5);
    expect($('.pg-map-ask')).not.toBeNull();
    $('.pg-map-apps')!.click();
    expect([...root.querySelectorAll<HTMLAnchorElement>('.pg-sheet-act')].map((a) => a.textContent)).toEqual([GUIDE_COPY.en.googleMaps, GUIDE_COPY.en.naverMap]);
  });
  it('택시는 갈 곳이 찻길에서 떨어져 있어도(다리, 공원) 찻길 위의 남은 분을 센다', async () => {
    await mount('en', { better: async (steps) => steps.map((step) => ({ ...step, rough: false, path: [at(12, 12), at(16, 12), at(18, 12), at(20, 14)], loose: [false, true] })) });
    for (let k = 0; k < 5; k += 1) await go();
    $('.pg-map-main')!.click();
    await tick(5);
    $('.pg-map-ask')!.click();
    const minutes = () => Number(/(\d+)\s*min/.exec($('.pg-board')!.textContent || '')![1]);
    fix(12.1, 12);
    expect(minutes()).toBe(10);
    fix(15, 12);
    const half = minutes();
    expect(half).toBeLessThan(9);
    fix(17.9, 12);
    expect(minutes()).toBeLessThan(half);
    const last = minutes();
    fix(19, 13); // 찻길을 벗어난 토막에서는 세던 분을 그대로 둔다
    expect(minutes()).toBe(last);
  });
  it('자리를 모르는 곳으로 가는 길은 지금까지의 표지판 화면이다', async () => {
    await mount();
    for (let k = 0; k < 7; k += 1) await go();
    expect($('.pg-road')).not.toBeNull();
    expect($('.pg-map-ask')).toBeNull();
  });
  it('떠나면 지도와 위치 읽기를 모두 닫는다', async () => {
    await mount();
    await go();
    $('.pg-map-ask')!.click();
    await go();
    expect(calls.stopped).toBeGreaterThan(0);
    await go(); await go();
    view!.destroy(); view = null;
    await tick(5);
    expect(calls.gone).toBe(calls.base);
  });
  it('길을 못 찾아도, 지도가 늦어도 단추는 눌린다', async () => {
    await mount('en', { better: () => new Promise(() => {}) });
    await go(); await go();
    expect($('h1')!.textContent).toContain('Place a');
    view!.destroy(); view = null;
    await mount('en', { better: async () => { throw new Error('no'); } });
  });
  it.each(['en', 'ko', 'ja', 'zh'] as GuideLang[])('%s: 지도 화면의 말이 모두 그 언어로 나온다', async (lang) => {
    await mount(lang);
    await go();
    expect($('.pg-map-ask')!.textContent).toBe(GUIDE_COPY[lang].map.showMe);
    expect($('.pg-map-apps')!.textContent).toBe(GUIDE_COPY[lang].map.apps);
    expect($('.pg-map-by')!.textContent).toContain('OpenStreetMap');
  });
});

describe('지도에 그리는 선', () => {
  it('길을 확인하지 못한 마지막 토막만 점선이고, 벗어난 자리에서는 온 길을 그리지 않는다', () => {
    const strokes: { color: string; dash: number[]; long: number }[] = [];
    let dash: number[] = []; let first = [0, 0]; let long = 0;
    const pen = { setTransform() {}, clearRect() {}, arc() {}, fill() {}, strokeStyle: '', lineWidth: 0,
      setLineDash(d: number[]) { dash = d; }, beginPath() { long = 0; }, moveTo(x: number, y: number) { first = [x, y]; },
      lineTo(x: number, y: number) { long += Math.hypot(x - first[0], y - first[1]); first = [x, y]; },
      stroke() { if (long > 1) strokes.push({ color: this.strokeStyle, dash, long }); long = 0; } };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(pen as unknown as null);
    const base = { node: document.createElement('div'), look() {}, destroy() {} };
    const map = createLegMap({ base, parts: [{ kind: 'walk', path: [at(0, 0), at(0, 4), at(0, 8), at(0, 10)], loose: [false, true] }], others: [], goalAt: at(0, 10), you: 'Me', goal: document.createElement('div') });
    map.frame(390, 700, { top: 0, bottom: 0 }); map.draw(1); map.snap();
    const red = strokes.filter((q) => q.color === '#c23b2a');
    expect(red.map((q) => q.dash.length > 0)).toEqual([false, true]);
    expect(red[0].long / red[1].long).toBeCloseTo(4, 0);
    expect(map.locate(at(0, 9))[0].guess).toBe(true);
    expect(map.locate(at(0, 5))[0].guess).toBe(false);
    // 노선을 타고 북쪽 역에 내려, 바로 옆 인도로 300m 되돌아 걷는다(명동역에서 명동성당 가는 길의 모양). 폰의 위치는 8m 씩 흔들린다.
    map.reroute([{ kind: 'walk', path: [at(-2, 0), at(0, 0)] }, { kind: 'subway', path: [at(0, 0), at(0, 10)] }, { kind: 'walk', path: [at(0.02, 10), at(0.02, 7)] }]);
    const parts = [{ walk: true, rough: false }, { walk: false, rough: false }, { walk: true, rough: false }];
    const track = trackSteps();
    const seen: number[] = [];
    const walked = (x: number, y: number) => { track.see(map.locate(at(x + (seen.length % 2 ? 0.09 : -0.09), y)), parts, true); seen.push(track.now); };
    for (const x of [-2, -1.5, -1, -0.5, 0]) walked(x, 0);
    expect(new Set(seen)).toEqual(new Set([0]));
    for (let y = 1; y <= 10; y += 0.5) walked(0, y);
    expect(seen.slice(8)).toEqual(seen.slice(8).map(() => 1)); // 되돌아 걸을 인도 옆을 지날 때도 아직 지하철이다
    for (let y = 9.9; y >= 7; y -= 0.1) walked(0.02, y);
    expect(seen[seen.length - 1]).toBe(2);
    expect(seen.slice(seen.indexOf(2)).every((k) => k === 2)).toBe(true); // 한 번 걷기로 넘어가면 지하철로 되돌아가지 않는다
    expect(seen.length - 1 - seen.lastIndexOf(1)).toBeGreaterThan(20); // 역에서 100m 안에 넘어간다
    const after = (...way: [number, number][]) => { const t = trackSteps(); for (const [x, y] of way) t.see(map.locate(at(x, y)), parts, true); return t.now; };
    // 열차 안에서 위치를 처음 켜면 아직 지하철이고, 역에 닿을 때까지 그대로다.
    expect(after([0, 7.5], [0, 8])).toBe(1);
    expect(after([0, 7.5], [0, 8], [0, 8.5], [0, 9], [0, 9.5], [0, 10])).toBe(1);
    // 열차가 섰을 때 흐린 위치가 앞뒤로 튀어도 내렸다고 하지 않는다.
    const held = trackSteps();
    for (const [y, blur] of [[5, 10], [6, 10], [8, 10], [8.23, 30], [7.78, 30], [7.81, 30]]) held.see(map.locate(at(0, y)), parts, true, blur);
    expect(held.now).toBe(1);
    // 지하에서 위치가 한 번도 안 왔거나 내리기 전에 끊겼어도, 역에서 나와 걸으면 걷기로 넘어간다.
    expect(after([-2, 0], [0, 0], [0.02, 9.8], [0.02, 9.5], [0.02, 9.2], [0.02, 9])).toBe(2);
    expect(after([-2, 0], [0, 0], [0, 3], [0, 4], [0, 5], [0, 8.7], [0.02, 8.5], [0.02, 8.2], [0.02, 8], [0.02, 7.8])).toBe(2);
    // 걷다가 잠깐 역 쪽으로 되돌아가도 지하철로 돌아가지 않는다.
    expect(after([0, 5], [0, 6], [0, 7], [0, 10], [0.02, 9.5], [0.02, 9.2], [0.02, 9], [0.02, 9.3], [0.02, 9.6], [0.02, 9.7])).toBe(2);
    // 옆 블록의 인도(31m 옆) 쪽으로 위치가 잡혀도, 그 길을 거꾸로 가고 있으면 아직 지하철이다.
    map.reroute([{ kind: 'walk', path: [at(-2, 0), at(0, 0)] }, { kind: 'subway', path: [at(0, 0), at(0, 10)] }, { kind: 'walk', path: [at(0.35, 10), at(0.35, 7)] }]);
    expect(after([0.35, 7.5], [0.35, 8], [0.35, 8.4])).toBe(1);
    // 지하철에서 내려 잠깐 걸어(30m, 50m, 90m) 버스로 갈아탄다. 폰의 오차가 커도 버스를 기다리는 동안은 걷기이고, 역에 닿기 전에는 지하철, 버스를 타면 버스다.
    for (const metres of [30, 50, 90]) for (const blur of [10, 20, 30, 45]) {
      const far = metres / 88.2;
      map.reroute([{ kind: 'subway', path: [at(0, 0), at(0, 10)] }, { kind: 'walk', path: [at(0, 10), at(far, 10)] }, { kind: 'bus', path: [at(far, 10), at(far, 20)] }]);
      const three = [{ walk: false, rough: false }, { walk: true, rough: false }, { walk: false, rough: false }];
      const t = trackSteps();
      const go = (...way: [number, number][]) => { for (const [x, y] of way) t.see(map.locate(at(x, y)), three, true, blur); return t.now; };
      expect(go([0, 5], [0, 6], [0, 7], [0, 8], [0, 9], [0, 9.6], [0, 10])).toBe(0);
      expect(go([far * 0.84, 10], [far * 0.96, 10], [far, 10], [far, 10])).toBe(1);
      expect(go([far, 11], [far, 12], [far, 13])).toBe(2);
      // 지하라 위치가 없다가, 갈아타는 길 중간에서야 잡혀도 같다.
      const u = trackSteps();
      const up = (...way: [number, number][]) => { for (const [x, y] of way) u.see(map.locate(at(x, y)), three, true, blur); return u.now; };
      expect(up([far * 0.75, 10], [far * 0.85, 10], [far, 10], [far, 10])).toBe(1);
      expect(up([far, 11], [far, 12], [far, 13])).toBe(2);
    }
    // 온 쪽으로 되돌아 50m, 80m 걸어 갈아타도 같다(선로에서 5m 떨어진 인도).
    for (const metres of [50, 80]) for (const blur of [10, 20, 30, 45]) {
      const stop = 10 - metres / 111;
      map.reroute([{ kind: 'subway', path: [at(0, 0), at(0, 10)] }, { kind: 'walk', path: [at(0.057, 10), at(0.057, stop)] }, { kind: 'bus', path: [at(0.057, stop), at(0.057, stop - 10)] }]);
      const three = [{ walk: false, rough: false }, { walk: true, rough: false }, { walk: false, rough: false }];
      const t = trackSteps();
      const go = (...way: number[][]) => way.map(([x, y]) => { t.see(map.locate(at(x, y)), three, true, blur); return t.now; });
      expect(new Set(go([0, 5], [0, 6], [0, 7], [0, 8], [0, 9], [0, 9.3], [0, 9.6], [0, 9.8], [0, 10]))).toEqual(new Set([0]));
      const steps = go(...Array.from({ length: 11 }, (_, n) => [0.057, 10 - ((10 - stop) * n) / 10]));
      expect(steps[steps.length - 1]).toBe(1);
      expect(new Set(go([0.057, stop], [0.057, stop], [0.057, stop]))).toEqual(new Set([1])); // 버스를 기다린다
      expect(go([0.057, stop - 1], [0.057, stop - 2], [0.057, stop - 3]).pop()).toBe(2);
    }
    // 북쪽으로 걸어 횡단보도를 건너고, 온 쪽으로 되돌아가 버스를 탄다. 버스는 처음 걷던 쪽으로 가고 내려서는 잠깐 걷는다. 정류장에 갈 때까지는 걷기다.
    for (const blur of [5, 10, 20, 30]) {
      const m = (x: number, y: number): [number, number] => [x / 88.2, y / 111];
      const to = (x: number, y: number) => at(...m(x, y));
      map.reroute([{ kind: 'walk', path: [to(0, 0), to(0, 65), to(12, 65), to(12, -65)] }, { kind: 'bus', path: [to(12, -65), to(12, 1000)] }, { kind: 'walk', path: [to(12, 1000), to(62, 1000)] }]);
      const three = [{ walk: true, rough: false }, { walk: false, rough: false }, { walk: true, rough: false }];
      const t = trackSteps();
      const go = (x: number, ...ys: number[]) => ys.map((y) => { t.see(map.locate(to(x, y)), three, true, blur); return t.now; });
      expect(new Set([...go(0, 0, 10, 20, 26, 30, 35, 40, 45, 50, 55, 60, 65), ...go(12, 65, 50, 35, 20, 5, -10, -25, -40, -55, -65, -65)])).toEqual(new Set([0]));
      expect(go(12, 60, 150, 300, 500, 800, 1000).pop()).toBe(1);
      go(12, 1000); expect(go(40, 1000, 1000).pop()).toBe(2);
    }
    map.reroute([{ kind: 'walk', path: [at(0, 0), at(0, 10)] }]); map.draw(1);
    strokes.length = 0;
    map.me({ p: 0.5, at: at(2, 5), off: true }); map.snap();
    expect(strokes.some((q) => q.color === '#1c6b57')).toBe(false);
    map.me(null); map.me({ p: 0.5, at: at(0, 5), off: false }); map.snap();
    expect(strokes.some((q) => q.color === '#1c6b57')).toBe(true);
    map.destroy();
  });
});
