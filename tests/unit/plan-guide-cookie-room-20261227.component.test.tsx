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

  it('하루 안내는 그 높이만큼 아래에서 시작한다', () => {
    const css = readFileSync('src/pages/PlanDetailPage/guide/guide.css', 'utf8');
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
    height = 610;
    watchers.find((w) => w.node === root)!.run();
    await new Promise((done) => { setTimeout(done, 20); });
    expect(tall()).toBe('610px');
    expect(root.querySelector('h1')!.textContent).toContain('Day two');
    view.destroy();
    expect(watchers.some((w) => w.node === root)).toBe(false);
    root.remove();
  });
});
