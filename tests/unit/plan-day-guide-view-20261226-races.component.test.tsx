// @vitest-environment jsdom
/** 하루 안내: 움직이는 도중에 뒤로 가기·화면 돌리기·크기 바꾸기가 와도 두 화면이 겹치지 않는다. 자료는 지어낸 것이다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountGuide, type GuideSpot } from '../../src/pages/PlanDetailPage/guide/view';
import type { GuideLeg, GuidePlace, GuidePlan } from '../../src/pages/PlanDetailPage/guide/types';

const place = (key: string): GuidePlace => ({ key, kind: 'place', act: 'see', name: `Place ${key}`, short: `Place ${key}`, nameKo: `장소 ${key}`, time: null, until: null, lat: null, lng: null, addressKo: '지어낸로 1', photo: null, rows: [], more: [], alert: null, say: null });
const leg = (mode: 'walk' | 'ride'): GuideLeg => ({ mode, minutes: 7, estimated: true, steps: [], naverUrl: 'https://map.naver.com/p/search/a', googleUrl: null, fromHere: { naverUrl: null, googleUrl: null }, train: null });
const trip: GuidePlan = { planId: 'invented', lang: 'en', days: [{ index: 0, date: null, title: 'Day', label: 'Day 1', places: ['a', 'b', 'c'].map(place), legs: [leg('ride'), leg('walk'), leg('ride')], home: null }] };

// 한 장면씩 손으로 돌리는 시계.
let queue: FrameRequestCallback[] = [];
let now = 0;
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
async function play(ms: number) {
  for (let t = 0; t < ms; t += 40) {
    now += 40;
    const run = queue; queue = [];
    run.forEach((f) => f(now));
    await flush();
  }
}
// 정한 시간이 아니라 뒤로 간 일이 실제로 온 때까지 기다린다(시험이 몰리면 늦게 온다).
const arrived = () => new Promise<void>((done, fail) => {
  const came = () => { clearTimeout(stop); setTimeout(done, 0); };
  const stop = setTimeout(() => { window.removeEventListener('popstate', came); fail(new Error('뒤로 가지 않았다')); }, 4000);
  window.addEventListener('popstate', came, { once: true });
});
const popped = async () => { await arrived(); await flush(); };

let root: HTMLElement;
let view: { destroy: () => void };
let width = 390;
let spots: GuideSpot[] = [];
const reds = () => [...root.querySelectorAll<HTMLElement>('.pg-ui .pg-go')];
const red = () => { reds()[0]?.click(); };
/** 화면 하나에 바탕 하나, 단추 하나, 큰 낱말 하나. */
function expectOneScreen(what: string) {
  expect(reds().map((n) => n.textContent), what).toHaveLength(1);
  expect(root.querySelectorAll('.pg-world > .pg-lay').length, what).toBeLessThanOrEqual(1);
  expect(root.querySelectorAll('.pg-word').length, what).toBeLessThanOrEqual(1);
}

beforeEach(async () => {
  queue = []; now = 0; spots = []; width = 390;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/my-plans/invented');
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => queue.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => { queue = []; });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  root = document.body.appendChild(document.createElement('section'));
  Object.defineProperty(root, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => (width === 390 ? 844 : 390) });
  view = mountGuide(root, { guide: trip, at: { screen: 'board', day: 0, stop: 0 }, onMove: (s) => { spots.push(s); }, onFullPlan: () => {} });
  await flush();
  await play(2500);
  expectOneScreen('start');
});
afterEach(async () => {
  view.destroy();
  root.remove();
  if ((window.history.state as { planGuide?: number } | null)?.planGuide) { window.history.back(); await popped(); }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const turn = () => { width = 844; window.dispatchEvent(new Event('resize')); };

describe('움직이는 도중', () => {
  it.each([400, 800, 1200, 1600, 2000])('길로 가는 %i ms 에 뒤로 가면 수첩만 남는다', async (ms) => {
    red();
    await play(ms);
    window.history.back();
    await popped();
    await play(5000);
    expect(spots.at(-1)!.screen).toBe('board');
    expectOneScreen(`back at ${ms}`);
    expect(root.querySelectorAll('.pg-maps, .pg-slip')).toHaveLength(0);
  });

  it.each([400, 1200, 2400])('도장을 찍고 다음 길로 가는 %i ms 에 뒤로 가면 화면이 겹치지 않는다', async (ms) => {
    red(); await play(5000);
    red(); await play(4000);
    red(); await play(ms);
    window.history.back();
    await popped();
    await play(8000);
    expectOneScreen(`back at ${ms}`);
  });

  it.each([400, 800, 1600])('길로 가는 %i ms 에 폰을 돌리면 화면이 겹치지 않는다', async (ms) => {
    red();
    await play(ms);
    turn();
    await flush();
    await play(5000);
    expectOneScreen(`turn at ${ms}`);
  });

  it('마구 눌러도 한 화면이다', async () => {
    for (let i = 0; i < 40; i += 1) { red(); await play(120); }
    await play(8000);
    expectOneScreen('mash');
  });
});

it('기사님께 보이는 종이는 폰을 옆으로 돌려도 닫히지 않는다', async () => {
  red();
  await play(5000);
  root.querySelector<HTMLElement>('button.pg-slip')!.click();
  await play(500);
  expect(root.querySelector('.pg-driver')).not.toBeNull();
  turn();
  await play(500);
  expect(root.querySelector('.pg-driver')).not.toBeNull();
});

describe('미리 보기', () => {
  it('화면을 돌려도 미리 보기로 남고, 가지 않은 곳에 도장이 찍히지 않는다', async () => {
    (root.querySelectorAll<HTMLElement>('.pg-slot')[1]).click();
    await flush();
    await play(2500);
    expect(reds()[0].textContent).toContain('Show the way');
    expect(spots.at(-1)).toMatchObject({ screen: 'here', stop: 1, peek: true });
    width = 844;
    window.dispatchEvent(new Event('resize'));
    await flush();
    await play(2500);
    width = 390;
    window.dispatchEvent(new Event('resize'));
    await flush();
    await play(2500);
    expect(reds()[0].textContent).toContain('Show the way');
    red();
    await flush();
    await play(3000);
    expect(spots.at(-1)).toMatchObject({ screen: 'way', stop: 1 });
    expect(Object.keys({ ...localStorage, ...sessionStorage }).filter((k) => k.startsWith('plan-guide:'))).toEqual([]); // 미리 보기는 도장을 남기지 않는다
  });
});
