/**
 * PromoBanner + 기본 언어 영어 (운영자 2026-06-07) — source 회귀 가드.
 * 배너 4언어 + 닫기 / 언어 기본 영어(한국어 자동감지 제외, 일/중/영은 유지).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const bannerSrc = readFileSync(resolve(process.cwd(), 'src/components/PromoBanner.tsx'), 'utf8');
const langSrc = readFileSync(resolve(process.cwd(), 'src/lib/languageAccess.ts'), 'utf8');

describe('PromoBanner — 다국어 + 닫기', () => {
  it('4언어 COPY (en/ko/ja/zh)', () => {
    expect(bannerSrc).toMatch(/\ben:/);
    expect(bannerSrc).toMatch(/\bko:/);
    expect(bannerSrc).toMatch(/\bja:/);
    expect(bannerSrc).toMatch(/\bzh:/);
  });
  it('닫기 = localStorage 유지', () => {
    expect(bannerSrc).toMatch(/localStorage\.setItem/);
    expect(bannerSrc).toMatch(/dismissed/);
  });
  it('원격 문구 교체를 스크린리더에 알림 (aria-live=polite)', () => {
    expect(bannerSrc).toMatch(/aria-live="polite"/);
  });
});

describe('useLanguage — 기본 언어 영어 (운영자 정책)', () => {
  // 브라우저마다 실제로 어떤 언어가 되는지는 korean-admin-only.component.test.tsx 가 돌려 본다.
  it('자동감지는 손님 언어 셋(영·일·중)만 — 한국어 제외', () => {
    expect(langSrc).toMatch(/GUEST_LANGUAGES: readonly Language\[\] = \['en', 'ja', 'zh'\]/);
    expect(langSrc).toMatch(/GUEST_LANGUAGES\.find\(/);
    expect(langSrc).not.toMatch(/ALL_LANGUAGES\.find\(/);
  });
  it('폴백 = en', () => {
    expect(langSrc).toMatch(/return 'en';/);
  });
});
