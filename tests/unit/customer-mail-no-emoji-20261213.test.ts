/* eslint-disable @typescript-eslint/no-explicit-any -- 메일 빌더(.js) 가짜 입력·nodemailer 가짜. */
/**
 * 손님에게 가는 메일·일정 PDF 에 이모지 0 (2026-12-13, PR 2).
 *
 * 잠그는 것: 손님 메일 제목·HTML·글자판 + 서버 일정 PDF HTML 에 그림 이모지·국기·키캡·FE0F 가 없고,
 *   이모지를 지운 자리에 빈칸 찌꺼기(제목 앞뒤 빈칸·줄 끝 빈칸·제목 태그 안 빈칸)가 남지 않는다.
 * 빈 통과 막기: 메일마다 제목 길이 > 0 · HTML > 200자, 일정 PDF 는 이모지가 있던 9줄이 실제로 그려졌는지 표식 글자로 같이 본다.
 * 운영자 알림(텔레그램)·주석은 대상이 아니다. 견본 입력에는 이모지를 넣지 않는다(손님이 쓴 글 속 이모지는 이 시험 대상 아님).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const sendMailSpy = vi.hoisted(() => vi.fn(async (_opts: any) => ({ messageId: 'm1' })));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: (opts: any) => sendMailSpy(opts) }) } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: vi.fn() }));
vi.mock('../../api/_google-sheets.js', () => ({ sheetsCredentials: vi.fn(() => null) }));

const { buildReviewEmail } = await import('../../api/_crons/review-request.js');
const { buildReminderEmail } = await import('../../api/_crons/refund-reminder.js');
const { buildManualPaymentEmail } = await import('../../api/_shared/manual-payment-emails.js');
const { buildMoodReceiptEmail, buildMoodSettlementReceiptEmail } = await import('../../api/_shared/mood-receipt.js');
const { sendNotificationEmail } = await import('../../api/_ai_core/emailNotifier.js');
const { buildPlanHtml } = await import('../../api/pdf/generate.js');
const { pdfLabels } = await import('../../api/_shared/pdf-sections.js');
const { buildManageLinkEmail } = await import('../../api/_shared/booking-manage-link-emails.js');
const { buildBookingChangeEmail } = await import('../../api/_shared/booking-change-emails.js');
const { buildRecoveryEmail } = await import('../../api/_crons/preview-lead-recovery.js');

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u20E3\uFE0F\u200D]/u;
const EMOJI_ALL = new RegExp(EMOJI.source, 'gu');
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;

type Mail = { subject?: string; html?: string; text?: string };

/** 걸린 이모지를 "어느 칸 · U+코드 · 자리 · 앞뒤 글자" 로 적는다. */
function emojiHits(field: string, value: string | undefined): string[] {
  const s = String(value || '');
  return [...s.matchAll(EMOJI_ALL)].map((m) => {
    const i = m.index || 0;
    return `${field} U+${(m[0].codePointAt(0) || 0).toString(16).toUpperCase()} @${i}: ${JSON.stringify(s.slice(Math.max(0, i - 24), i + 12))}`;
  });
}

/** 이모지를 지운 자리에 남는 빈칸 찌꺼기. */
function spaceLeftovers(mail: Mail): string[] {
  const out: string[] = [];
  const { subject, html, text } = mail;
  if (subject !== undefined && (subject !== subject.trim() || /\s{2,}/.test(subject))) out.push(`subject 앞뒤/겹친 빈칸: ${JSON.stringify(subject)}`);
  if (text && /[ \t]+$/m.test(text)) out.push(`text 줄 끝 빈칸: ${JSON.stringify(text.match(/^.*[ \t]+$/m)?.[0])}`);
  // 첫 줄 앞 빈칸만 본다(MOOD 예약 확정 글자판은 예전부터 끝에 줄바꿈이 하나 있다 — 이모지와 무관).
  if (text && /^[ \t]/.test(text)) out.push('text 첫 줄 앞 빈칸');
  if (html && /<h[1-3][^>]*>[ \t]|[ \t]<\/h[1-3]>/.test(html)) out.push(`html 제목 태그 안 빈칸: ${JSON.stringify(html.match(/.{0,30}(<h[1-3][^>]*>[ \t]|[ \t]<\/h[1-3]>).{0,20}/)?.[0])}`);
  if (html && /<strong>[ \t]/.test(html)) out.push(`html <strong> 바로 뒤 빈칸: ${JSON.stringify(html.match(/.{0,30}<strong>[ \t].{0,20}/)?.[0])}`);
  return out;
}

