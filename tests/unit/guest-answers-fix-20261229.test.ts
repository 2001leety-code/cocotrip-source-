/**
 * 2026-12-29: 네 언어가 같은 뜻으로, 담당자가 확인한 뒤 안내할 것은 그렇게 말한다.
 *  - CAR-9: 담당자가 확인해 알려 드린다.
 *  - 예약 화면: 기사 문제는 저희가 바로 확인한다.
 *  - 1330: 오전 7시부터 자정까지 (정책 잡지 공감 2026-02-19).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadChatEntries } from '../../api/_shared/support-chat.js';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const entries = loadChatEntries() as Array<Record<string, string>>;
const byId = (id: string) => entries.find((item) => item.id === id)!;

describe('the three lines guests read', () => {
  it('CAR-9: our team checks first and tells the guest', () => {
    const checks = { ko: /담당자가 확인한 뒤/, en: /our team will check and let you know/, ja: /担当者が確認のうえ/, zh: /由工作人员确认后/ };
    const promise = { ko: /가입되어|보상됩니다|보상되지 않|안 됩니다/, en: /has insurance|is insured|are covered|not covered|also covers/i, ja: /加入して|補償されます|補償されません/, zh: /投保了|已投保|不保障|也保障/ };
    for (const lang of LANGS) {
      expect(byId('CAR-9')[lang], lang).toMatch(checks[lang]);
      expect(byId('CAR-9')[lang], lang).not.toMatch(promise[lang]);
    }
  });
  it('1330 is not called a 24-hour line', () => {
    const hours = { ko: /오전 7시.{0,4}자정/, en: /7 AM to midnight/, ja: /午前7時(?:～|から)深夜0時/, zh: /早上7点至午夜/ };
    for (const item of entries) for (const lang of LANGS) if (item[lang].includes('1330')) expect(item[lang], `${item.id} ${lang}`).not.toMatch(/24 ?(?:시간|hours|時間|小时)/);
    for (const id of ['INFO-11', 'CAR-12']) for (const lang of LANGS) expect(byId(id)[lang], `${id} ${lang}`).toMatch(hours[lang]);
  });
  it('the booking page says what we do about a driver problem', () => {
    const page = readFileSync('src/components/booking/BookingInfoForm.tsx', 'utf8');
    const lines = [...page.matchAll(/trust3Sub: '([^']+)'/g)].map((match) => match[1]);
    expect(lines).toEqual(['기사 문제는 저희가 바로 확인', 'We look into any driver problem right away', 'ドライバーの問題はすぐに当社が確認', '司机方面的问题，我们马上核实']);
    expect(page).not.toMatch(/보상 보장|Compensation guaranteed|補償保証|补偿保障/i);
  });
});
