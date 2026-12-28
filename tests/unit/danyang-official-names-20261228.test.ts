import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 한국관광공사 "한국관광 100선" 일본어·중국어판의 표기: 満天下スカイウォーク / 满天下天空步道, 丹陽江桟道.
// 고수동굴의 한자는 국가유산청 표기 古藪洞窟 (중국어 간체 古薮洞窟).
// 구인사는 救仁寺 (한국민족문화대백과사전).
const FILES = [
  'api/_shared/support-manual-ja-zh.js',
  'api/_shared/support-manual-more.js',
  'src/components/region/regionDecisionContent.ts',
  'src/data/allInOnePass.ts',
  'src/data/tours.ts',
  'src/data/zone_courses/danyang_dodam_standard.json',
  'src/i18n/locales/ja.json',
  'src/i18n/locales/zh.json',
];
const WRONG = ['求仁寺', '万川下', '万天河', '万天下', '高首洞窟', '丹陽江栈道'];

describe('Danyang place names in Japanese and Chinese', () => {
  it.each(FILES)('%s has no misspelled name', (file) => {
    const text = readFileSync(resolve(process.cwd(), file), 'utf8');
    expect(WRONG.filter((name) => text.includes(name))).toEqual([]);
  });

  it('the Danyang tour page uses the official names', () => {
    const text = readFileSync(resolve(process.cwd(), 'src/data/tours.ts'), 'utf8');
    for (const name of ['満天下スカイウォーク', '满天下天空步道', '古藪洞窟', '古薮洞窟']) expect(text).toContain(name);
  });
});
