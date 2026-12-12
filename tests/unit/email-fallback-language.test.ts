/**
 * 확인 이메일 폴백 템플릿 4언어 회귀 (2026-07-17)
 * - buildDefaultConfirmationEmail 이 영어 하드코딩이던 것을 language 파라미터로 교체.
 *   Gemini 이메일 실패 시 폴백이 고객 UI 언어로 나가는지 고정.
 * - 미지원/미전달 언어는 영어 폴백 (기존 동작 보존).
 */
import { describe, it, expect } from 'vitest';
// @ts-expect-error — api JS 모듈 (타입 선언 없음)
import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';

const BOOKING = {
  bookingRef: 'CT-20260717-123',
  customerName: 'Tanaka',
  product: 'Seoul City Tour',
  tourDate: '2026-08-01',
  pickupLocation: 'L7 Myeongdong',
  paxCount: 2,
  amountUSD: '231.00',
};

describe('buildDefaultConfirmationEmail — 언어별 폴백', () => {
  it('ja: 제목·본문이 일본어', () => {
    const { subject, html, text } = buildDefaultConfirmationEmail(BOOKING, null, null, 'ja');
    expect(subject).toContain('ご予約が確定');
    expect(html).toContain('予約サマリー');
    expect(text).toContain('ご予約が確定');
  });

  it('zh: 제목·본문이 중국어', () => {
    const { subject, html } = buildDefaultConfirmationEmail(BOOKING, null, null, 'zh');
    expect(subject).toContain('预订已确认');
    expect(html).toContain('预订摘要');
  });

  it('ko: 제목·본문이 한국어', () => {
    const { subject, html } = buildDefaultConfirmationEmail(BOOKING, null, null, 'ko');
    expect(subject).toContain('예약이 확정');
    expect(html).toContain('예약 요약');
  });

  it('en 기본값 + 미지원 언어는 영어 폴백', () => {
    const def = buildDefaultConfirmationEmail(BOOKING);
    expect(def.subject).toContain('Your Booking is Confirmed');
    const unknown = buildDefaultConfirmationEmail(BOOKING, null, null, 'fr');
    expect(unknown.subject).toContain('Your Booking is Confirmed');
  });

  it('bookingRef 는 모든 언어 제목에 포함', () => {
    for (const lang of ['en', 'ko', 'ja', 'zh']) {
      const { subject } = buildDefaultConfirmationEmail(BOOKING, null, null, lang);
      expect(subject).toContain('CT-20260717-123');
    }
  });
});

// 2026-12-10 — 픽업·출발 시각 줄 4개 언어(api/_shared/pickup-time.js). 시각이 없으면 줄이 없다.
describe('buildDefaultConfirmationEmail — 픽업·출발 시각 줄', () => {
  const ROWS: Record<string, [string, string]> = {
    en: ['Pickup / Start Time', '19:30 (Korea time)'],
    ko: ['픽업·출발 시간', '19:30 (한국 시간)'],
    ja: ['ピックアップ・出発時刻', '19:30（韓国時間）'],
    zh: ['接送/出发时间', '19:30（韩国时间）'],
  };

  it.each(Object.entries(ROWS))('%s: HTML·글 본문 모두 칸 이름 + 한국 시간 표기, 날짜 줄 바로 다음', (lang, [label, value]) => {
    const { html, text } = buildDefaultConfirmationEmail({ ...BOOKING, pickupTime: '19:30' }, null, null, lang);
    expect(html).toContain(`>${label}</td>`);
    expect(html).toContain(`>${value}</td>`);
    expect(html.indexOf(label)).toBeGreaterThan(html.indexOf('2026-08-01'));
    expect(text).toContain(`2026-08-01\n${label}:  ${value}\n`);
  });

  it.each(Object.entries(ROWS))('%s: 시각이 없거나 꼴이 틀리면 줄이 없다', (lang, [label]) => {
    for (const b of [BOOKING, { ...BOOKING, pickupTime: '' }, { ...BOOKING, pickupTime: '25:00' }]) {
      const { html, text } = buildDefaultConfirmationEmail(b, null, null, lang);
      expect(html).not.toContain(label);
      expect(text).not.toContain(label);
    }
  });

  it('처리기 칸이 없어도 플랜 카드 memo 시각을 같은 꼴로', () => {
    const { html } = buildDefaultConfirmationEmail({ ...BOOKING, memo: 'Inline booking from plan P | Time: 6:05 | Pickup: A' }, null, null, 'en');
    expect(html).toContain('>06:05 (Korea time)</td>');
  });
});

// 2026-12-12 (Fable 다시 보기 D): PDF 만들기가 실패하면(hasPdf=false) "PDF 첨부" 상자·글 줄을 뺀다. 기본값은 지금 그대로.
describe('buildDefaultConfirmationEmail — PDF 가 없으면 "첨부" 말을 안 한다', () => {
  const PDF_WORD: Record<string, RegExp> = { en: /PDF voucher/i, ko: /PDF 바우처/, ja: /PDFバウチャー/, zh: /PDF凭证/ };
  it.each(['en', 'ko', 'ja', 'zh'])('%s: 기본값은 PDF 안내가 있고, hasPdf=false 면 html·text 어디에도 없다', (lang) => {
    const withPdf = buildDefaultConfirmationEmail(BOOKING, null, null, lang);
    expect(withPdf.html).toMatch(PDF_WORD[lang]);
    expect(withPdf.text).toMatch(PDF_WORD[lang]);
    const noPdf = buildDefaultConfirmationEmail(BOOKING, null, null, lang, false);
    expect(noPdf.html).not.toMatch(PDF_WORD[lang]);
    expect(noPdf.text).not.toMatch(PDF_WORD[lang]);
  });
});
