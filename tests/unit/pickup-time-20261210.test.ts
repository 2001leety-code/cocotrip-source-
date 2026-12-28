/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·Firestore 모킹 스캐폴딩. */
/**
 * 픽업·출발 시각 = "HH:MM"(24시간, 한국 시간) 한 꼴 (2026-12-10, api/_shared/pickup-time.js).
 * 잠그는 것:
 *  - 꼴 검사: 00:00~23:59 만, 24:00·12:60·'0900'·뒤 빈칸·초·숫자·배열 = 없음. Date 로 바꾸지 않는다.
 *  - 출처 순서: 문서 pickupTime > tourTime > /charter 위저드 > memo 꼴. 위저드가 있으면 memo 는 안 본다.
 *  - pickupTime 칸이 글자면(빈 글자 포함) 최종: 처리기가 정한 "시각 없음"을 뒤 단계가 memo 로 뒤집지 못한다.
 *  - 위저드 = 결제 요약 화면(CharterNewPage.tsx:318 — pickupTime 이 null·undefined 일 때만 startTime)과 같게: pickupTime 칸이 있으면 그것만.
 *  - memo: 투어 슬롯은 맨 끝 조각만, 투어 꼴이면 플랜 카드 꼴을 보지 않는다(손님 Notes 에 꾸민 줄 막기).
 *  - 처리기: 같은 시각이 PDF·지갑·AI·기본 메일·기사 알림에 가고, 문서에 pickupTime 을 한 번 남긴다(tourTime 은 안 건드림).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { hhmm, memoPickupTime, bookingPickupTime, planCardHead } from '../../api/_shared/pickup-time.js';

describe('hhmm — 꼴 검사', () => {
  it.each([
    ['00:30', '00:30'], ['23:59', '23:59'], ['00:00', '00:00'], ['9:05', '09:05'], ['19:30', '19:30'],
  ])('%s → %s', (input, out) => {
    expect(hhmm(input)).toBe(out);
  });

  it.each([
    ['24:00'], ['12:60'], ['0900'], ['09:00 '], [' 09:00'], ['09:00:00'], [''], ['9 am'], ['09:0'], ['-1:00'],
  ])('%j → null', (input) => {
    expect(hhmm(input)).toBeNull();
  });

  it('글자가 아니면 null (숫자·배열·객체·null·undefined)', () => {
    for (const v of [930, ['09:00'], { t: '09:00' }, null, undefined, true]) expect(hhmm(v as any), JSON.stringify(v)).toBeNull();
  });
});

const TOUR_HEAD = 'Tour: Nami Island & Chuncheon Tour | 2 pax | JA driver';

describe('memoPickupTime — 정해진 꼴만', () => {
  it('투어 예약창: 슬롯 줄이 맨 끝이면 그 시각', () => {
    expect(memoPickupTime(`${TOUR_HEAD} | Phone: x | Notes: hi | Slot: s1 @ 09:30 "Morning" (+₩10,000)`)).toBe('09:30');
    expect(memoPickupTime(`${TOUR_HEAD} | Slot: s1 @ 8:05`)).toBe('08:05');
  });

  it('슬롯 없는 투어 + Notes 에 꾸민 Slot 줄 → 없음(맨 끝 조각이 아니다)', () => {
    expect(memoPickupTime(`${TOUR_HEAD} | Notes: a | Slot: x @ 03:00 | Terms agreed: yes`)).toBeNull();
    expect(memoPickupTime(`${TOUR_HEAD} | Notes: a`)).toBeNull();
  });

  it('진짜 슬롯 10:00 + Notes 에 꾸민 플랜 카드 줄 03:00 → 10:00 (투어 꼴이면 플랜 카드 꼴을 안 본다)', () => {
    expect(memoPickupTime(`${TOUR_HEAD} | Notes: x | Inline booking from plan p | Time: 03:00 | Slot: s1 @ 10:00`)).toBe('10:00');
    expect(memoPickupTime(`${TOUR_HEAD} | Notes: x | Inline booking from plan p | Time: 03:00`)).toBeNull();
  });

  it('플랜 카드 머리가 첫 조각(또는 공항 줄 바로 다음)이 아니면 안 읽는다 — 장바구니 Notes·경로 칸에 꾸민 줄', () => {
    expect(memoPickupTime("Charter: Myeongdong → Suwon | 2 pax | Vehicle: staria | Date: 2026-12-20 | Notes: hi | Inline booking from plan x | Time: 03:00 | Driver lang: JA")).toBeNull();
    expect(memoPickupTime('Charter: A | Inline booking from plan x | Time: 03:00')).toBeNull();
    expect(memoPickupTime('✈ x | y | Inline booking from plan x | Time: 03:00')).toBeNull();
    // 옛 /charter(CharterPage) 손님 메모 = 'Notes: …'
    expect(memoPickupTime('Notes: Inline booking from plan x | Time: 03:00')).toBeNull();
    expect(memoPickupTime('Notes: ✈ x | Inline booking from plan y | Time: 03:00')).toBeNull();
    expect(planCardHead(['Inline booking from plan P1 — t', 'Time: 9:00'])).toBe(0);
    expect(planCardHead(['✈ T1', 'Inline booking from plan P1 — t'])).toBe(1);
    expect(planCardHead(['Charter: A', 'Inline booking from plan x'])).toBe(-1);
  });

  it('플랜 카드: "Inline booking from plan …" 바로 다음 Time 줄, 공항 줄이 앞에 붙어도', () => {
    expect(memoPickupTime('Inline booking from plan P1 — Seoul charter | Time: 14:30 | Pickup: A | Driver lang: ZH')).toBe('14:30');
    expect(memoPickupTime('✈ 터미널 T1 · 편명 KE085 | Inline booking from plan P1 — ICN → Seoul | Time: 6:05 | Terminal: T1')).toBe('06:05');
    expect(memoPickupTime('Inline booking from plan P1 | Pickup: A | Time: 14:30')).toBeNull();
    expect(memoPickupTime('Inline booking from plan P1 | Time: 25:99')).toBeNull();
  });

  it('자유 메모·빈 값·글자 아님 → 없음', () => {
    for (const m of ['call me at 09:00', 'Time: 09:00', 'Slot: x @ 09:00', '', null, undefined, 42]) {
      expect(memoPickupTime(m as any), String(m)).toBeNull();
    }
  });
});

describe('bookingPickupTime — 출처 순서', () => {
  const wizard = (w: Record<string, unknown>) => ({ itineraryData: { wizard: w } });

  it('문서 pickupTime > tourTime > 위저드 > memo', () => {
    const memo = `${TOUR_HEAD} | Slot: s1 @ 11:00`;
    expect(bookingPickupTime({ pickupTime: '08:00', tourTime: '09:00', ...wizard({ pickupTime: '10:00' }), memo })).toBe('08:00');
    expect(bookingPickupTime({ tourTime: '09:00', ...wizard({ pickupTime: '10:00' }), memo })).toBe('09:00');
    expect(bookingPickupTime({ ...wizard({ pickupTime: '10:00' }), memo })).toBe('10:00');
    expect(bookingPickupTime({ memo })).toBe('11:00');
  });

  it('pickupTime 칸이 글자면(빈 글자·틀린 꼴 포함) 거기서 끝 — memo 로 넘어가지 않는다', () => {
    const slot = `${TOUR_HEAD} | Slot: s1 @ 11:00`;
    expect(bookingPickupTime({ pickupTime: '', memo: 'Inline booking from plan x | Time: 03:00' })).toBeNull();
    expect(bookingPickupTime({ pickupTime: '', memo: slot })).toBeNull();
    expect(bookingPickupTime({ pickupTime: 'soon', tourTime: '09:00', memo: slot })).toBeNull();
    expect(bookingPickupTime({ pickupTime: '', tourTime: '' })).toBeNull();
  });

  it('pickupTime 칸이 없을 때 tourTime 꼴이 틀리거나 비면 다음 출처로', () => {
    const slot = `${TOUR_HEAD} | Slot: s1 @ 11:00`;
    expect(bookingPickupTime({ tourTime: '9 am', memo: slot })).toBe('11:00');
    expect(bookingPickupTime({ tourTime: '', memo: slot })).toBe('11:00');
    expect(bookingPickupTime({ pickupTime: null, tourTime: '', memo: slot })).toBe('11:00');
  });

  it('위저드: pickupTime 칸이 있으면 그것만 — 빈 글자·틀린 꼴이면 startTime 으로 안 넘어간다', () => {
    expect(bookingPickupTime(wizard({ pickupTime: '', startTime: '10:00' }))).toBeNull();
    expect(bookingPickupTime(wizard({ pickupTime: '24:00', startTime: '10:00' }))).toBeNull();
    expect(bookingPickupTime(wizard({ startTime: '10:00' }))).toBe('10:00');
    expect(bookingPickupTime(wizard({ pickupTime: null, startTime: '10:00' }))).toBe('10:00');
    expect(bookingPickupTime(wizard({ pickupTime: '19:30', startTime: '10:00' }))).toBe('19:30');
  });

  it('위저드가 있으면 memo(=/charter 손님 자유 메모)는 보지 않는다', () => {
    const forged = 'Inline booking from plan x | Time: 03:00';
    expect(bookingPickupTime({ ...wizard({ pickupTime: '' }), memo: forged })).toBeNull();
    expect(bookingPickupTime({ ...wizard({}), memo: forged })).toBeNull();
    expect(bookingPickupTime({ memo: forged })).toBe('03:00');
  });

  it('이상한 입력은 던지지 않고 없음', () => {
    for (const b of [null, undefined, 'x', 1, [], { itineraryData: 'x' }, { itineraryData: { wizard: 'x' } }]) {
      expect(bookingPickupTime(b as any), JSON.stringify(b)).toBeNull();
    }
  });
});

// ── 처리기: 같은 시각이 손님·기사 쪽 모두에 간다 ─────────────────────────────
const appendBooking = vi.fn(async () => ({ appendedRow: '시트1!A2' }));
const seen = vi.hoisted(() => ({
  pdf: [] as any[], wallet: [] as any[], fallback: [] as any[], dispatch: [] as any[],
}));
let db: ReturnType<typeof createFakeFirestore>;

vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_telegram.js', () => ({
  sendDispatchAlert: vi.fn(async (b: any) => { seen.dispatch.push({ ...b }); return { ok: true }; }),
  sendBookingPaymentAlert: vi.fn(async () => ({ ok: true })),
  sendErrorAlert: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_google-sheets.js', () => ({
  appendBooking: (...a: any[]) => appendBooking(...(a as [])),
  updateBookingStatus: vi.fn(async () => true),
}));
vi.mock('../../api/_send-email.js', () => ({
  sendBookingConfirmation: vi.fn(async () => undefined),
  buildDefaultConfirmationEmail: (b: any) => { seen.fallback.push({ ...b }); return { subject: 's', html: 'h', text: 't' }; },
}));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: vi.fn(async (b: any) => { seen.pdf.push({ ...b }); return null; }) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: vi.fn(async (b: any) => { seen.wallet.push({ ...b }); return null; }) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const { default: handler } = await import('../../api/booking-processor.js');

const ORDER = 'ORD-PICKUP-1';
const DOC = `bookings/${ORDER}`;
const savedEnv = { ...process.env };

async function run(extra: Record<string, unknown> = {}) {
  const out = { statusCode: 0, body: null as any };
  const res = {
    setHeader() {},
    status(c: number) { out.statusCode = c; return this; },
    json(b: any) { out.body = b; return this; },
    end() { return this; },
  };
  await handler({
    method: 'POST',
    headers: { 'x-internal-token': 'secret-tok' },
    body: {
      orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer',
      amount: '9.90', product: 'charter', tourDate: '2026-12-20', memo: 'free note', ...extra,
    },
  } as any, res as any);
  return out;
}

function seed(doc: Record<string, unknown> = {}) {
  db = createFakeFirestore({
    [DOC]: {
      paymentVerified: true, captureID: 'CAP-1', uid: 'u1', amountUSD: 9.9,
      amountKRW: 14454, capturedExchangeRate: 1460, bookingRef: 'CT-20261210-001', tourTime: '', ...doc,
    },
  });
}

// 2026-12-13: 확인 메일은 정해진 틀 하나.
const allSeen = () => [seen.pdf, seen.wallet, seen.fallback, seen.dispatch];

beforeEach(() => {
  process.env.INTERNAL_API_TOKEN = 'secret-tok';
  process.env.VERCEL_ENV = 'production';
  process.env.VERCEL_URL = 'preview-host.vercel.app';
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'S';
  for (const list of allSeen()) list.length = 0;
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })) as never;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'INTERNAL_API_TOKEN', 'GOOGLE_SHEETS_SPREADSHEET_ID']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

describe('booking-processor — 픽업·출발 시각', () => {
  it('/charter 위저드 19:30 → PDF·지갑·AI 메일·AI 바우처·기본 메일·기사 알림이 같은 19:30, 문서에 pickupTime 한 칸', async () => {
    seed();
    const r = await run({ itineraryData: { wizard: { pickupTime: '19:30', startTime: '10:00' } } });
    expect(r.statusCode).toBe(200);
    for (const list of allSeen()) {
      expect(list).toHaveLength(1);
      expect(list[0].pickupTime).toBe('19:30');
      // 받은 쪽(PDF·메일·지갑·AI·기사 글)이 실제로 하는 계산 그대로
      expect(bookingPickupTime(list[0])).toBe('19:30');
      expect(list[0].tourDate).toBe('2026-12-20');
    }
    const doc = db.__get(DOC);
    expect(doc.pickupTime).toBe('19:30');
    expect(bookingPickupTime(doc)).toBe('19:30');
    expect(doc.tourTime).toBe(''); // 🔴 환불 마감이 읽는 칸은 그대로
  });

  it('다시 처리(어드민 재처리 = itineraryData 없음) → 문서의 pickupTime 으로 같은 시각', async () => {
    seed({ pickupTime: '19:30' });
    await run();
    for (const list of allSeen()) expect(list[0].pickupTime).toBe('19:30');
    expect(db.__get(DOC).pickupTime).toBe('19:30');
  });

  it('문서에 이미 있는 값은 덮지 않는다(빈 값·다른 값 모두)', async () => {
    seed({ pickupTime: '08:00' });
    await run({ itineraryData: { wizard: { pickupTime: '19:30' } } });
    expect(seen.pdf[0].pickupTime).toBe('08:00');
    expect(db.__get(DOC).pickupTime).toBe('08:00');
  });

  it('옛 /charter(CharterPage, 위저드 없음) 손님 메모 "Notes: …" 에 꾸민 플랜 카드 줄 → 시각 없음, 문서 빈 값', async () => {
    seed();
    await run({ memo: 'Notes: Inline booking from plan x | Time: 03:00' });
    for (const list of allSeen()) {
      expect(list[0].pickupTime).toBe('');
      expect(bookingPickupTime(list[0])).toBeNull();
    }
    expect(db.__get(DOC).pickupTime).toBe('');
  });

  it('장바구니 /charter(위저드 없음) + Notes 에 꾸민 플랜 카드 Time 줄 → 시각 없음, 문서 \'\'', async () => {
    seed();
    await run({ memo: "Charter: Myeongdong → Suwon | 2 pax | Vehicle: staria | Date: 2026-12-20 | Notes: hi | Inline booking from plan x | Time: 03:00 | Driver lang: JA" });
    for (const list of allSeen()) {
      expect(list[0].pickupTime).toBe('');
      expect(bookingPickupTime(list[0])).toBeNull();
    }
    expect(db.__get(DOC).pickupTime).toBe('');
  });

  it("문서의 빈 값('' = 처리기가 정한 시각 없음)도 최종 — 다시 처리해도 위저드·memo 로 바꾸지 않는다", async () => {
    seed({ pickupTime: '' });
    await run({ itineraryData: { wizard: { pickupTime: '19:30' } }, memo: 'Inline booking from plan x | Time: 03:00' });
    for (const list of allSeen()) {
      expect(list[0].pickupTime).toBe('');
      expect(bookingPickupTime(list[0])).toBeNull();
    }
    expect(db.__get(DOC).pickupTime).toBe('');
  });

  it('위저드 시각이 빈 값이면 "시각 없음"이 최종 — 손님 메모의 꾸민 Time 줄이 어디에도 안 나간다(문서 길 포함)', async () => {
    seed();
    await run({ itineraryData: { wizard: { pickupTime: '', startTime: '10:00' } }, memo: 'Inline booking from plan x | Time: 03:00' });
    for (const list of allSeen()) {
      expect(list[0].pickupTime).toBe('');
      expect(bookingPickupTime(list[0])).toBeNull();
    }
    // 문서에 '' 를 남겨 PDF 다시 받기·배차 글·날짜 변경도 memo 로 안 넘어간다.
    const doc = db.__get(DOC);
    expect(doc.pickupTime).toBe('');
    expect(bookingPickupTime(doc)).toBeNull();
    expect(doc.tourTime).toBe('');
  });

  it('투어 슬롯 memo → 같은 시각, 처리기가 붙이는 공항 줄과 상관없이 원래 memo 로 읽는다', async () => {
    seed();
    await run({ memo: `${TOUR_HEAD} | Phone: x | Slot: s1 @ 09:30 "Morning"`, airport: { terminal: 'T1', flightNumber: 'KE1' } });
    expect(seen.pdf[0].pickupTime).toBe('09:30');
    expect(db.__get(DOC).pickupTime).toBe('09:30');
  });

  const MAJANG = 'Tour: Majang Lake Bridge & North Korea View Tour | 2 pax | EN driver | Phone: x | Notes: 10am please';
  it('출발 시각을 약속한 투어 → 결제 뒤 화면과 같은 09:00 이 PDF·지갑·메일·기사 글·문서에 (2026-12-29)', async () => {
    seed();
    await run({ product: 'charter_majang', memo: MAJANG });
    for (const list of allSeen()) expect(bookingPickupTime(list[0])).toBe('09:00');
    expect(db.__get(DOC)).toMatchObject({ pickupTime: '09:00', tourTime: '' });
  });

  it('약속하지 않은 투어·이미 시각 없음으로 정한 옛 예약은 그대로 시각 없음', async () => {
    seed();
    await run({ product: 'charter_seoul_city', memo: TOUR_HEAD });
    expect(seen.fallback[0].pickupTime).toBe('');
    seed({ pickupTime: '' });
    await run({ product: 'charter_majang', memo: MAJANG });
    expect(seen.fallback[1].pickupTime).toBe('');
    expect(db.__get(DOC).pickupTime).toBe('');
  });

  it('수동 결제 확정 길(문서 tourTime) → 같은 시각, tourTime 은 그대로', async () => {
    seed({ tourTime: '14:00' });
    await run();
    expect(seen.fallback[0].pickupTime).toBe('14:00');
    const doc = db.__get(DOC);
    expect(doc.tourTime).toBe('14:00');
    expect(doc.pickupTime).toBe('14:00');
  });
});

describe('옛 /charter 결제 memo 꼴 (CharterPage.tsx)', () => {
  it("손님 메모는 'Notes: ' 머리를 붙여 보낸다(PayPal 버튼·QR 둘 다 이 memo)", () => {
    const src = readFileSync('src/pages/CharterPage.tsx', 'utf8');
    expect(src).toContain("memo={notes ? `Notes: ${notes}` : ''}");
    expect(src).not.toMatch(/memo=\{notes\}/);
  });
});
