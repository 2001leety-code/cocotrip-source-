// @vitest-environment jsdom
/** 하루 안내 화면(view.ts, PlanGuide.tsx) 검사: 글은 글자로만, 빨간 단추 하나, 도장 날짜, 뒤로 가기, 네 언어, 움직임 줄이기. 자료는 모두 지어낸 것이다. */
import React, { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlanGuide from '../../src/pages/PlanDetailPage/guide/PlanGuide';
import { GUIDE_COPY } from '../../src/pages/PlanDetailPage/guide/copy';
import { buildGuidePlan } from '../../src/pages/PlanDetailPage/guide/model';
import { createStamps, createTrail, guideWho, koreaToday, readOwnPhoto, writeOwnPhoto } from '../../src/pages/PlanDetailPage/guide/store';
import { mountGuide, type GuideSpot } from '../../src/pages/PlanDetailPage/guide/view';
import type { GuideLang, GuideLeg, GuidePlace, GuidePlan } from '../../src/pages/PlanDetailPage/guide/types';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

const LANGS: GuideLang[] = ['en', 'ko', 'ja', 'zh'];
const EVIL = '<img src=x onerror="window.__pwned=1"><b>마커</b>';
const leg = (more: Partial<GuideLeg> = {}): GuideLeg => ({ mode: 'walk', minutes: 7, estimated: true, steps: [], naverUrl: 'https://map.naver.com/p/search/a', googleUrl: 'https://www.google.com/maps/search/?api=1&query=a', fromHere: { naverUrl: 'https://map.naver.com/p/search/here', googleUrl: 'https://www.google.com/maps/search/?api=1&query=here' }, train: null, ...more });
const place = (key: string, more: Partial<GuidePlace> = {}): GuidePlace => ({
  key, kind: 'place', act: 'see', name: `Place ${key}`, short: `Place ${key}`, nameKo: `장소 ${key}`, time: '9:30 am', until: null, lat: null, lng: null,
  addressKo: '서울특별시 지어낸로 1', photo: null, rows: [{ label: 'See', value: 'A thing' }], more: [{ label: 'Entry', value: 'Free' }], alert: null, say: null, ...more,
});
const photo = { src: '/plan-guide/none.webp', small: '/plan-guide/none-s.webp', width: 1080, height: 2340, focus: [0.5, 0.5] as [number, number], credit: 'Credit', fit: 'full' as const };
const say = { ko: '못 먹는 게 있어요', sound: 'mon', meaning: 'Something I cannot eat' };

/** 길 여섯 가지와 곳 다섯 가지가 한 번씩 나오는 여행. */
function trip(lang: GuideLang = 'en', date: string | null = null): GuidePlan {
  const steps = [{ kind: 'subway' as const, line: '3', color: '#ef7c1c', from: 'A', to: 'B', exit: '2', minutes: 9 }, { kind: 'walk' as const, line: null, color: null, from: null, to: null, exit: null, minutes: 3 }];
  return {
    planId: 'invented', lang,
    days: [
      {
        index: 0, date, title: 'Day one', label: 'Day 1',
        places: [place('a', { photo }), place('b', { kind: 'eat', act: 'eat', say }), place('c', { kind: 'cafe', act: 'eat', say, photo: { ...photo, fit: 'print' } }), place('d', { photo: { ...photo, fit: 'print' } }), place('e', { nameKo: '', addressKo: null, rows: [], more: [], time: null })],
        legs: [leg(), leg({ mode: 'transit', steps }), leg({ mode: 'ride' }), leg({ mode: 'none', minutes: null }), leg({ mode: 'driver', naverUrl: null, googleUrl: null })],
        home: { place: place('home', { kind: 'stay', act: 'rest' }), leg: leg({ mode: 'ride' }) },
      },
      {
        index: 1, date: null, title: 'Day two', label: 'Day 2',
        places: [place('f', { kind: 'airport', act: 'rest' }), place('g')],
        legs: [leg({ mode: 'train', minutes: 160, train: { from: 'Seoul Station', to: 'Busan Station', depart: '9:00 am', arrive: null } }), leg({ mode: 'none', move: { by: 'plane', from: 'Gimpo', to: 'Jeju', depart: null, arrive: null } })],
        home: null,
      },
      { index: 2, date: null, title: 'Day three', label: 'Day 3', places: [], legs: [], home: null },
    ],
  };
}

const tick = (ms = 0) => new Promise((done) => { setTimeout(done, ms); });
let root: HTMLElement;
let frames: ReturnType<typeof vi.spyOn>;
const open: { destroy: () => void }[] = [];
const $ = (sel: string) => root.querySelector<HTMLElement>(sel);
const reds = () => [...root.querySelectorAll<HTMLElement>('.pg-ui .pg-go')];
const heading = () => $('h1')!.textContent || '';
async function mount(guide: GuidePlan, at: GuideSpot = { screen: 'board', day: 0, stop: 0 }, onFullPlan = vi.fn(), who = 'u-me') {
  const moves: GuideSpot[] = [];
  const view = mountGuide(root, { guide, who, at, onMove: (s) => { moves.push(s); }, onFullPlan });
  open.push(view);
  await tick();
  return { view, moves, onFullPlan };
}
async function go() { reds()[0].click(); await tick(); }
// 정한 시간이 아니라 뒤로 간 일이 실제로 온 때까지 기다린다(시험이 몰리면 늦게 온다).
const arrived = () => new Promise<void>((done, fail) => {
  const came = () => { clearTimeout(stop); setTimeout(done, 0); };
  const stop = setTimeout(() => { window.removeEventListener('popstate', came); fail(new Error('뒤로 가지 않았다')); }, 4000);
  window.addEventListener('popstate', came, { once: true });
});
const tap = async (i: number) => { root.querySelectorAll<HTMLElement>('.pg-slot')[i].click(); await tick(); };
async function back() { window.history.back(); await arrived(); await tick(5); }

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/my-plans/invented');
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  frames = vi.spyOn(window, 'requestAnimationFrame');
  root = document.body.appendChild(document.createElement('section'));
});
afterEach(async () => {
  open.splice(0).forEach((v) => v.destroy());
  cleanup();
  root.remove();
  if ((window.history.state as { planGuide?: number } | null)?.planGuide) await back();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 빨간 단추만 눌러 여행 끝까지. 화면마다 살펴본다. */
async function walkThrough(look: () => void, onFullPlan: ReturnType<typeof vi.fn>) {
  for (let i = 0; i < 40; i += 1) {
    look();
    await go();
    if (onFullPlan.mock.calls.length) return i + 1;
  }
  throw new Error('the trip never ends');
}

describe('모든 화면', () => {
  it.each(LANGS)('%s: 끝까지 던지지 않고, 화면마다 빨간 단추는 하나다', async (lang) => {
    const broken = vi.fn();
    process.on('unhandledRejection', broken);
    const { onFullPlan, moves } = await mount(trip(lang));
    const seen = new Set<string>();
    await walkThrough(() => {
      expect(reds(), heading()).toHaveLength(1);
      expect(heading().trim()).not.toBe('');
      expect($('.pg-stage')!.textContent).not.toMatch(/undefined|null|NaN|\[object/);
      for (const kind of ['pg-hanji', 'pg-road', 'pg-gold', 'pg-ink', 'pg-sage']) if ($(`.${kind}`)) seen.add(kind);
    }, onFullPlan);
    process.off('unhandledRejection', broken);
    expect(broken).not.toHaveBeenCalled();
    expect([...seen].sort()).toEqual(['pg-gold', 'pg-hanji', 'pg-ink', 'pg-road', 'pg-sage']);
    expect(new Set(moves.map((m) => m.screen))).toEqual(new Set(['board', 'way', 'here']));
    expect(moves.some((m) => m.day === 2)).toBe(true); // 갈 곳이 없는 날도 지나왔다
  });

  it('단추, 링크, 입력칸에는 모두 이름이 있고 새 창 링크는 안전하다', async () => {
    const { onFullPlan } = await mount(trip());
    await walkThrough(() => {
      for (const n of root.querySelectorAll('button, a, input')) expect((n.getAttribute('aria-label') || n.textContent || '').trim(), n.className).not.toBe('');
      for (const a of root.querySelectorAll('a')) { expect(a.getAttribute('rel')).toContain('noopener'); expect(a.getAttribute('href')).toMatch(/^https:/); }
    }, onFullPlan);
  });

  it('수첩에서 누르면 도장 없이 미리 보고, 길로 갈 수 있다', async () => {
    const { moves } = await mount(trip());
    root.querySelectorAll<HTMLElement>('.pg-slot')[3].click();
    await tick();
    expect(moves.at(-1)).toEqual({ screen: 'here', day: 0, stop: 3, peek: true, key: 'd' });
    expect(reds()).toHaveLength(1);
    await go();
    expect(moves.at(-1)).toEqual({ screen: 'way', day: 0, stop: 3, key: 'd' });
  });
});

describe('플랜의 글은 글자로만', () => {
  it('모든 칸에 태그가 들어 있어도 태그가 되지 않고, innerHTML 에는 고정된 그림만 들어간다', async () => {
    const written: string[] = [];
    const real = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
    vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(function set(this: Element, html: string) { written.push(html); real.set!.call(this, html); });
    const guide = trip();
    guide.days.forEach((d) => {
      d.title = EVIL; d.label = EVIL;
      [...d.places, ...(d.home ? [d.home.place] : [])].forEach((p) => {
        Object.assign(p, { name: EVIL, short: EVIL, time: EVIL, rows: [{ label: EVIL, value: EVIL }], more: [{ label: EVIL, value: EVIL }] });
        if (p.nameKo) { p.nameKo = EVIL; p.addressKo = EVIL; }
        p.alert = EVIL;
        if (p.say) p.say = { ko: EVIL, sound: EVIL, meaning: EVIL };
        if (p.photo) p.photo = { ...p.photo, credit: EVIL };
      });
      d.legs.forEach((l) => {
        l.steps = l.steps.map((s) => ({ ...s, line: s.line && EVIL, from: s.from && EVIL, to: s.to && EVIL, exit: s.exit && EVIL }));
        if (l.train) l.train = { from: EVIL, to: EVIL, depart: EVIL, arrive: EVIL };
        if (l.move) l.move = { ...l.move, from: EVIL, to: EVIL };
      });
    });
    const { onFullPlan } = await mount(guide);
    const clean = () => {
      expect(root.querySelectorAll('b:not(.pg-line-badge), [onerror], script, img[src="x"]')).toHaveLength(0);
    };
    let sheets = 0;
    await walkThrough(() => {
      clean();
      for (const sel of ['.pg-more', 'button.pg-slip']) {
        const b = $(sel);
        if (!b) continue;
        b.click(); sheets += 1; clean();
        expect($('[role="dialog"]')!.textContent).toContain('onerror');
        $('[role="dialog"] button[aria-label="' + GUIDE_COPY.en.aria.closePanel + '"]')!.click();
      }
    }, onFullPlan);
    expect(sheets).toBeGreaterThan(3);
    expect(written.length).toBeGreaterThan(10);
    expect(written.every((html) => html.startsWith('<svg ') && !html.includes('마커') && !html.includes('onerror'))).toBe(true);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
});

describe('도장', () => {
  const stampFirst = async () => { await go(); await go(); await go(); };
  const saved = () => JSON.parse(localStorage.getItem('plan-guide:u-me:invented') || 'null');

  it('여행 날에 찍은 도장만 이 휴대폰에 남는다', async () => {
    const { moves } = await mount(trip('en', koreaToday()));
    await stampFirst();
    expect(moves.at(-1)).toEqual({ screen: 'way', day: 0, stop: 1, key: 'b' });
    expect(saved()).toEqual(['a']);
  });

  it.each([['지난 날', -2], ['앞으로 올 날', 5]])('%s 의 도장은 화면에만 있고 다음에 열면 없다', async (_name, days) => {
    const date = koreaToday(new Date(Date.now() + days * 86_400_000));
    const { view } = await mount(trip('en', date));
    await stampFirst();
    await back();
    expect(root.querySelectorAll('.pg-stamp')).toHaveLength(1);
    expect(saved()).toBeNull();
    view.destroy();
    await mount(trip('en', date));
    expect(root.querySelectorAll('.pg-stamp')).toHaveLength(0);
  });

  it('저장된 것이 엉뚱한 모양이거나 저장이 막혀 있어도 그린다', async () => {
    localStorage.setItem('plan-guide:u-me:invented', '{"a":1}');
    localStorage.setItem('plan-guide-photo:u-me:invented:a', '{"src":"javascript:1","width":1,"height":1}');
    const { view } = await mount(trip('en', koreaToday()));
    expect(reds()).toHaveLength(1);
    expect(root.innerHTML).not.toContain('javascript:');
    view.destroy();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const blocked = { ...trip('en', koreaToday()), planId: 'blocked' };
    const again = await mount(blocked);
    await stampFirst();
    expect(again.moves.at(-1)).toEqual({ screen: 'way', day: 0, stop: 1, key: 'b' });
    // 저장이 막혀도 전체 일정에 다녀오면 도장과 서 있는 곳이 남아 있다
    await back();
    await tap(2); await go(); await go(); // b 를 건너뛰고 c 에 도착
    await back();
    again.view.destroy();
    await mount(blocked);
    expect(root.querySelectorAll('.pg-stamp')).toHaveLength(1);
    await tap(1); await go();
    expect($('.pg-minutes')).toBeNull();
    expect(root.querySelector('.pg-map')!.getAttribute('href')).toContain('query=here');
  });
});

describe('한 휴대폰을 여럿이 쓸 때', () => {
  const mine = { src: 'data:image/jpeg;base64,AAAA', width: 10, height: 10 };
  it('초대 링크로 온 사람의 도장과 서 있는 곳은 창을 닫으면 지워지고, 날짜 없는 플랜의 하차도 그렇다', async () => {
    const link = guideWho(null, 'secret-token');
    const day = { ...trip().days[0], date: koreaToday() };
    const use = (who: string, d = day) => { const own = { planId: 'invented', who }; createStamps(own).add('a', d); createTrail(own).stand(d, 'b'); createTrail(own).land(d); };
    use(link);
    expect(Object.keys(localStorage)).toEqual([]);
    expect(createTrail({ planId: 'invented', who: link }).landed(day)).toBe(true); // 같은 창에서는 이어진다
    sessionStorage.clear(); // 창을 닫았다
    expect(createStamps({ planId: 'invented', who: link }).order()).toEqual([]);
    expect(createTrail({ planId: 'invented', who: link }).landed(day)).toBe(false);
    const undated = { ...day, date: null };
    use('u-me'); use('u-me', undated);
    sessionStorage.clear();
    expect(createTrail({ planId: 'invented', who: 'u-me' }).landed(day)).toBe(true);
    expect(createTrail({ planId: 'invented', who: 'u-me' }).landed(undated)).toBe(false);
  });

  it('사진과 도장은 계정마다, 초대 링크마다 따로이고, 계정 번호와 링크 열쇠는 저장 이름에 없다', async () => {
    const [a, b] = [guideWho('uid-of-A', null), guideWho('uid-of-B', null)];
    const link = guideWho(null, 'secret-token');
    expect(new Set([a, b, link, guideWho(null, 'other-token')]).size).toBe(4);
    for (const who of [a, link]) {
      expect(writeOwnPhoto({ planId: 'invented', who }, 'a', mine)).toBe(who === a); // 초대 링크로 온 사람의 사진은 이 창에만
      createStamps({ planId: 'invented', who }).add('a', { ...trip().days[0], date: null });
    }
    expect(Object.keys(localStorage).join(' ')).not.toMatch(/uid-of|secret|token/);
    expect(Object.keys(localStorage).filter((k) => k.includes(link))).toEqual([]);
    expect(readOwnPhoto({ planId: 'invented', who: a }, 'a')).toEqual(mine);
    expect(readOwnPhoto({ planId: 'invented', who: b }, 'a')).toBeNull();
    await mount(trip(), undefined, vi.fn(), b);
    expect(root.querySelectorAll('.pg-stamp')).toHaveLength(0);
    expect(root.innerHTML).not.toContain(mine.src);
  });

  it('누구인지 모르면 이 창에만 남고, 오래 남지 않는다고 알린다', () => {
    const visitor = { planId: 'invented', who: guideWho(null, null) };
    expect(visitor.who).toBe('');
    expect(writeOwnPhoto(visitor, 'z', mine)).toBe(false);
    createStamps(visitor).add('z', { ...trip().days[0], date: null });
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage.length).toBe(2);
  });
});

describe('순서를 건너뛴 길', () => {
  const href = (n: number) => root.querySelectorAll<HTMLAnchorElement>('.pg-map')[n]?.getAttribute('href') || '';
  const pick = async (i: number) => { root.querySelectorAll<HTMLElement>('.pg-slot')[i].click(); await tick(); await go(); };

  it('앞 장소에서 온 것이 아니면 시간, 환승, 출발지를 비우고 지금 있는 곳에서 찾는다', async () => {
    await mount(trip());
    await pick(1); // a 에 가지 않고 b 로
    expect($('.pg-minutes')).toBeNull();
    expect($('.pg-line-badge')).toBeNull();
    expect($('.pg-plates')!.textContent).toMatch(/^Open the map\s+to find the way$/);
    expect(href(0)).toContain('query=here');
  });

  it('바로 앞 장소에서 오면 플랜의 길을 그대로 쓴다', async () => {
    await mount(trip());
    await go(); await go(); await go(); // a 로, 도착, 도장 찍고 b 로
    expect($('.pg-minutes')!.textContent).toContain('7');
    expect($('.pg-line-badge')!.textContent).toBe('3');
    expect(href(0)).toContain('query=a');
  });

  it('앞 장소에 다녀온 뒤 하나를 건너뛰어도, 되돌아가도 옛 길을 쓰지 않는다', async () => {
    await mount(trip());
    await go(); await go(); // a 도착
    await back();
    await pick(2); // b 를 건너뛰고 c
    expect($('.pg-gold .pg-slip-soon, .pg-slip-foot')).toBeNull(); // 택시 주소는 맞지만 시간은 모른다
    expect($('button.pg-slip')).not.toBeNull();
    expect(href(0)).toContain('query=here');
    await go(); await go(); // c 도착, 도장 → 남은 b 로 되돌아간다
    expect($('.pg-line-badge')).toBeNull();
    expect(href(0)).toContain('query=here');
  });

  it('도착만 누르고 전체 일정에 다녀와도 서 있는 곳을 잊지 않는다', async () => {
    const first = await mount(trip());
    await go(); await go(); await go(); // a 도장
    await back();
    await pick(2); await go(); // b 를 건너뛰고 c 에 도착, 도장은 아직
    await back();
    first.view.destroy();
    await mount(trip());
    await pick(1);
    expect($('.pg-minutes')).toBeNull();
    expect($('.pg-line-badge')).toBeNull();
    expect(href(0)).toContain('query=here');
  });

  it('여행 전에 미리 넘겨 본 도착은 여행 날까지 남지 않는다', async () => {
    const first = await mount(trip('en', '2031-05-05'));
    await go(); await go();
    await back();
    first.view.destroy();
    expect(Object.keys(localStorage)).toEqual([]);
  });
});

describe('기차표 화면', () => {
  const train = (boarding: GuideLeg['boarding']) => { const g = trip(); g.days[1].legs[0] = { ...g.days[1].legs[0], boarding }; return g; };
  const links = () => [...root.querySelectorAll<HTMLAnchorElement>('.pg-map')].map((a) => a.getAttribute('href') || '');

  it('타기 전에는 타는 역으로만 안내하고, 역을 모르면 지도 단추가 없다', async () => {
    const { view } = await mount(train({ name: 'Seoul Station', naverUrl: 'https://map.naver.com/p/search/station', googleUrl: 'https://www.google.com/maps/search/?api=1&query=station' }), { screen: 'way', day: 1, stop: 0 });
    expect(links()).toHaveLength(2);
    expect(links().every((url) => url.includes('station'))).toBe(true);
    expect($('.pg-map')!.textContent).toContain('Go to Seoul Station');
    view.destroy();
    await mount(train(null), { screen: 'way', day: 1, stop: 0 });
    expect(links()).toHaveLength(0);
  });

  it('첫 곳을 건너뛰어도 기차표가 먼저 나온다', async () => {
    const g = train(null);
    g.days[1].legs[1] = leg();
    await mount(g, { screen: 'here', day: 1, stop: 1, peek: true });
    await go();
    expect($('.pg-ticket')!.textContent).toContain('Busan Station');
    await go();
    expect($('.pg-ticket')).toBeNull();
    expect(heading()).toContain('Place g');
  });

  it('저장이 막힌 휴대폰에서도 내린 뒤 전체 일정에 다녀오면 기차표로 돌아가지 않는다', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    for (const date of [null, koreaToday()]) {
      const g = { ...train(null), planId: `blocked-train-${date}` };
      g.days[1].date = date;
      const first = await mount(g, { screen: 'way', day: 1, stop: 0 });
      await go();
      expect($('.pg-ticket')).toBeNull();
      first.view.destroy();
      const second = await mount(g, { screen: 'way', day: 1, stop: 0 });
      expect($('.pg-ticket')).toBeNull();
      second.view.destroy();
    }
  });

  it('내린 뒤에 수첩이나 전체 일정에 다녀와 첫 곳을 건너뛰어도 기차표로 돌아가지 않는다', async () => {
    const g = train(null);
    g.days[1].legs[1] = leg();
    const first = await mount(g, { screen: 'way', day: 1, stop: 0 });
    await go(); // 부산역에서 내렸다
    await back();
    root.querySelectorAll<HTMLElement>('.pg-slot')[1].click(); await tick(); await go();
    expect($('.pg-ticket')).toBeNull();
    expect(links()[0]).toContain('query=here');
    first.view.destroy();
    await mount(g, { screen: 'board', day: 1, stop: 0 });
    await go();
    expect($('.pg-ticket')).toBeNull();
    expect(links()[0]).toContain('query=here');
  });

  it('내린 뒤에는 첫 장소로 안내하고, 폰을 돌려도 기차표로 되돌아가지 않는다', async () => {
    const { moves } = await mount(train(null), { screen: 'way', day: 1, stop: 0 });
    await go();
    expect(links()[0]).toContain('query=here');
    expect(moves.at(-1)).toMatchObject({ screen: 'way', stop: 0, landed: true });
    Object.defineProperty(root, 'clientWidth', { configurable: true, value: 500 });
    window.dispatchEvent(new Event('resize'));
    await tick();
    expect($('.pg-ticket')).toBeNull();
    expect(links()[0]).toContain('query=here');
  });
});

it('갈아타는 곳은 화면이 낮아도 하나도 빠지지 않는다', async () => {
  const g = trip();
  const ride = (line: string) => ({ kind: 'subway' as const, line, color: null, from: `from${line}`, to: `to${line}`, exit: null, minutes: 5 });
  const walk = { kind: 'walk' as const, line: null, color: null, from: null, to: null, exit: null, minutes: 3 };
  g.days[0].legs[0] = leg({ mode: 'transit', steps: [walk, ride('1'), ride('2'), ride('3'), ride('4'), ride('5')] });
  Object.defineProperty(root, 'clientWidth', { configurable: true, value: 390 });
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: 600 });
  await mount(g, { screen: 'way', day: 0, stop: 0 });
  expect([...root.querySelectorAll('.pg-line-badge')].map((n) => n.textContent)).toEqual(['1', '2', '3', '4', '5']);
  expect($('.pg-plates')!.getAttribute('tabindex')).toBe('0');
});

it('주문 전에 볼 주의는 더 보기를 누르지 않아도 보인다', async () => {
  const g = trip();
  g.days[0].places[1] = { ...g.days[0].places[1], alert: 'We hid the restaurant.', say: null };
  await mount(g, { screen: 'here', day: 0, stop: 1 });
  expect($('.pg-alert')!.textContent).toContain('We hid the restaurant.');
  expect($('.pg-say')).toBeNull();
  g.days[0].legs[1] = leg({ mode: 'none', minutes: null, naverUrl: null, googleUrl: null, fromHere: { naverUrl: null, googleUrl: null } });
  await mount(g, { screen: 'way', day: 0, stop: 1 });
  expect(root.querySelectorAll('.pg-map')).toHaveLength(0);
  expect(root.textContent).toContain(GUIDE_COPY.en.pickMeal);
});

it('플랜이 바뀌어 번호가 밀리면 보던 장소를 찾아가고, 없어졌으면 수첩을 편다', async () => {
  const g = trip();
  g.days[0].places.unshift(place('new')); g.days[0].legs.unshift(leg());
  const first = await mount(g, { screen: 'here', day: 0, stop: 0, key: 'a' });
  expect(first.moves.at(-1)).toMatchObject({ screen: 'here', stop: 1, key: 'a' });
  first.view.destroy();
  const second = await mount(trip(), { screen: 'here', day: 0, stop: 0, key: 'gone' });
  expect(second.moves.at(-1)!.screen).toBe('board');
});

describe('뒤로 가기와 종이', () => {
  it('길에서 뒤로 = 수첩, 종이에서 뒤로 = 종이만 닫힘, 남는 방문 기록이 없다', async () => {
    const { moves } = await mount(trip(), { screen: 'way', day: 0, stop: 2 });
    expect((window.history.state as { planGuide?: number }).planGuide).toBe(1);
    $('button.pg-slip')!.focus();
    $('button.pg-slip')!.click();
    expect($('[role="dialog"]')!.getAttribute('aria-modal')).toBe('true');
    expect($('.pg-ui')!.hasAttribute('inert')).toBe(true);
    expect($('[role="dialog"]')!.contains(document.activeElement)).toBe(true);
    await back();
    expect($('[role="dialog"]')).toBeNull();
    expect($('.pg-ui')!.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe($('button.pg-slip'));
    expect(moves.at(-1)!.screen).toBe('way');
    await back();
    expect(moves.at(-1)!.screen).toBe('board');
    expect((window.history.state as { planGuide?: number } | null)?.planGuide).toBeUndefined();
  });

  it('화면의 수첩 단추로 돌아가도 방문 기록을 치운다', async () => {
    await mount(trip());
    await go();
    expect((window.history.state as { planGuide?: number }).planGuide).toBe(1);
    $('.pg-corner')!.click();
    await tick(30);
    expect((window.history.state as { planGuide?: number } | null)?.planGuide).toBeUndefined();
    expect(root.querySelectorAll('.pg-slot')).toHaveLength(5);
  });

  it('Esc 로 종이를 닫는다', async () => {
    await mount(trip(), { screen: 'here', day: 0, stop: 0 });
    $('.pg-more')!.focus();
    $('.pg-more')!.click();
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe($('.pg-more'));
  });
});

describe('움직임과 치우기', () => {
  it('움직임을 줄인 기기에서는 시계를 한 번도 돌리지 않는다', async () => {
    const { onFullPlan } = await mount(trip());
    await walkThrough(() => {}, onFullPlan);
    expect(frames).not.toHaveBeenCalled();
  });

  it('움직이는 중에 치우면 아무것도 남지 않고 시계도 멈춘다', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const { view, moves } = await mount(trip());
    reds()[0].click();
    await tick(250);
    view.destroy();
    const [calls, seen] = [frames.mock.calls.length, moves.length];
    await tick(200);
    expect(root.childElementCount).toBe(0);
    expect(frames.mock.calls.length).toBe(calls);
    expect(moves).toHaveLength(seen);
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(root.childElementCount).toBe(0);
  });
});

describe('PlanGuide 껍데기', () => {
  const doc = (tip: string) => ({
    planId: 'invented', input: { area: 'seoul', startDate: '2031-04-10' },
    itinerary: { days: [{ day: 1, date: '2031-04-10', city: 'seoul', stops: [{ name: '지어낸 곳', display_name: 'Invented Hall', start_time: '10:00', tip, lat: null, lng: null, address: null, category: null }, { _no_place: true, category: 'restaurant', name: null }, {}] }] },
  }) as unknown as PlanDocument;
  const settleFonts = () => act(async () => { await tick(20); });
  beforeEach(() => {
    root.remove();
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
    vi.useRealTimers();
    // 글꼴 링크는 jsdom 이 받지 않으므로 받은 셈 친다.
    const append = document.head.appendChild.bind(document.head);
    vi.spyOn(document.head, 'appendChild').mockImplementation(((node: Node) => { const out = append(node); setTimeout(() => { Object.defineProperty(node, 'sheet', { configurable: true, value: {} }); node.dispatchEvent(new Event('load')); }); return out; }) as typeof document.head.appendChild);
    document.querySelector('link[data-plan-guide-fonts]')?.remove();
  });
  const phones = () => document.querySelectorAll('.pg-phone');

  it('StrictMode 에서도 화면은 하나이고, 같은 내용이 다시 오면 새로 그리지 않고, 바뀌면 있던 자리에서 다시 그린다', async () => {
    const show = (plan: PlanDocument, language = 'en') => <StrictMode><PlanGuide plan={plan} planId="invented" language={language} who="me" onFullPlan={() => {}} /></StrictMode>;
    const ui = render(show(doc('One')));
    await settleFonts();
    expect(phones()).toHaveLength(1);
    root = document.querySelector<HTMLElement>('.pg-root')!;
    await act(async () => { await go(); });
    expect(root.querySelector('.pg-hanji')).toBeNull();
    const before = phones()[0];
    ui.rerender(show(doc('One')));
    await settleFonts();
    expect(phones()[0]).toBe(before);
    ui.rerender(show(doc('Two'), 'ja'));
    await settleFonts();
    expect(phones()).toHaveLength(1);
    expect(phones()[0]).not.toBe(before);
    expect(root.querySelector('.pg-stage')!.getAttribute('lang')).toBe('ja');
    expect(root.querySelector('.pg-hanji')).toBeNull(); // 아직 길 화면
    expect(document.body.style.overflow).toBe('hidden');
    ui.unmount();
    expect(phones()).toHaveLength(0);
    expect(document.body.style.overflow).toBe('');
    expect(document.body.classList.contains('pg-open')).toBe(false);
  });

  it('빈 칸투성이 플랜도 네 언어로 그린다', async () => {
    for (const lang of LANGS) {
      const guide = buildGuidePlan(doc(''), { planId: 'invented', lang });
      document.body.appendChild(root = document.createElement('section'));
      const { onFullPlan } = await mount(guide);
      await walkThrough(() => { expect(reds()).toHaveLength(1); expect(root.textContent).not.toMatch(/undefined|null|NaN/); }, onFullPlan);
      open.splice(0).forEach((v) => v.destroy());
      root.remove();
    }
  });
});
