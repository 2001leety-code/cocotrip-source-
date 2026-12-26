// @vitest-environment jsdom
/** 하루 안내 화면(view.ts, PlanGuide.tsx) 검사: 글은 글자로만, 빨간 단추 하나, 도장 날짜, 뒤로 가기, 네 언어, 움직임 줄이기. 자료는 모두 지어낸 것이다. */
import React, { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlanGuide from '../../src/pages/PlanDetailPage/guide/PlanGuide';
import { GUIDE_COPY } from '../../src/pages/PlanDetailPage/guide/copy';
import { buildGuidePlan } from '../../src/pages/PlanDetailPage/guide/model';
import { koreaToday } from '../../src/pages/PlanDetailPage/guide/store';
import { mountGuide, type GuideSpot } from '../../src/pages/PlanDetailPage/guide/view';
import type { GuideLang, GuideLeg, GuidePlace, GuidePlan } from '../../src/pages/PlanDetailPage/guide/types';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

const LANGS: GuideLang[] = ['en', 'ko', 'ja', 'zh'];
const EVIL = '<img src=x onerror="window.__pwned=1"><b>마커</b>';
const leg = (more: Partial<GuideLeg> = {}): GuideLeg => ({ mode: 'walk', minutes: 7, estimated: true, steps: [], naverUrl: 'https://map.naver.com/p/search/a', googleUrl: 'https://www.google.com/maps/search/?api=1&query=a', train: null, ...more });
const place = (key: string, more: Partial<GuidePlace> = {}): GuidePlace => ({
  key, kind: 'place', act: 'see', name: `Place ${key}`, short: `Place ${key}`, nameKo: `장소 ${key}`, time: '9:30 am', until: null, lat: null, lng: null,
  addressKo: '서울특별시 지어낸로 1', photo: null, rows: [{ label: 'See', value: 'A thing' }], more: [{ label: 'Entry', value: 'Free' }], say: null, ...more,
});
const photo = { src: '/plan-guide/none.webp', small: '/plan-guide/none-s.webp', width: 1080, height: 2340, focus: [0.5, 0.5] as [number, number], credit: 'Credit', fit: 'full' as const };
const say = { ko: '이거 주세요', sound: 'ee-guh', meaning: 'This one' };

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
async function mount(guide: GuidePlan, at: GuideSpot = { screen: 'board', day: 0, stop: 0 }, onFullPlan = vi.fn()) {
  const moves: GuideSpot[] = [];
  const view = mountGuide(root, { guide, at, onMove: (s) => { moves.push(s); }, onFullPlan });
  open.push(view);
  await tick();
  return { view, moves, onFullPlan };
}
async function go() { reds()[0].click(); await tick(); }
async function back() { window.history.back(); await tick(30); }

beforeEach(() => {
  localStorage.clear();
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
    expect(moves.at(-1)).toEqual({ screen: 'here', day: 0, stop: 3, peek: true });
    expect(reds()).toHaveLength(1);
    await go();
    expect(moves.at(-1)).toEqual({ screen: 'way', day: 0, stop: 3 });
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
  const saved = () => JSON.parse(localStorage.getItem('plan-guide:invented') || 'null');

  it('여행 날에 찍은 도장만 이 휴대폰에 남는다', async () => {
    const { moves } = await mount(trip('en', koreaToday()));
    await stampFirst();
    expect(moves.at(-1)).toEqual({ screen: 'way', day: 0, stop: 1 });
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
    localStorage.setItem('plan-guide:invented', '{"a":1}');
    localStorage.setItem('plan-guide-photo:invented:a', '{"src":"javascript:1","width":1,"height":1}');
    const { view } = await mount(trip('en', koreaToday()));
    expect(reds()).toHaveLength(1);
    expect(root.innerHTML).not.toContain('javascript:');
    view.destroy();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const { moves } = await mount(trip('en', koreaToday()));
    await stampFirst();
    expect(moves.at(-1)).toEqual({ screen: 'way', day: 0, stop: 1 });
  });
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
    const show = (plan: PlanDocument, language = 'en') => <StrictMode><PlanGuide plan={plan} planId="invented" language={language} onFullPlan={() => {}} /></StrictMode>;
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
