// @vitest-environment jsdom
/**
 * 2026-12-19 web-10-03: 주소의 `?lang=` 을 손님이 고른 언어로 읽는다(예전에는 무시 → 일본어 링크가 영어로 열렸다).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/posthog', () => ({ track }));

import { LanguageProvider, useLanguage, type LanguageScope } from '@/hooks/useLanguage';

void React;

const CUSTOMER_KEY = 'cocotrip_lang';

function Probe() {
  const { language, changeLanguage } = useLanguage();
  return <button type="button" onClick={() => changeLanguage('en')}>{language}</button>;
}

function openAt(url: string, scope?: LanguageScope) {
  window.history.replaceState({ idx: 3 }, '', url);
  render(<LanguageProvider scope={scope}><Probe /></LanguageProvider>);
  return screen.getByRole('button');
}

beforeEach(() => {
  window.localStorage.clear();
  track.mockClear();
  Object.defineProperty(window.navigator, 'languages', { configurable: true, value: ['en-US'] });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('?lang= 으로 들어온 손님', () => {
  it.each(['ja', 'JA'])('?lang=%s + 저장값 en → ja 로 열고 저장한다, language_switched 는 안 쏜다', (value) => {
    window.localStorage.setItem(CUSTOMER_KEY, 'en');
    expect(openAt(`/tours?lang=${value}`)).toHaveTextContent('ja');
    expect(window.localStorage.getItem(CUSTOMER_KEY)).toBe('ja');
    expect(document.documentElement.lang).toBe('ja');
    expect(track).not.toHaveBeenCalled();
  });

  it.each(['xx', 'zh-CN', ''])('?lang=%s(지원 안 함) → 저장값 그대로 (관리자 브라우저의 ko)', (value) => {
    window.localStorage.setItem(CUSTOMER_KEY, 'ko');
    window.localStorage.setItem('cocotrip_admin_confirmed', '1');
    expect(openAt(`/?lang=${value}`)).toHaveTextContent('ko');
    expect(window.localStorage.getItem(CUSTOMER_KEY)).toBe('ko');
  });

  it('저장값이 없고 지원 안 하는 값 → 브라우저 언어, 아무것도 저장하지 않는다', () => {
    expect(openAt('/?lang=xx')).toHaveTextContent('en');
    expect(window.localStorage.getItem(CUSTOMER_KEY)).toBeNull();
  });

  it('관리자 범위는 주소의 lang 을 읽지도 저장하지도 않는다', () => {
    expect(openAt('/admin?lang=ja', 'admin')).toHaveTextContent('ko');
    expect(window.localStorage.getItem(CUSTOMER_KEY)).toBeNull();
    expect(window.localStorage.getItem('cocotrip_admin_lang')).toBeNull();
  });

  it('스위처로 바꾸면 주소에서 lang 만 지운다 — 다른 칸·해시·history state 는 그대로(새로 고침해도 고른 언어)', () => {
    const button = openAt('/planner?mode=course&lang=ja&x=1#top');
    expect(button).toHaveTextContent('ja');
    fireEvent.click(button);
    expect(button).toHaveTextContent('en');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/planner?mode=course&x=1#top');
    expect(window.history.state).toEqual({ idx: 3 });
    expect(window.localStorage.getItem(CUSTOMER_KEY)).toBe('en');
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('language_switched', { from: 'ja', to: 'en' });
  });

  // Chrome set to "always translate English" skips the page only for the Google meta tag (virtual phone, 2026-12-28).
  it.each([
    ['ko', '/admin/ai-center', 'admin', ['no', 1]], // Control on the owner's phone
    ['ko', '/', undefined, [null, 0]], // a Korean guest reads our English pages: leave translation to them
    ['fr', '/', undefined, [null, 0]],
    ['ja', '/?lang=ja', undefined, ['no', 1]],
  ] as const)('%s 폰의 %s 에서 크롬 자동 번역을 막는 표시', (phone, url, scope, expected) => {
    document.head.innerHTML = '<meta name="google" content="">'; // as in index.html
    const language = vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(phone);
    const marks = () => [
      document.documentElement.getAttribute('translate'), document.querySelectorAll('meta[name="google"][content="notranslate"]').length,
    ];
    const button = openAt(url, scope);
    expect(marks()).toEqual(expected);
    fireEvent.click(button);
    expect(marks()).toEqual([null, 0]);
    language.mockRestore();
  });
});
