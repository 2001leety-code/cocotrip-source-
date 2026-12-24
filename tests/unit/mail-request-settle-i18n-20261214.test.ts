// 2026-12-14 메일 틀 후속 (운영자 결정: "요청 받음" 줄 = 문구 B, 정산 안내 = 문구 B 4개 언어).
//  1. 정산 안내 글 한 곳(RECONCILIATION_NOTICE) — 메일·PDF(손님 언어)·지갑(4개 언어)이 같이 쓴다.
//  2. 손님이 요청(추가 옵션·한복·요청사항 글)을 남긴 예약 = 확인 메일에 글 없는 "요청 받음" 한 줄. 손님 글은 메일에 안 나간다.
//  3. 마이페이지 API 가 추정가 예약에 정산 표식을 준다(배지). 4. 새 /charter 마법사 memo 의 손님 글 = 'Notes: ' 조각.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let lastHtml = '';
vi.mock('puppeteer-core', () => ({
  default: { launch: vi.fn(async () => ({
    newPage: async () => ({ setContent: async (h: string) => { lastHtml = h; }, pdf: async () => Buffer.from('%PDF'), evaluateHandle: async () => null }),
    close: async () => {},
  })) },
}));
vi.mock('@sparticuz/chromium', () => ({ default: { args: [], executablePath: async () => '/x', headless: true } }));

let myDocs: Array<{ id: string; data: () => any }> = [];
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, uid: 'u1', email: 'guest@example.com', emailVerified: true }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => {
  const q: any = { where: () => q, orderBy: () => q, limit: () => q, get: async () => ({ docs: myDocs, empty: !myDocs.length, size: myDocs.length, forEach: (f: any) => myDocs.forEach(f) }) };
  return { initAdminDb: () => ({ collection: () => ({ ...q, doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }) }) }), getAll: async () => [] }) };
});

const { RECONCILIATION_NOTICE, ESTIMATE_RECONCILE_TOLERANCE_PCT, ESTIMATE_CONSENT_TEXT } = await import('../../api/_shared/estimate-consent.js');
const { buildDefaultConfirmationEmail } = await import('../../api/_send-email.js');
const { memoHasCustomerRequest } = await import('../../api/_shared/booking-details.js');
const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
const { escapeHtml } = await import('../../api/_shared/escape.js');

const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
// 운영자 승인 문구 (2026-12-14 마케팅 재검토 뒤 "새 문구") — 바꾸려면 운영자 승인부터.
const REQUEST_LINE = {
  en: "We've received your add-ons and requests. If anything needs checking, we'll contact you before your tour. If you need a firm answer on a request, please reply to this email.",
  ko: '선택하신 옵션과 요청 사항을 받았습니다. 확인이 필요하면 투어 전에 연락드립니다. 확답이 꼭 필요한 요청은 이 메일에 답장해 주세요.',
  ja: 'ご選択のオプションとご要望を承りました。確認が必要な場合は、ツアー前にご連絡いたします。確実なお返事が必要なご要望は、このメールにご返信ください。',
  zh: '我们已收到您选择的附加项目和要求。如需确认，我们会在行程开始前与您联系。如某项要求需要我们明确答复，请直接回复此邮件。',
};
const ANY_REQUEST_LINE = Object.values(REQUEST_LINE);

const BOOKING = {
  bookingRef: 'CT-20261230-101', transactionId: 'ORDER-EST-1', customerName: 'Mina Park', customerEmail: 'guest@example.com',
  product: 'charter_custom_estimate', tourDate: '2026-12-30', pickupTime: '09:00', pickupLocation: 'Lotte Hotel Seoul',
  dropoffLocation: 'Gangneung Station', paxCount: 3, vehicleType: 'Hyundai Staria', amountUSD: '378.00', amountKRW: 520000,
  memo: '', airport: null, requiresReconciliation: true,
};
const TOUR_MEMO = (rest: string) => `Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Phone: +82 10 0000 0000 | Pickup: Lotte Hotel Seoul | Messenger: WhatsApp | ${rest} | Terms agreed: yes | Marketing: no | Child under 14: no`;
const mail = (memo: string, lang: (typeof LANGS)[number] = 'en', extra: Record<string, unknown> = {}) => {
  const m = buildDefaultConfirmationEmail({ ...BOOKING, memo, ...extra }, null, null, lang, true);
  return m.html + '\n' + m.text;
};

