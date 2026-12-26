/**
 * Contact details have one source (design update 2026-12-19, package 0c).
 *
 *   1. `src/lib/contact.ts` holds the number the live site uses today.
 *   2. Nothing under `src/sections/home/v3` types a phone number or a wa.me link.
 *   3. The new number from the V3 draft is nowhere in `src/` (operator default:
 *      "the new number must not appear anywhere in the code" until it is
 *      confirmed as registered on WhatsApp).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WHATSAPP_NUMBER, CONTACT_EMAIL, whatsappUrl, mailtoUrl } from '../../src/lib/contact';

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
  it('왓츠앱 번호는 지금 운영 화면(바닥글·채팅·전세차량)이 쓰는 값이다', () => {
    for (const file of [
      'src/sections/Footer.tsx',
      'src/components/ChatWidget.tsx',
      'src/pages/CharterPage.tsx',
    ]) {
      expect(read(file), file).toContain(`wa.me/${WHATSAPP_NUMBER}`);
    }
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
