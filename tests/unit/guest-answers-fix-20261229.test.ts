/**
 * 2026-12-29: 네 언어가 같은 뜻으로, 담당자가 확인한 뒤 안내할 것은 그렇게 말한다.
 *  - CAR-9: 차량은 보험에 들어 있다고 바로 답한다. 금액과 범위(CAR-19)만 담당자가 확인한다.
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
  // 운영자 2026-12-29 15:57 "차보험은 그냥 된다고해": 들어 있다고 바로 답하고, 금액과 범위는 약속하지 않는다.
  it('CAR-9: yes at once, and no promise about amounts or who is covered', () => {
    const yes = { ko: /^네, 저희 차량은 보험에 들어 있습니다/, en: /^Yes, our vehicles are insured/, ja: /^はい、当社の車両は保険に加入しています/, zh: /^是的，我们的车辆都有保险/ };
    const promise = { ko: /보상됩니다|모두 보상|전액|손님까지/, en: /(?:are|is|be) covered\b(?<!what exactly is covered)|also covers|fully/i, ja: /補償されます|全額/, zh: /都能赔|全额|会赔/ };
    const checks = { ko: /금액과 범위는 담당자가 확인/, en: /our team will check/, ja: /担当者が確認/, zh: /工作人员确认/ };
    for (const lang of LANGS) {
      for (const id of ['CAR-9', 'CAR-19']) { expect(byId(id)[lang], id).toMatch(yes[lang]); expect(byId(id)[lang], id).not.toMatch(promise[lang]); }
      expect(byId('CAR-9')[lang], lang).not.toMatch(checks[lang]);
      expect(byId('CAR-19')[lang], lang).toMatch(checks[lang]);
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
