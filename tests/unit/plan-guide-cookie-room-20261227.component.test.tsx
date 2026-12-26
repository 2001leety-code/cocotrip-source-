// @vitest-environment jsdom
// 가상 폰 확인(2026-12-27)에서 나온 것: 처음 온 손님의 쿠키 안내가 하루 안내의 날짜와 첫 장소를 가렸다. 화면이 안내 아래에서 시작한다.
import { readFileSync } from 'node:fs';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CookieBanner from '../../src/components/CookieBanner';
import { readConsent } from '../../src/lib/consent';
import { mountGuide } from '../../src/pages/PlanDetailPage/guide/view';
import type { GuidePlan } from '../../src/pages/PlanDetailPage/guide/types';

void React;
const room = () => document.documentElement.style.getPropertyValue('--cookie-notice-height');
const watchers: { run: () => void; node: Element | null }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  watchers.length = 0;
  vi.stubGlobal('ResizeObserver', class {
    mine: { run: () => void; node: Element | null };
    constructor(run: () => void) { this.mine = { run, node: null }; watchers.push(this.mine); }
    observe(node: Element) { this.mine.node = node; this.mine.run(); }
    disconnect() { this.mine.node = null; }
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('쿠키 안내와 하루 안내', () => {
  it('안내가 떠 있는 동안만 높이를 알려 준다. 닫기는 전처럼 거부로 남는다', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ height: 171.4 } as DOMRect);
    render(<CookieBanner />);
    expect(room()).toBe('');
    act(() => { vi.advanceTimersByTime(1600); });
    expect(room()).toBe('172px');
    expect(readConsent()).toBe('unset');
    fireEvent.click(screen.getAllByRole('button')[1]);
    expect(room()).toBe('');
    expect(readConsent()).toBe('dismissed');
  });

  it('하루 안내와 기사님께 보이는 종이는 그 높이만큼 아래에서 시작한다', () => {
    const css = readFileSync('src/pages/PlanDetailPage/guide/guide.css', 'utf8');
    // 화면을 새로 덮는 것은 모두 안내를 비켜야 한다. 종이만 맨 위에서 시작하면 주소와 닫기 단추가 가린다.
    const covers = css.match(/position: fixed; inset: [^;]+;/g)!;
    expect(covers).toHaveLength(2);
    for (const cover of covers) expect(cover).toContain('var(--cookie-notice-height, 0px) 0 0');
    expect(css).toMatch(/\.pg-root \{[^}]*position: fixed; inset: var\(--cookie-notice-height, 0px\) 0 0;/);
  });

  it('창 크기는 그대로인데 자리만 줄어도 화면을 다시 맞추고, 보던 곳에 머문다', async () => {
    vi.useRealTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const root = document.createElement('div');
    document.body.appendChild(root);
    let height = 780;
    Object.defineProperty(root, 'clientWidth', { get: () => 390 });
    Object.defineProperty(root, 'clientHeight', { get: () => height });
    const guide: GuidePlan = { planId: 'invented', lang: 'en', days: [{ index: 0, date: null, title: 'Day one', label: 'Day 1', places: [], legs: [], home: null }, { index: 1, date: null, title: 'Day two', label: 'Day 2', places: [], legs: [], home: null }] };
    const view = mountGuide(root, { guide, who: 'u-me', at: { screen: 'board', day: 1, stop: 0 }, onMove: () => undefined, onFullPlan: () => undefined });
    await new Promise((done) => { setTimeout(done, 20); });
    const tall = () => (root.querySelector('.pg-phone') as HTMLElement).style.height;
    expect(tall()).toBe('780px');
    // 넘어가는 중에 안내가 뜨면 넘어간 뒤에 맞춘다.
    (root.querySelector('.pg-corner') as HTMLElement).click();
    height = 610;
    watchers.find((w) => w.node === root)!.run();
    expect(tall()).toBe('780px');
    await new Promise((done) => { setTimeout(done, 20); });
    expect(tall()).toBe('610px');
    expect(root.querySelector('h1')!.textContent).toContain('Day one');
    view.destroy();
    expect(watchers.some((w) => w.node === root)).toBe(false);
    root.remove();
  });

  it('낮은 폰에서는 기사님께 보이는 종이를 보이는 자리에 맞춘다', async () => {
    vi.useRealTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(554);
    const root = document.createElement('div');
    document.body.appendChild(root);
    Object.defineProperty(root, 'clientWidth', { get: () => 360 });
    Object.defineProperty(root, 'clientHeight', { get: () => 450 });
    const place = { key: 'a', kind: 'place', act: 'see', name: 'A', short: 'A', nameKo: '지어낸 곳', time: '', until: null, lat: null, lng: null, addressKo: '지어낸로 1', photo: null, rows: [], more: [], alert: null, say: null } as unknown as GuidePlan['days'][0]['places'][0];
    const leg = { mode: 'ride', minutes: 7, estimated: true, steps: [], naverUrl: null, googleUrl: null, train: null, fromHere: { naverUrl: null, googleUrl: null } } as unknown as GuidePlan['days'][0]['legs'][0];
    const view = mountGuide(root, { guide: { planId: 'invented', lang: 'en', days: [{ index: 0, date: null, title: 'Day', label: 'Day 1', places: [place], legs: [leg], home: null }] }, who: 'u-me', at: { screen: 'way', day: 0, stop: 0 }, onMove: () => undefined, onFullPlan: () => undefined });
    await new Promise((done) => { setTimeout(done, 40); });
    (root.querySelector('.pg-slip') as HTMLElement).click();
    const paper = root.querySelector('.pg-driver-paper') as HTMLElement;
    expect(paper.closest('.pg-veil-root')).toBeTruthy();
    expect(Math.round(parseFloat(paper.style.width) * (360 / 390))).toBe(450);
    view.destroy();
    root.remove();
  });
});