function checkMail(mail: Mail, opts: { text?: boolean } = {}): void {
  // 빈 통과 막기
  expect((mail.subject || '').length, 'subject 가 비었다').toBeGreaterThan(0);
  expect((mail.html || '').length, 'html 이 200자 이하').toBeGreaterThan(200);
  if (opts.text !== false) expect((mail.text || '').length, 'text 가 비었다').toBeGreaterThan(0);
  // 이모지 0
  const hits = [...emojiHits('subject', mail.subject), ...emojiHits('html', mail.html), ...emojiHits('text', mail.text)];
  expect(hits, `이모지 ${hits.length}곳`).toEqual([]);
  // 빈칸 찌꺼기 0
  expect(spaceLeftovers(mail)).toEqual([]);
}

// ── 견본 입력 (이모지 없음) ────────────────────────────────────────────────────
const CUSTOMER = { bookingRef: 'CT-20261213-001', customerName: 'Alex Kim', payerName: 'Alex Kim', tourDate: '2026-12-20', pickupLocation: 'Hotel Lobby', paxCount: 2 };
const MANUAL_BOOKING = { ...CUSTOMER, productType: 'tour_seoul_night', priceKRW: 150000, amountKRW: 150000, amountUSD: '110.00' };
const MOOD_BOOKING = { bookingId: 'BK1', clientName: 'Mood Client', date: '2026-12-20', startTime: '10:00', durationHours: 8, serviceType: 'vehicle', ratePerHour: 33000, amountKRW: 264000, newBalance: 500000 };
const MOOD_AIRPORT = { ...MOOD_BOOKING, bookingId: 'BK2', durationHours: 0, serviceType: 'airport', amountKRW: 80000 };
const MOOD_SETTLE = {
  clientName: 'Mood Client', bookingId: 'BK1', date: '2026-12-20', startTime: '10:00', serviceType: 'vehicle',
  bookedHours: 8, actualHours: 10, bookedKm: 30, actualKm: 52, ratePerHour: 33000, baseKRW: 330000,
  distanceSurchargeKRW: 13200, tollKRW: 4500, bookedAmountKRW: 264000, finalAmountKRW: 347700, adjustmentKRW: 83700,
  newBalance: 500000, routeRecomputed: true, waypointCount: 2,
};
const MANAGE_ARGS = { bookingRef: 'CT-20261213-001', label: 'Seoul Night Tour', tourDate: '2026-12-20', manageUrl: 'https://cocotripkr.com/booking/manage#t=abc' };
const CHANGE_ARGS = { bookingRef: 'CT-20261213-001', label: 'Seoul Night Tour', oldDate: '2026-12-20', newDate: '2026-12-22', pickupLocation: 'Hotel Lobby', paxCount: 2, manageUrl: 'https://cocotripkr.com/booking/manage#t=abc' };
const UNSUB = 'https://cocotripkr.com/api/marketing-unsubscribe?email=a%40b.com&token=abc123';
const NOTIFIER_ARGS = { email: 'guest@example.invalid', guestName: 'Alex', tourTitle: 'Seoul Highlights', planId: 'plan123', planUrl: '/plan/plan123' };

