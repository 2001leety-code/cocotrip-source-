// @vitest-environment jsdom
/**
 * 설치한 앱의 모습 (운영자 2026-12-28: 아래 보라색, 많은 아래 메뉴, 옛 아이콘, 두 번 번역된 한국어).
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const lang = vi.hoisted(() => ({ now: 'ko' as 'ko' | 'en' | 'ja' | 'zh' }));
vi.mock('@/hooks/useLanguage', async () => {
  const { readFileSync: read } = await import('node:fs');
  return { useLanguage: () => ({ language: lang.now, t: JSON.parse(read(`src/i18n/locales/${lang.now}.json`, 'utf8')) }) };
});

import { MobileBottomNav } from '../../src/components/MobileBottomNav';
import { speaksPhoneLanguage } from '../../src/lib/languageAccess';

const read = (file: string) => readFileSync(file, 'utf8');
const show = (path: string) => render(<MemoryRouter initialEntries={[path]}><MobileBottomNav /></MemoryRouter>);

afterEach(cleanup);

describe('아래 메뉴', () => {
  it.each([
    ['ko', ['홈', '투어', '일정 짜기', '내 여행']],
    ['en', ['Home', 'Tours', 'Plan a trip', 'My trips']],
    ['ja', ['ホーム', 'ツアー', 'プラン作り', 'マイ旅行']],
    ['zh', ['首页', '旅游', '定制行程', '我的行程']],
  ] as const)('%s: 네 개뿐이다', (language, labels) => {
    lang.now = language;
    show('/');
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/tours', '/planner', '/my-plans']);
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(labels);
  });

  it.each([
    ['/', '/'], ['/tours/seoul', '/tours'], ['/planner', '/planner'],
    ['/my-plans', '/my-plans'], ['/map', '/my-plans'], ['/mypage', '/my-plans'], ['/booking/manage', '/my-plans'],
  ])('%s 에서는 %s 칸이 켜진다', (path, active) => {
    lang.now = 'ko';
    show(path);
    expect(screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current')).map((a) => a.getAttribute('href'))).toEqual([active]);
  });

  it('메뉴에서 뺀 지도와 마이는 위쪽 메뉴에 있다', () => {
    const header = read('src/sections/Header.tsx');
    expect(header).toContain("{ to: '/map', icon: Map, label: t.nav.routeMap || 'Route map' }");
    expect(header).toContain("{ to: '/mypage', icon: User,");
  });
});

describe('브라우저 자동 번역이 우리 글을 두 번 바꾸지 않는다', () => {
  it.each([
    ['ko', 'ko-KR', true], ['ja', 'ja-JP', true], ['zh', 'zh-CN', true], ['zh', 'zh', true],
    ['zh', 'zh-TW', false], ['zh', 'zh-Hant-HK', false], ['en', 'ko-KR', false], ['en', 'en-US', false], ['ko', 'ja-JP', false],
  ] as const)('화면 %s, 폰 %s → %s', (language, phone, expected) => {
    expect(speaksPhoneLanguage(language, phone)).toBe(expected);
  });

  const boot = (phone: string, path = '/', saved: Record<string, string> = {}) => new JSDOM(
    read('index.html').replace(/<script type="module"[\s\S]*?<\/script>/g, ''),
    {
      url: `https://example.test${path}`,
      runScripts: 'dangerously',
      beforeParse(window) {
        Object.defineProperty(window.navigator, 'language', { value: phone });
        window.matchMedia = (() => ({ matches: false })) as never;
        for (const [key, value] of Object.entries(saved)) window.localStorage.setItem(key, value);
      },
    },
  ).window.document;
  const marks = (page: Document) => [
    page.documentElement.getAttribute('translate'), page.querySelectorAll('meta[name="google"][content="notranslate"]').length,
  ];

  it('첫 HTML 에서 이미 같은 판단을 한다', () => {
    const admin = { cocotrip_lang: 'ko', cocotrip_admin_confirmed: '1' };
    expect(marks(boot('ko-KR', '/', admin))).toEqual(['no', 1]);
    expect(marks(boot('ko-KR', '/admin/ai-center'))).toEqual(['no', 1]);
    expect(marks(boot('ja-JP'))).toEqual(['no', 1]);
    // 우리가 그 말로 보여 주지 않는 손님에게는 번역을 막지 않는다.
    expect(marks(boot('ko-KR'))).toEqual([null, 0]);
    expect(marks(boot('fr-FR'))).toEqual([null, 0]);
    expect(marks(boot('zh-TW'))).toEqual([null, 0]);
    expect(marks(boot('ja-JP', '/', { cocotrip_lang: 'en' }))).toEqual([null, 0]);
  });
});

describe('설치한 앱의 색과 아이콘', () => {
  it('위아래 줄은 같은 차콜이고 보라가 없다', () => {
    expect(read('index.html')).toContain('<meta name="theme-color" content="#2b2a28" />');
    expect(read('index.html').match(/name="theme-color"/g)).toHaveLength(1);
    expect(read('vite.config.ts')).toContain("theme_color: '#2b2a28'");
    for (const file of ['index.html', 'vite.config.ts', 'public/manifest-owner-controller.webmanifest', 'public/manifest-driver.webmanifest']) {
      expect(read(file), file).not.toMatch(/#(B668FC|6D5DFB|7C5CFC)/i);
    }
  });

  it('Control 은 손님 앱과 다른 자기 아이콘을 쓴다', () => {
    const control = JSON.parse(read('public/manifest-owner-controller.webmanifest'));
    expect(control.icons.length).toBeGreaterThan(1);
    for (const icon of control.icons) {
      expect(icon.src).toMatch(/^\/icons\/control-/);
      expect(readFileSync(`public${icon.src}`).length).toBeGreaterThan(1000);
    }
  });
});
