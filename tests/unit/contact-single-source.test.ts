/**
 * Contact details have one source (design update 2026-12-19, package 0c; whole site and mails since 2026-12-26).
 *
 *   1. `src/lib/contactInfo.js` holds the number the live site uses today; screens read it through `contact.ts`.
 *   2. Nothing else under `src/`, `api/` or `public/` types the number, a `wa.me/<digits>` or a `tel:<digits>` link.
 *      `index.html` is static, so it keeps one copy and this file checks that it is the same number.
 *   3. The bot number is only in `whatsappSupportCopy.ts`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { CONTACT_EMAIL, PHONE_DISPLAY, PHONE_NUMBER, PHONE_URL, WHATSAPP_DISPLAY, WHATSAPP_NUMBER, whatsappUrl, mailtoUrl } from '../../src/lib/contact';
import { WHATSAPP_DISPLAY_SPACED } from '../../src/lib/contactInfo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('연락처 상수 — 지금 운영 값과 같다', () => {
  // 운영자가 새 번호를 정해 바꾸는 날에는 contactInfo.js 와 이 시험, index.html 세 곳만 고친다.
  it('손님에게 나가는 번호와 적는 꼴은 그대로다', () => {
    expect(PHONE_NUMBER).toBe('821087140611');
    expect(WHATSAPP_NUMBER).toBe('821087140611');
    expect(WHATSAPP_DISPLAY).toBe('+82-10-8714-0611');
    expect(WHATSAPP_DISPLAY_SPACED).toBe('+82 10-8714-0611');
    expect(PHONE_DISPLAY).toBe('+82 10-8714-0611');
    expect(PHONE_URL).toBe('tel:+821087140611');
  });

  it('메일은 쿠키 안내·처리방침이 쓰는 값이다', () => {
    expect(read('src/components/CookieBanner.tsx')).toContain(CONTACT_EMAIL);
    expect(read('src/pages/Privacy.tsx')).toContain(CONTACT_EMAIL);
  });

  it('주소 만들기: 인사말은 주소용으로 인코딩된다', () => {
    expect(whatsappUrl()).toBe(`https://wa.me/${WHATSAPP_NUMBER}`);
    expect(whatsappUrl("Hello, I'd like a quote")).toBe(
      `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("Hello, I'd like a quote")}`,
    );
    expect(mailtoUrl()).toBe(`mailto:${CONTACT_EMAIL}`);
    expect(mailtoUrl('Group inquiry')).toBe(`mailto:${CONTACT_EMAIL}?subject=Group%20inquiry`);
  });
});

describe('손님이 누르는 메일 주소는 contact.ts 한 곳에서 온다', () => {
  const src = walk(path.join(ROOT, 'src')).filter((f) => /\.(ts|tsx|js|jsx|json)$/.test(f));

  it('메뉴의 메일 단추는 CONTACT_EMAIL 을 쓴다', () => {
    expect(read('src/sections/Header.tsx')).toMatch(/href=\{`mailto:\$\{CONTACT_EMAIL\}`\}[\s\S]{0,400}t\.nav\.emailSupport/);
  });

  // 2027-01-02: 메뉴만 help@ 로 가고 있었다. 아무도 받지 않는 주소다.
  it('화면 코드에 help@ 주소가 없다', () => {
    expect(src.length).toBeGreaterThan(200);
    expect(src.filter((f) => /help@cocotripkr/i.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});

describe('번호는 contactInfo.js 한 곳에만 적는다', () => {
  const TEXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|json|html|txt|xml|webmanifest)$/;
  const SOURCE = 'src/lib/contactInfo.js';
  const files = ['src', 'api', 'public'].flatMap((dir) => walk(path.join(ROOT, dir)))
    .filter((f) => TEXT.test(f))
    .map((f) => path.relative(ROOT, f).replace(/\\/g, '/'))
    .filter((f) => f !== SOURCE);
  // 국가 번호를 뺀 끝 여덟 자리를 어떤 구분 기호로 적어도 찾는다.
  const typed = [PHONE_NUMBER, WHATSAPP_NUMBER].map((n) => new RegExp(`${n.slice(4, 8)}\\D{0,3}${n.slice(8)}(?!\\d)`));

  it('화면, 서버, 메일, 공개 파일에 같은 번호를 손으로 적은 곳이 없다', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((f) => { const text = read(f); return typed.some((re) => re.test(text)); })).toEqual([]);
  });

  it('wa.me 와 tel: 뒤에 숫자를 바로 적지 않는다 (봇 번호 파일만 예외)', () => {
    expect(files.filter((f) => /wa\.me\/\+?\d|tel:\+?\d/i.test(read(f)))).toEqual(['src/lib/whatsappSupportCopy.ts']);
  });

  it('index.html 의 회사 정보에 적힌 번호도 같다', () => {
    const phones = [...read('index.html').matchAll(/"telephone":\s*"([^"]+)"/g)].map((m) => m[1].replace(/\D/g, ''));
    expect(phones).toEqual([PHONE_NUMBER]);
  });
});

describe('홈 V3 폴더에는 전화번호를 직접 적지 않는다', () => {
  const files = walk(path.join(ROOT, 'src/sections/home/v3')).filter((f) => /\.(ts|tsx|css)$/.test(f));

  it('V3 폴더가 비어 있지 않다 (문구 파일이 있다)', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files.map((f) => [path.relative(ROOT, f).replace(/\\/g, '/'), f]))(
    '%s — 번호 숫자·tel:·wa.me 링크 없음',
    (_rel, file) => {
      const text = readFileSync(file, 'utf8');
      // 9자리 이상 숫자 덩어리 (821087140611, 01012345678 …)
      expect(text).not.toMatch(/\d{9,}/);
      // +82 10-1234-5678 / 010-1234-5678 꼴
      expect(text).not.toMatch(/\+?\d{1,3}[ -]?\d{1,2}[ -]\d{3,4}[ -]\d{4}/);
      expect(text).not.toMatch(/\d{2,4}-\d{3,4}-\d{4}/);
      expect(text).not.toMatch(/tel:/i);
      expect(text).not.toMatch(/wa\.me\//i);
    },
  );
});

describe('봇 번호는 상담 안내 화면의 링크에만 있다', () => {
  // 코드에 번호를 그대로 적지 않으려고 조각으로 맞춘다.
  const newNumberParts = ['7795', '1467'];
  const compact = newNumberParts.join('');
  const hyphen = newNumberParts.join('-');

  it('whatsappSupportCopy.ts 밖에는 없다', () => {
    const hits = walk(path.join(ROOT, 'src'))
      .filter((f) => /\.(ts|tsx|js|jsx|css|json|html)$/.test(f))
      .filter((f) => {
        const text = readFileSync(f, 'utf8');
        return text.includes(compact) || text.includes(hyphen) || text.includes(newNumberParts.join(' '));
      })
      .map((f) => path.relative(ROOT, f));
    expect(hits.map((f) => f.replace(/\\/g, '/'))).toEqual(['src/lib/whatsappSupportCopy.ts']);
  });
});
