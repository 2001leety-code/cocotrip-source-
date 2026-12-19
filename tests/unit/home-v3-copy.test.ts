/**
 * Home V3 copy contract (design update 2026-12-19, package 0b).
 *
 * Locked here:
 *   1. ko / en / ja / zh have exactly the same key structure (array lengths too).
 *   2. No empty strings in any language.
 *   3. No currency signs, no price numbers, no phone digits. Prices come from the
 *      code the live home already uses; the phone from `src/lib/contact.ts`.
 *   4. The decorative title and handwriting fields (`deco`, `titleLines`, `accent`)
 *      hold only Latin text — Italiana and Mrs Saint Delafield have no Hangul,
 *      kana or Han glyphs.
 *   5. `{slot}` markers match across languages, so a translation cannot drop one.
 *   6. Vehicle capacities equal the charter wizard's values.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { HOME_V3_COPY, pickHomeV3Copy, fillV3 } from '../../src/sections/home/v3/homeV3Copy';
import { vehiclePassengerCap } from '../../src/components/charter/vehicleInfo';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LANGS = ['en', 'ko', 'ja', 'zh'] as const;

/** Every leaf string with its key path, e.g. `moods.items.old.alt` or `how.steps[0].title`. */
function leaves(value: unknown, prefix = ''): [string, string][] {
  if (typeof value === 'string') return [[prefix, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${prefix}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .flatMap((k) => leaves((value as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
  }
  return [[prefix, `<<non-string:${typeof value}>>`]];
}
const keysOf = (lang: (typeof LANGS)[number]) => leaves(HOME_V3_COPY[lang]).map(([k]) => k);
const slotsOf = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join(',');

describe('홈 V3 문구 — 4언어 parity', () => {
  it('ko/en/ja/zh 가 완전히 같은 키 구조를 갖는다 (배열 길이 포함)', () => {
    const reference = keysOf('en');
    expect(reference.length).toBeGreaterThan(150); // guard against an empty reference
    for (const lang of LANGS) {
      expect(keysOf(lang), `${lang} diverged from en`).toEqual(reference);
    }
  });

  it('모든 값이 문자열이다 (구조 오타로 객체·숫자가 끼지 않았다)', () => {
    for (const lang of LANGS) {
      const bad = leaves(HOME_V3_COPY[lang]).filter(([, v]) => v.startsWith('<<non-string'));
      expect(bad, `${lang} has non-string leaves`).toEqual([]);
    }
  });

  it('어떤 언어에도 빈 문자열이 없다', () => {
    for (const lang of LANGS) {
      const blanks = leaves(HOME_V3_COPY[lang]).filter(([, v]) => v.trim() === '').map(([k]) => k);
      expect(blanks, `${lang} has blank copy`).toEqual([]);
    }
  });

  it('{자리표시} 가 4언어에서 같다', () => {
    const en = leaves(HOME_V3_COPY.en);
    for (const lang of LANGS) {
      const other = new Map(leaves(HOME_V3_COPY[lang]));
      const drift = en
        .filter(([k, v]) => slotsOf(v) !== slotsOf(other.get(k) || ''))
        .map(([k]) => `${lang}:${k}`);
      expect(drift, `${lang} slot drift`).toEqual([]);
    }
  });

  it('한국어·일본어·중국어 값이 영어를 그대로 베껴 두지 않았다 (장식 제목·이름 제외)', () => {
    const skip = /(^|\.)(deco|titleLines|accent)(\[|\.|$)|credits\.|\.name$|\.title$|\.places$|\.alt$/;
    const en = new Map(leaves(HOME_V3_COPY.en));
    for (const lang of ['ko', 'ja', 'zh'] as const) {
      const same = leaves(HOME_V3_COPY[lang])
        .filter(([k, v]) => !skip.test(k) && v === en.get(k) && v.length > 12)
        .map(([k]) => k);
      expect(same, `${lang} left English copy`).toEqual([]);
    }
  });

  it('pickHomeV3Copy 는 모르는 언어를 en 으로 폴백한다', () => {
    expect(pickHomeV3Copy('ko')).toBe(HOME_V3_COPY.ko);
    expect(pickHomeV3Copy('de')).toBe(HOME_V3_COPY.en);
    expect(pickHomeV3Copy('')).toBe(HOME_V3_COPY.en);
  });

  it('fillV3 는 자리표시를 채우고 모르는 것은 그대로 둔다', () => {
    expect(fillV3('Day {n} · {x}', { n: 2 })).toBe('Day 2 · {x}');
    expect(fillV3(HOME_V3_COPY.ko.details.dayLabel, { n: 3 })).toBe('3일차');
  });
});

describe('홈 V3 문구 — 가격·번호 없음', () => {
  const CURRENCY_SIGN = /[₩$€£¥￥]/;
  const CURRENCY_WORD = /\d[\d,.\s]*\s*(원|円|元|KRW|USD|EUR|JPY|CNY|won|dollars?|yen|yuan)/i;
  const THOUSANDS = /\d{1,3}(,\d{3})+/;

  it.each(LANGS)('%s — 통화 기호·가격 숫자 없음', (lang) => {
    for (const [k, v] of leaves(HOME_V3_COPY[lang])) {
      expect(v, `${lang}:${k}`).not.toMatch(CURRENCY_SIGN);
      expect(v, `${lang}:${k}`).not.toMatch(CURRENCY_WORD);
      expect(v, `${lang}:${k}`).not.toMatch(THOUSANDS);
    }
  });

  it.each(LANGS)('%s — 전화번호 숫자·+82·wa.me·tel: 없음', (lang) => {
    for (const [k, v] of leaves(HOME_V3_COPY[lang])) {
      expect(v, `${lang}:${k}`).not.toMatch(/\d{3,}/); // 가장 긴 숫자는 "15"(정원)·"3"(일수)
      expect(v, `${lang}:${k}`).not.toMatch(/\+\s?\d/);
      expect(v, `${lang}:${k}`).not.toMatch(/wa\.me|tel:/i);
    }
  });

  it('메일 주소도 문구에 적지 않는다 ({email} 자리로만)', () => {
    for (const lang of LANGS) {
      for (const [k, v] of leaves(HOME_V3_COPY[lang])) {
        expect(v, `${lang}:${k}`).not.toMatch(/\S+@\S+\.\S+/);
      }
    }
  });
});

describe('홈 V3 문구 — 장식 글꼴 칸에는 라틴 글자만', () => {
  // Italiana / Mrs Saint Delafield 에는 한글·가나·한자 글리프가 없다.
  const NON_LATIN = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
  const DECOR = /(^|\.)(deco|titleLines|accent)(\[|\.|$)/;

  it.each(LANGS)('%s — deco / titleLines / accent 에 한글·가나·한자 없음', (lang) => {
    const decor = leaves(HOME_V3_COPY[lang]).filter(([k]) => DECOR.test(k));
    expect(decor.length).toBeGreaterThan(10);
    for (const [k, v] of decor) {
      expect(v, `${lang}:${k}`).not.toMatch(NON_LATIN);
    }
  });

  it('손글씨 강조는 4언어가 같은 영어이고 영어가 아닌 곳에서는 짧다', () => {
    for (const lang of LANGS) {
      expect(HOME_V3_COPY[lang].hero.accent).toBe('in Korea');
      expect(HOME_V3_COPY[lang].routes.accent).toBe('a question');
    }
  });

  it('큰 장식 제목은 4언어가 같다 (기본값 4번: 장식 제목은 영어 그대로)', () => {
    const decor = (lang: (typeof LANGS)[number]) => leaves(HOME_V3_COPY[lang]).filter(([k]) => DECOR.test(k));
    for (const lang of LANGS) expect(decor(lang), lang).toEqual(decor('en'));
  });

  it('작은 제목(eyebrow)은 번역되어 있다', () => {
    for (const lang of ['ko', 'ja', 'zh'] as const) {
      const c = HOME_V3_COPY[lang];
      for (const v of [c.hero.eyebrow, c.moods.eyebrow, c.routes.eyebrow, c.ways.eyebrow, c.how.eyebrow, c.group.eyebrow]) {
        expect(v, `${lang}:${v}`).toMatch(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/);
      }
    }
  });
});

describe('홈 V3 문구 — 사실과 말투', () => {
  it('차량 정원 숫자가 차량 예약 화면의 값과 같다', () => {
    const staria6 = String(vehiclePassengerCap('staria'));
    const staria7 = String(vehiclePassengerCap('staria_9'));
    const sprinter = String(vehiclePassengerCap('sprinter'));
    for (const lang of LANGS) {
      const v = HOME_V3_COPY[lang].drivers.vehicles;
      expect(v.staria.text, `${lang} staria`).toContain(staria6);
      expect(v.staria.text, `${lang} staria`).toContain(staria7);
      expect(v.sprinter.text, `${lang} sprinter`).toContain(sprinter);
      // 버스는 숫자 없이 "인원에 맞춰 견적" — 차량 예약 화면과 같은 방식
      expect(v.bus.text, `${lang} bus`).not.toMatch(/\d/);
    }
  });

  it('영어: "join a ready-made tour"·"Featured" 를 쓰지 않는다 (운영자 기본값 5번)', () => {
    const all = leaves(HOME_V3_COPY.en).map(([, v]) => v).join('\n');
    expect(all).not.toMatch(/\bFeatured\b/);
    expect(all).not.toMatch(/\bjoin\b/i);
    expect(HOME_V3_COPY.en.hero.lead).toContain('choose a ready-made private tour');
  });

  it('첫 상품 눈썹 글은 "Private day tour · Seoul" 이다', () => {
    expect(HOME_V3_COPY.en.firstTour.eyebrow).toBe('Private day tour · Seoul');
  });

  it('제목에 "AI" 를 앞세우지 않는다', () => {
    for (const lang of LANGS) {
      const c = HOME_V3_COPY[lang];
      for (const v of [c.hero.eyebrow, c.hero.titleAria, ...c.hero.titleLines, c.idea.eyebrow]) {
        expect(v, `${lang}:${v}`).not.toMatch(/\bAI\b/);
      }
    }
  });

  it('소스에 nullish 병합 연산자(물음표 두 개)가 없다 (커밋 훅이 거부한다)', () => {
    const src = readFileSync(path.join(ROOT, 'src/sections/home/v3/homeV3Copy.ts'), 'utf8');
    expect(src).not.toContain('?'.repeat(2));
  });
});
