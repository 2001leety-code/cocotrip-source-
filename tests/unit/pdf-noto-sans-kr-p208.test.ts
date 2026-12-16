/**
 * P208 (2026-05-26): PDF Noto Sans KR 번들 검증.
 *
 * 배경:
 * - @sparticuz/chromium v147 = Open Sans 1개만 번들 (CJK 0개)
 * - 기존 코드 주석 "CJK 자동 fallback" 이 거짓 → 한글 PDF 글리프 누락
 * - vercel.json pdf/generate.js 전용 maxDuration 미설정 → wildcard 30초 적용
 *
 * fix:
 * - fonts/ 디렉토리에 NotoSansKR Regular + Bold OTF 번들 (2026-12-15: JP·SC 도)
 * - 2026-12-15: @font-face file:// 은 setContent 화면에서 안 열려 뺐다. 글꼴 순서 = api/_shared/pdf-fonts.js
 * - vercel.json "api/pdf/generate.js": { maxDuration: 60 } 추가
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const VERCEL_JSON = JSON.parse(
  readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf-8'),
);

describe('P208 — Noto Sans KR 번들 + maxDuration:60', () => {
  // ── 1. 폰트 파일 존재 확인 ──────────────────────────────────────────────
  it('fonts/NotoSansKR-Regular.otf 파일 존재', () => {
    const path = resolve(process.cwd(), 'fonts/NotoSansKR-Regular.otf');
    expect(existsSync(path), `${path} 파일 없음`).toBe(true);
  });

  it('fonts/NotoSansKR-Bold.otf 파일 존재', () => {
    const path = resolve(process.cwd(), 'fonts/NotoSansKR-Bold.otf');
    expect(existsSync(path), `${path} 파일 없음`).toBe(true);
  });

  // ── 2. vercel.json maxDuration 검증 ────────────────────────────────────
  it('vercel.json api/pdf/generate.js maxDuration = 60', () => {
    const pdfFn = VERCEL_JSON?.functions?.['api/pdf/generate.js'];
    expect(pdfFn, 'api/pdf/generate.js functions 설정 없음').toBeTruthy();
    expect(pdfFn.maxDuration, 'maxDuration 값 불일치 — 30초 wildcard 적용됨').toBe(60);
  });
});