const PLAN = (language: string) => ({
  input: { language, area: 'seoul' },
  itinerary: {
    tour_title: 'Seoul Highlights',
    days: [{ day: 1, city: 'seoul', stops: [{ order: 1, name: 'Gyeongbokgung', display_name: 'Gyeongbokgung', category: 'landmark', start_time: '10:00', stay_min: 60, tip: 'Go early' }] }],
    arrival_guide: {
      airport: 'ICN',
      steps: [{
        step: 1, title: 'Immigration', description: 'Follow the signs', est_min: 40,
        transport_to_hotel: { arex_express: { price_krw: 9500, duration_min: 43 }, taxi: { price_krw: 70000, duration_min: 60 } },
        t_money_recommended_load_krw: 20000,
      }],
      route_to_hotel: { recommended_option: { key: 'arex_express', reason_en: 'Fastest to the city' }, est_min: 43, est_fare_krw: 9500, transfers: 0 },
    },
    departure_guide: {
      airport: 'ICN',
      route_to_airport: { est_min: 50, est_fare_krw: 9500, transfers: 1, step_by_step: ['Take AREX from Seoul Station'] },
      luggage_storage: { available: true, location: 'Terminal 1 B1' },
      tax_refund: { location: 'Gate 5 kiosk', threshold_krw: 30000 },
      last_minute_shopping: 'Duty free zone',
    },
  },
});

// ── 메일 목록 (이름 → 만드는 함수) ────────────────────────────────────────────
const mails: Array<[string, () => Mail]> = [];
for (const lang of LANGS) {
  mails.push([`후기 요청 ${lang}`, () => buildReviewEmail({ ...CUSTOMER, language: lang }, lang)]);
  mails.push([`무료 취소 마감 알림 ${lang}`, () => buildReminderEmail({ ...CUSTOMER, productType: 'tour_seoul_night', language: lang }, lang)]);
  for (const kind of ['confirmed', 'refunded', 'canceled']) {
    mails.push([`수동 결제 ${kind} ${lang}`, () => buildManualPaymentEmail(kind, { ...MANUAL_BOOKING, language: lang })]);
  }
  mails.push([`관리 링크 ${lang}`, () => buildManageLinkEmail({ ...MANAGE_ARGS, language: lang })]);
  mails.push([`관리 링크 첫 발송 ${lang}`, () => buildManageLinkEmail({ ...MANAGE_ARGS, language: lang, firstSend: true })]);
  mails.push([`관리 링크 첫 발송 확인메일 실패 ${lang}`, () => buildManageLinkEmail({ ...MANAGE_ARGS, language: lang, firstSend: true, confirmFellBack: true })]);
  mails.push([`예약 변경 ${lang}`, () => buildBookingChangeEmail({ ...CHANGE_ARGS, language: lang })]);
  mails.push([`예약 변경 시각·마이페이지·바우처 없음 ${lang}`, () => buildBookingChangeEmail({ ...CHANGE_ARGS, language: lang, tourTime: '18:00', manageUrl: null, myPageUrl: 'https://cocotripkr.com/mypage', voucherAttached: false })]);
  mails.push([`이탈 회복 ${lang}`, () => buildRecoveryEmail({ language: lang }, UNSUB)]);
}
mails.push(['MOOD 예약 확정', () => buildMoodReceiptEmail(MOOD_BOOKING)]);
mails.push(['MOOD 예약 확정 (공항 정액)', () => buildMoodReceiptEmail(MOOD_AIRPORT)]);
mails.push(['MOOD 최종 정산', () => buildMoodSettlementReceiptEmail(MOOD_SETTLE)]);
mails.push(['MOOD 최종 정산 (경로 없음)', () => buildMoodSettlementReceiptEmail({ ...MOOD_SETTLE, bookedKm: 0, actualKm: 0, distanceSurchargeKRW: 0, tollKRW: 0, routeRecomputed: false, waypointCount: 0, adjustmentKRW: 0 })]);

describe('손님 메일 — 이모지 0 + 빈칸 찌꺼기 0', () => {
  it('목록이 비어 있지 않다 (빈 통과 막기)', () => {
    expect(mails.length).toBeGreaterThanOrEqual(4 * 11 + 4);
  });

  it.each(mails)('%s', (_name, build) => {
    checkMail(build());
  });
});

