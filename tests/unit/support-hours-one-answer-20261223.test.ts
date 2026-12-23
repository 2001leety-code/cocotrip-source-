/**
 * 상담 시간 (2026-12-23) — 첫 화면만 "매일"이라고 하고 나머지는 모두 평일 10~18시였다.
 * 잠그는 것: 손님이 보는 상담 시간은 어느 화면·챗봇·매뉴얼에서도 평일 10~18시(한국 시각) 하나다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HANDOFF_REPLY } from '../../api/_shared/support-chat.js';
import { SUPPORT_HOURS_SHORT } from '../../src/lib/supportHours';
import { HOME_COPY } from '../../src/sections/home/homeCopy';
import en from '../../src/i18n/locales/en.json';
import ja from '../../src/i18n/locales/ja.json';
import ko from '../../src/i18n/locales/ko.json';
import zh from '../../src/i18n/locales/zh.json';

const LANGS = ['en', 'ja', 'ko', 'zh'] as const;
const WEEKDAY = { en: /weekday/i, ja: /平日/, ko: /평일/, zh: /工作日/ };
// 해외 손님은 자기 시각으로 읽는다 — 어느 나라 시각인지 늘 붙인다(Astra 2026-12-23).
const KOREA_TIME = { en: /KST/, ja: /韓国時間/, ko: /한국 시각/, zh: /韩国时间/ };
const ROUND_THE_CLOCK = /every day|24\/7|round.the.clock|毎日|年中無休|24時間|매일|상시|연중무휴|24시간|全天候|每天|全年/i;
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('상담 시간은 한 가지다', () => {
  it.each(LANGS)('첫 화면(%s)은 평일 10~18시라고 말한다', (lang) => {
    const home = HOME_COPY[lang];
    expect(home.ledger.trustLine).toContain(SUPPORT_HOURS_SHORT[lang]);
    expect(home.closing.trust.some((line) => WEEKDAY[lang].test(line))).toBe(true);
    for (const line of [home.ledger.trustLine, ...home.closing.trust]) expect(line).not.toMatch(ROUND_THE_CLOCK);
  });

  it('짧은 문구와 화면 아래 긴 문구가 같은 요일과 시각이다', () => {
    const footer = { en, ja, ko, zh };
    for (const lang of LANGS) {
      expect(SUPPORT_HOURS_SHORT[lang]).toMatch(WEEKDAY[lang]);
      expect(SUPPORT_HOURS_SHORT[lang]).toMatch(/10(am)?[-~–](6pm|18)/);
      expect(SUPPORT_HOURS_SHORT[lang]).toMatch(KOREA_TIME[lang]);
      expect(HOME_COPY[lang].ledger.trustLine.match(new RegExp(KOREA_TIME[lang], 'g')), '한 번만').toHaveLength(1);
      expect(footer[lang].footer.hours).toMatch(WEEKDAY[lang]);
      expect(footer[lang].footer.hours).toContain('10:00~18:00');
    }
  });

  it('챗봇과 상담 매뉴얼도 같은 시각이다', () => {
    const said = { en: 'weekdays, 10:00 to 18:00 Korea time', ko: '한국 시각 평일 10:00~18:00', ja: '平日10:00～18:00（韓国時間）', zh: '工作日10:00至18:00（韩国时间）' };
    for (const lang of LANGS) expect(HANDOFF_REPLY[lang]).toContain(said[lang]);
    expect(read('api/_shared/support-manual.js')).toContain('평일 10:00~18:00');
  });

  it('배지와 로그인 안내도 평일 10~18시다', () => {
    for (const path of ['src/components/TrustBadges.tsx', 'src/components/AuthRequired.tsx']) {
      const text = read(path);
      for (const lang of LANGS) {
        expect(text, `${path} ${lang}`).toMatch(WEEKDAY[lang]);
        expect(text, `${path} ${lang}`).toMatch(KOREA_TIME[lang]);
      }
      expect(text.match(/10(am|時|시)?[-~–](6pm|18)/g)?.length, path).toBe(4);
      expect(text, path).not.toMatch(/['"`][^'"`\n]*(every day|24\/7|毎日|상시|全天候)[^'"`\n]*['"`]/i);
    }
  });
});
