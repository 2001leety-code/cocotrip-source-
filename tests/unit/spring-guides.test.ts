// @vitest-environment jsdom
/**
 * 봄 글 두 편(벚꽃, 5~6월)이 사이트의 지금 값과 어긋나지 않게 잠근다 (2026-12-28).
 * 글 본문은 손으로 쓴 글이라 가격표나 휴무 규칙이 바뀌어도 저절로 따라오지 않는다.
 * 여기서 빨개지면 글의 숫자나 날짜를 고친다.
 */
import { describe, expect, it } from 'vitest';
import cherry from '../../src/content/guides/best-cherry-blossom-spots-in-korea-2026.json';
import mayJune from '../../src/content/guides/korea-in-may-and-june.json';
import guidesIndex from '../../src/content/guides/_index.json';
import { TOURS } from '../../src/data/tours';
import { INDEXABLE_ROUTES } from '../../src/lib/seoRoutes';
import { sanitizeGuideHtml } from '../../src/lib/sanitizeGuideHtml';
import { PUBLIC_HOLIDAYS, courseSwap, isClosedDay } from '../../api/_shared/closed-days.js';
import { PLACE_FACTS } from '../../api/_shared/place-facts.js';

const GUIDES = [cherry, mayJune] as { slug: string; title: string; description: string; published: string; updated: string; html: string }[];
const facts = PLACE_FACTS as Record<string, { feeKRW: number; rule?: { weekly?: number[]; holiday?: string } }>;
const won = (name: string) => `₩${facts[name].feeKRW.toLocaleString('en-US')}`;

describe('봄 글 두 편 — 사이트 값과 일치', () => {
  it('표의 투어 값이 가격표에서 온 투어 값과 같다', () => {
    let checked = 0;
    for (const guide of GUIDES) {
      for (const [, slug, usd] of guide.html.matchAll(/<tr><td><a href="\/tours\/([a-z0-9-]+)">.*?US\$(\d+)<\/td><\/tr>/g)) {
        const tour = TOURS.find((t) => t.slug === slug);
        expect(tour, slug).toBeTruthy();
        expect(tour!.priceUnit, slug).not.toBe('per_person');
        expect(Number(usd), `${guide.slug} ${slug}`).toBe(tour!.priceFrom);
        expect(tour!.maxPax, slug).toBe(7);
        checked += 1;
      }
    }
    expect(checked).toBe(11);
  });

  it('사이트 안 링크는 모두 색인되는 화면으로 간다', () => {
    for (const guide of GUIDES) {
      for (const [, href] of guide.html.matchAll(/href="(\/[^"]*)"/g)) {
        expect(INDEXABLE_ROUTES, `${guide.slug} ${href}`).toContain(href);
      }
    }
  });

  it('입장료가 사실표와 같다', () => {
    for (const name of ['경복궁', '대릉원·천마총', '동궁과 월지 (안압지)', '화성행궁·수원화성', '남이섬']) {
      expect(cherry.html, name).toContain(won(name));
    }
    for (const name of ['만천하스카이워크', '고수동굴', '남이섬']) {
      expect(mayJune.html, name).toContain(won(name));
    }
  });

  it('5~6월 공휴일과 DMZ 쉬는 날이 휴무표와 같다', () => {
    const holidays = Object.keys(PUBLIC_HOLIDAYS).filter((d) => d >= '2027-05-01' && d <= '2027-06-30');
    expect(holidays).toEqual(['2027-05-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-06-06']);
    for (const words of ['Sat 1 to Mon 3 May', 'Wed 5 May', 'Thu 13 May', 'Sun 6 June']) {
      expect(mayJune.html).toContain(words);
    }
    expect(['2027-05-05', '2027-05-13'].every((d) => isClosedDay('charter_dmz', d))).toBe(true);
    expect(isClosedDay('charter_dmz', '2027-05-14')).toBe(false);
  });

  // 5월 3일(월)이 대체공휴일이라 월요일에 쉬는 곳이 4일(화)에 쉰다. 화요일에 쉬는 곳도 있어 같은 날 많이 닫는다.
  it('화요일에 쉬는 곳과 5월 4일 안내가 사실표와 맞는다', () => {
    expect(facts['경복궁'].rule?.weekly).toEqual([2]);
    expect(facts['만천하스카이워크'].rule?.weekly).toEqual([2]);
    expect(facts['오두산 통일전망대'].rule).toMatchObject({ weekly: [1], holiday: 'shift' });
    expect(new Date('2027-05-04T00:00:00Z').getUTCDay()).toBe(2);
    expect(cherry.html.match(/not Tuesdays<\/td>/g)?.length).toBe(2);
    expect(mayJune.html).toContain('Avoid Tuesdays');
  });

  // 글에 적힌 날을 예약 규칙(closed-days.js)에서 센 날과 맞춘다. 규칙이 바뀌면 글도 고치게.
  it('DMZ 투어: 못 가는 날과 마장호수로 묻는 날이 예약 달력과 같다', () => {
    const days = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2027, 4, 1 + i)).toISOString().slice(0, 10));
    const swap = days.filter((d) => courseSwap('charter_dmz', d));
    const closed = days.filter((d) => isClosedDay('charter_dmz', d, { swapAgreed: true }));
    expect(swap).toEqual(['2027-05-04', '2027-05-10', '2027-05-17', '2027-05-24', '2027-05-31']);
    expect(closed).toEqual(['2027-05-03', '2027-05-05', '2027-05-13', '2027-06-07', '2027-06-14', '2027-06-21', '2027-06-28']);
    for (const words of [
      'no tours on 3, 5 and 13 May (public holidays) or on Mondays in June',
      'On Tuesday 4 May and on Mondays 10, 17, 24 and 31 May the Odusan observatory is closed',
      'if you agree to visit Majang Lake Suspension Bridge instead', 'no view into North Korea from Odusan',
      'Not on 3, 5 or 13 May or June Mondays. Majang Lake replaces Odusan on 4 May and other May Mondays',
    ]) expect(mayJune.html).toContain(words);
  });

  it('목록의 제목·설명·날짜가 글과 같다', () => {
    for (const { slug, title, description, published, updated } of GUIDES) {
      expect(guidesIndex.find((g) => g.slug === slug)).toMatchObject({ title, description, published, updated });
    }
  });

  it('살균기를 지나도 표와 단추가 그대로 남는다', () => {
    for (const guide of GUIDES) {
      const safe = sanitizeGuideHtml(guide.html);
      expect(safe.match(/<table>/g)?.length, guide.slug).toBe(guide.html.match(/<table>/g)?.length);
      expect(safe).toContain('class="guide-cta-link"');
    }
  });
});