describe('1. 정산 안내 글 한 곳 (운영자 확정 규칙 2026-12-14)', () => {
  it.each(LANGS)('%s: 제목·글이 있고 정책 값(±%%)을 담고, 이모지·느낌표가 없다', (lang) => {
    const { title, body } = RECONCILIATION_NOTICE[lang];
    expect(title).toContain(`${ESTIMATE_RECONCILE_TOLERANCE_PCT}%`);
    expect(body).toContain(`${ESTIMATE_RECONCILE_TOLERANCE_PCT}%`);
    expect(title + body).not.toMatch(/[!！]|\p{Extended_Pictographic}/u);
  });
  it('"넘게"(초과) — "이상"(10% 딱 맞아도 포함)으로 읽히는 말이 없다', () => {
    expect(RECONCILIATION_NOTICE.en.body).toContain(`more than ${ESTIMATE_RECONCILE_TOLERANCE_PCT}%`);
    expect(RECONCILIATION_NOTICE.ko.body).toContain(`${ESTIMATE_RECONCILE_TOLERANCE_PCT}% 넘게`);
    expect(RECONCILIATION_NOTICE.ja.body).toContain(`${ESTIMATE_RECONCILE_TOLERANCE_PCT}%を超えて`);
    expect(RECONCILIATION_NOTICE.zh.body).toContain(`超过${ESTIMATE_RECONCILE_TOLERANCE_PCT}%`);
    expect(RECONCILIATION_NOTICE.ko.body + RECONCILIATION_NOTICE.ja.body + RECONCILIATION_NOTICE.zh.body).not.toMatch(/이상|以上/);
  });
  it.each(LANGS)('%s: 결제 뒤 안내의 규칙 문장 = 결제 전 동의 글(첫 문장 뺀 나머지)과 글자까지 같다', (lang) => {
    const rule = ESTIMATE_CONSENT_TEXT[lang].replace(/^[^。.]+[。.]\s?/u, '');
    expect(rule.length).toBeGreaterThan(40);
    expect(RECONCILIATION_NOTICE[lang].body.endsWith(rule)).toBe(true);
  });
  it('거리·운행 시간 둘 다 이내면 그대로, 하나라도 넘으면 운행 뒤 1영업일 안에 정산 — 4개 언어 같은 규칙', () => {
    const P = ESTIMATE_RECONCILE_TOLERANCE_PCT;
    expect(RECONCILIATION_NOTICE.en.body).toMatch(new RegExp(`distance and driving time are both within ${P}%[\\s\\S]*either differs by more than ${P}%[\\s\\S]*1 business day after the trip`));
    expect(RECONCILIATION_NOTICE.ko.body).toMatch(new RegExp(`거리와 운행 시간이 모두 추정의 ${P}% 이내[\\s\\S]*어느 하나라도 ${P}% 넘게[\\s\\S]*운행이 끝난 뒤 1영업일`));
    expect(RECONCILIATION_NOTICE.ja.body).toMatch(new RegExp(`距離と運行時間がどちらも概算の${P}%以内[\\s\\S]*どちらか一方でも${P}%を超えて[\\s\\S]*運行終了後1営業日`));
    expect(RECONCILIATION_NOTICE.zh.body).toMatch(new RegExp(`距离和行驶时间均在预估的${P}%以内[\\s\\S]*任何一项相差超过${P}%[\\s\\S]*行程结束后1个工作日`));
  });
  it.each(LANGS)('PDF 바우처 = 손님 언어(%s) 글 하나 — 번역 안내 문장은 영어일 때만', async (lang) => {
    lastHtml = '';
    await generateVoucherPDF({ ...BOOKING, product: undefined, productType: 'charter_custom_estimate', language: lang });
    for (const l of LANGS) {
      expect(lastHtml.includes(escapeHtml(RECONCILIATION_NOTICE[l].title)), l).toBe(l === lang);
      expect(lastHtml.includes(escapeHtml(RECONCILIATION_NOTICE[l].body)), l).toBe(l === lang);
    }
    expect(lastHtml.includes('See your confirmation email for KO/JA/ZH translations.')).toBe(lang === 'en');
  });
});

