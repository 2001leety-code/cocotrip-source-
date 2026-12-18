// 2026-12-19 web-10-03: 위자드가 언어를 바꾸면 고른 도시의 표시 이름도 바꾼다(WizardForm relabelCity).
// 결제 지문에는 첫 도시 이름에서 나온 area 키가 들어간다 → 이름이 어느 언어든 지문이 같은 글자여야 한다.
// 🔴 여기가 깨지면 이름 표(zoneHelpers·formatters)를 고치지 말고 멈춘다 — 그 표는 지문 입력이다.
import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/locales/en.json';
import ja from '../../src/i18n/locales/ja.json';
import ko from '../../src/i18n/locales/ko.json';
import zh from '../../src/i18n/locales/zh.json';
import { CITY_KEYS } from '../../src/components/WizardForm/cityKeys';
import { CITY_NAME_BY_KEY, cityNameToZoneKey } from '../../src/components/WizardForm/zoneHelpers';
import { cityNameToAreaKey } from '../../src/pages/PlannerPage/lib/formatters';
import { normalizePrepayInput, prepayFingerprint } from '../../api/_shared/prepay-coverage.js';

const LOCALES = { en, ko, ja, zh };
type Lang = keyof typeof LOCALES;
const LANGS = Object.keys(LOCALES) as Lang[];
const label = (lang: Lang, key: string) => (LOCALES[lang].planner as unknown as Record<string, string>)[`city_${key}`];

// 위자드가 보내는 모양(usePlannerHandlers·plannerIntent): regions = 표시 이름, area = 첫 이름의 키, 입·출국 도시 = 키.
function fingerprint(regions: string[], extra: Record<string, unknown> = { arrival_city: 'seoul', departure_city: 'busan' }) {
  const n = normalizePrepayInput({
    regions, area: cityNameToAreaKey(regions[0]), ...extra,
    dietaryRestrictions: [], startDate: '2099-12-01', durationDays: 3,
  });
  expect(n.ok, JSON.stringify(n)).toBe(true);
  return prepayFingerprint((n as { input: Record<string, unknown> }).input);
}

describe('도시 표시 이름이 어느 언어든 키와 결제 지문이 같다', () => {
  it.each(CITY_KEYS.flatMap((key) => LANGS.map((lang) => [key, lang] as const)))('%s · %s', (key, lang) => {
    for (const name of [label(lang, key), CITY_NAME_BY_KEY[key][lang]]) {
      expect(cityNameToZoneKey(name)).toBe(key);
      expect(cityNameToAreaKey(name)).toBe(cityNameToAreaKey(label('en', key)));
      expect(fingerprint([name])).toBe(fingerprint([label('en', key)]));
      // 한 도시·입출국 도시 없음 + v1 의 도시 키(서버가 이름과 대조한다): 막히지 않고 지문도 같다.
      const v1 = { planner_intent_v1: { cityKeys: [key] } };
      expect(fingerprint([name], v1)).toBe(fingerprint([label('en', key)], v1));
      // 둘째 도시로 들어가도, 첫 도시와 언어가 섞여도 같다.
      expect(fingerprint([label('ko', 'jeju'), name])).toBe(fingerprint([label('en', 'jeju'), label('en', key)]));
    }
  });
});