describe('AI 플랜 완성 메일 (emailNotifier) — 보내는 제목·HTML 에 이모지 0', () => {
  beforeEach(() => {
    sendMailSpy.mockClear();
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('GMAIL_USER', 'owner@example.test');
    vi.stubEnv('GMAIL_APP_PASSWORD', 'test-pass');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sendMail 인자(제목·HTML)', async () => {
    await sendNotificationEmail(NOTIFIER_ARGS);
    expect(sendMailSpy).toHaveBeenCalledTimes(1);
    const sent = sendMailSpy.mock.calls[0][0];
    checkMail({ subject: sent.subject, html: sent.html }, { text: false });
    expect(sent.subject).toContain('Seoul Highlights');
    expect(sent.html).toContain('Your CocoTrip Plan is Ready');
    expect(sent.html).toContain('View Your Full Itinerary');
  });

  it('제목 없는 플랜(기본 문구)도 같다', async () => {
    await sendNotificationEmail({ ...NOTIFIER_ARGS, tourTitle: '' });
    const sent = sendMailSpy.mock.calls[0][0];
    checkMail({ subject: sent.subject, html: sent.html }, { text: false });
    expect(sent.subject).toContain('Korea Itinerary');
  });
});

describe('서버 일정 PDF (buildPlanHtml) — 이모지 0', () => {
  it.each(LANGS)('%s: 이모지 0 + 이모지가 있던 9줄이 실제로 그려졌다', (lang) => {
    const html = buildPlanHtml(PLAN(lang));
    const L = pdfLabels(lang);
    // 빈 통과 막기 — 도착·출발 안내 제목, 추천 표시, 추천 교통 줄(굵은 갈색), 티머니 충전, 짐 보관, 세금 환급, 막판 쇼핑
    for (const marker of [L.arrivalGuide, L.departureGuide, L.recommended, L.luggageStorage, L.taxRefund, L.lastMinuteShopping, 'Fastest to the city', 'Load ', 'font-weight:700;color:#B45309;', 'Terminal 1 B1', 'Gate 5 kiosk', 'Duty free zone']) {
      expect(html, `표식 글자 없음: ${marker}`).toContain(marker);
    }
    expect(html.length).toBeGreaterThan(200);
    const hits = emojiHits('pdf html', html);
    expect(hits, `이모지 ${hits.length}곳`).toEqual([]);
    // 지운 자리 찌꺼기: 제목 태그·강조 안 빈칸, 별 지운 줄의 빈 칸 표현
    expect(spaceLeftovers({ html })).toEqual([]);
    expect(html).not.toMatch(/>[ \t]+<\/td>/);
  });
});

describe('무료 AI 플랜 승인·거부 메일 (telegram-webhook-admin.js 글자 구간) — 이모지 0', () => {
  const src = readFileSync(resolve(process.cwd(), 'api/telegram-webhook-admin.js'), 'utf8');
  const start = src.indexOf('function buildApproveEmailHtml() {');
  const rejectAt = src.indexOf('function buildRejectEmailText');
  const end = rejectAt >= 0 ? src.indexOf('\n}\n', rejectAt) + 3 : -1;
  const slice = start >= 0 && end > start ? src.slice(start, end) : '';

  it('잘라낸 구간이 맞다 (빈 통과 막기)', () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(rejectAt).toBeGreaterThan(start);
    expect(slice.length).toBeGreaterThan(200);
    expect(slice).toContain('Free AI Plan Approved');
    expect(slice).toContain('Free Plan Claim');
    expect(slice).toContain('function buildRejectEmailText');
  });

  it('구간에 이모지 0', () => {
    const hits = emojiHits('free-plan 승인·거부 메일 글자', slice);
    expect(hits, `이모지 ${hits.length}곳`).toEqual([]);
  });

  it('승인 메일 제목 줄(h1)이 빈칸으로 시작하지 않는다', () => {
    expect(spaceLeftovers({ html: slice })).toEqual([]);
  });
});

describe('견본 입력 자체에 이모지가 없다', () => {
  it('모든 견본', () => {
    const samples = { CUSTOMER, MANUAL_BOOKING, MOOD_BOOKING, MOOD_AIRPORT, MOOD_SETTLE, MANAGE_ARGS, CHANGE_ARGS, UNSUB, NOTIFIER_ARGS, plan: PLAN('en') };
    expect(emojiHits('samples', JSON.stringify(samples))).toEqual([]);
  });
});