describe('2. 확인 메일 "요청 받음" 한 줄 (운영자 결정 A: 옵션·한복·요청 글)', () => {
  it.each(LANGS)('%s: 요청사항 글이 있으면 메일 언어의 줄 하나, 손님 글은 HTML·글자판 어디에도 없다', (lang) => {
    const out = mail('Notes: Child seat for a 4-year-old <b>please</b> +82 10 1234 5678', lang);
    expect(out.split(REQUEST_LINE[lang]).length - 1).toBe(2); // HTML 1 + 글자판 1
    for (const leak of ['Child seat', '<b>please', '&lt;b&gt;', '1234 5678']) expect(out).not.toContain(leak);
  });
  it('추가 옵션 1개 이상·한복 1명 이상도 요청 — 투어 예약창 memo', () => {
    expect(mail(TOUR_MEMO('Add-ons: japanese_driver | Hanbok: 0 pax | Notes: '))).toContain(REQUEST_LINE.en);
    expect(mail(TOUR_MEMO('Add-ons: none | Hanbok: 2 pax | Notes: '))).toContain(REQUEST_LINE.en);
    expect(mail(TOUR_MEMO('Add-ons: none | Hanbok: 0 pax | Notes: Vegetarian lunch'))).toContain(REQUEST_LINE.en);
  });
  it('요청 없음 = 줄 없음: 빈 Notes·빈말(none/없음/なし/无)·기사 언어만 있는 투어 memo·운영자 머리 없는 memo', () => {
    for (const memo of ['', 'Notes: ', 'Notes: none', 'Notes: N/A.', 'Notes: 없음', 'Notes: 特になし', 'Notes: 无',
      'Notes: No special requests.', 'Notes: No  special   requests', 'Notes: 요청 없음', 'Notes: 요청없음', 'Notes: 特にありません', 'Notes: 没有特别要求',
      TOUR_MEMO('Add-ons: None | Hanbok: 0 pax | Notes: '),
      TOUR_MEMO('Add-ons: none | Hanbok: 0 pax | Notes: '), TOUR_MEMO('Add-ons: none | Hanbok: 0 pax | Notes: none'),
      'VIP 손님, 공항 마중 요청', 'Inline booking from plan p1 — Plan | Time: 09:00 | Driver lang: KO']) {
      const out = mail(memo);
      for (const line of ANY_REQUEST_LINE) expect(out, memo).not.toContain(line);
    }
  });
  it('차·기사 없는 상품(AI 플래너)은 줄 없음, 집합 장소 상품(나이트투어)은 줄 있음', () => {
    expect(mail('Notes: hi', 'en', { product: 'ai_planner_full', requiresReconciliation: false })).not.toContain(REQUEST_LINE.en);
    expect(mail('Notes: hi', 'en', { product: 'tour_seoul_night', requiresReconciliation: false })).toContain(REQUEST_LINE.en);
  });
  it('memoHasCustomerRequest 는 참/거짓만 돌려준다(글을 돌려주지 않음)', () => {
    expect(memoHasCustomerRequest('Notes: call me')).toBe(true);
    expect(memoHasCustomerRequest('Notes: ')).toBe(false);
    expect(memoHasCustomerRequest(undefined)).toBe(false);
    expect(memoHasCustomerRequest({ toString: () => 'Notes: x' })).toBe(false);
  });
});

describe('3. 마이페이지 API 정산 표식', () => {
  const doc = (id: string, d: Record<string, unknown>) => ({ id, data: () => ({ bookingRef: id, orderID: id, status: 'CONFIRMED', tourDate: '2026-12-30', createdAt: '2026-12-14T10:00:00.000Z', userEmail: 'guest@example.com', ...d }) });
  it('추정가 상품·문서 표식 = 참, 일반 상품·취소된 추정가 = 거짓', async () => {
    myDocs = [
      doc('A', { productType: 'charter_custom_estimate' }),
      doc('B', { productType: 'charter_seoul_city', requiresReconciliation: true }),
      doc('C', { productType: 'charter_seoul_city' }),
      doc('D', { productType: 'charter_custom_estimate', status: 'CANCELED' }),
    ];
    const handler = (await import('../../api/my-bookings.js')).default;
    let body: any = null;
    const res: any = { setHeader: () => res, writeHead: () => res, status: () => res, json: (b: any) => { body = b; return res; }, end: (s: any) => { if (typeof s === 'string') body = JSON.parse(s); return res; } };
    await handler({ method: 'GET', query: { tier: 'Bronze' }, headers: { authorization: 'Bearer x', origin: 'http://localhost' } } as any, res);
    const flag = Object.fromEntries(body.data.bookings.map((b: any) => [b.id, b.requiresReconciliation]));
    expect(flag).toEqual({ A: true, B: true, C: false, D: false });
  });

  it('게스트 예약 관리(/booking/manage) API 도 같은 판정을 쓴다', async () => {
    const { bookingShowsReconciliation } = await import('../../api/_shared/pricing.js');
    expect(bookingShowsReconciliation({ status: 'CONFIRMED', productType: 'charter-custom-estimate' })).toBe(true);
    expect(bookingShowsReconciliation({ status: 'CANCELED', requiresReconciliation: true })).toBe(false);
    expect(bookingShowsReconciliation({ status: 'REFUNDED', productType: 'charter_custom_estimate' })).toBe(false);
    expect(bookingShowsReconciliation({ status: 'REFUNDED', requiresReconciliation: true })).toBe(false);
    expect(bookingShowsReconciliation({ status: 'COMPLETED', productType: 'charter_custom_estimate' })).toBe(true);
    expect(bookingShowsReconciliation(null)).toBe(false);
    const src = readFileSync(resolve(__dirname, '../../api/booking-manage.js'), 'utf8');
    expect(src).toContain('requiresReconciliation: bookingShowsReconciliation(booking),');
  });
});

describe('4. 새 /charter 마법사 memo', () => {
  it("손님 요청 글은 'Notes: ' 조각으로 간다(옛 /charter·장바구니와 같은 꼴)", () => {
    const src = readFileSync(resolve(__dirname, '../../src/pages/CharterNewPage.tsx'), 'utf8');
    expect(src).toContain("const bookingMemo = [charterAddOnMemo(state.options), charterGuestMemo(state), charterStopsMemo(state), state.notes ? `Notes: ${state.notes}` : '', guardianMemoLine(consent.guardian)].filter(Boolean).join(' | ');");
  });
});
