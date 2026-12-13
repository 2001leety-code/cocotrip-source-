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
    expect(html).toContain('予約番号');
    expect(text).toContain('ご予約が確定');
  });

  it('zh: 제목·본문이 중국어', () => {
    const { subject, html } = buildDefaultConfirmationEmail(BOOKING, null, null, 'zh');
    expect(subject).toContain('预订已确认');
    expect(html).toContain('预订编号');
  });

  it('ko: 제목·본문이 한국어', () => {
    const { subject, html } = buildDefaultConfirmationEmail(BOOKING, null, null, 'ko');
    expect(subject).toContain('예약이 확정');
    expect(html).toContain('예약 번호');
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
  // 2026-12-13 안 C v2: HTML 은 칸 이름 없이 큰 시각 + 작은 "한국 시간" 글자(글자판은 칸 이름 그대로).
  const SHORT: Record<string, string> = { en: 'Korea time', ko: '한국 시간', ja: '韓国時間', zh: '韩国时间' };

  it.each(Object.entries(ROWS))('%s: HTML 은 시각 + 한국 시간, 글 본문은 칸 이름 + 한국 시간 표기, 날짜 줄 바로 다음', (lang, [label, value]) => {
    const { html, text } = buildDefaultConfirmationEmail({ ...BOOKING, pickupTime: '19:30' }, null, null, lang);
    expect(html).toContain('19:30');
    expect(html).toContain(SHORT[lang]);
    expect(html.lastIndexOf('19:30')).toBeGreaterThan(html.lastIndexOf('2026-08-01'));
    expect(text).toContain(`2026-08-01\n${label}:  ${value}\n`);
  });

  it.each(Object.entries(ROWS))('%s: 시각이 없거나 꼴이 틀리면 줄이 없다', (lang, [label]) => {
    for (const b of [BOOKING, { ...BOOKING, pickupTime: '' }, { ...BOOKING, pickupTime: '25:00' }]) {
      const { html, text } = buildDefaultConfirmationEmail(b, null, null, lang);
      expect(html).not.toContain(label);
      expect(html).not.toContain(SHORT[lang]);
      expect(text).not.toContain(label);
    }
  });

  it('처리기 칸이 없어도 플랜 카드 memo 시각을 같은 꼴로', () => {
    const { html, text } = buildDefaultConfirmationEmail({ ...BOOKING, memo: 'Inline booking from plan P | Time: 6:05 | Pickup: A' }, null, null, 'en');
    expect(html).toContain('06:05');
    expect(text).toContain('06:05 (Korea time)');
  });
});

// 2026-12-13 — 실제 미리보기 예약 메일에서 나온 문제: 내부 코드 노출·"Taeo"(AI 채팅 이름)를 기사로 안내·일본 깃발·영어 줄.
describe('buildDefaultConfirmationEmail — 상품 이름·기사 안내·깃발 (2026-12-13)', () => {
  const NAME: Record<string, string> = { ko: '서울 나이트투어', en: 'Seoul Night Tour', ja: 'ソウル ナイトツアー', zh: '首尔夜游' };
  const DRIVER_INFO: Record<string, string> = {
    ko: '배정된 기사 정보는 픽업 전에',
    en: "Your assigned driver's details will be sent to you before pickup",
    ja: '担当ドライバーの情報は、ピックアップ前に',
    zh: '司机信息将在接送前',
  };
  const OLD_DRIVER_CONTACT: Record<string, string> = { en: 'Contact driver', ko: '기사에게 연락', ja: 'ドライバーにご連絡', zh: '联系司机' };
  const NIGHT = { ...BOOKING, product: 'tour_seoul_night' };
  // 나이트투어는 픽업이 없어 기사 안내가 "투어 전에"(PR #1585). 다른 상품은 위 DRIVER_INFO 그대로.
  const DRIVER_INFO_NIGHT: Record<string, string> = {
    ko: '배정된 기사 정보는 투어 전에',
    en: "Your assigned driver's details will be sent to you before the tour",
    ja: '担当ドライバーの情報は、ツアー前に',
    zh: '司机信息将在行程开始前',
  };

  it.each(['ko', 'en', 'ja', 'zh'])('%s: 내부 코드 대신 그 언어 상품 이름 (html·text)', (lang) => {
    const { html, text } = buildDefaultConfirmationEmail(NIGHT, null, null, lang);
    for (const out of [html, text]) {
      expect(out).toContain(NAME[lang]);
      expect(out).not.toContain('tour_seoul_night');
    }
  });

  it.each(['ko', 'en', 'ja', 'zh'])('%s: Taeo·🎌 없음, 🇰🇷 없음, 기사 안내 + CocoTrip 문의처, 기사 연락 말 없음', (lang) => {
    const { html, text } = buildDefaultConfirmationEmail(NIGHT, null, null, lang);
    for (const out of [html, text]) {
      expect(out).not.toContain('Taeo');
      expect(out).not.toContain('🎌');
      expect(out).toContain(DRIVER_INFO_NIGHT[lang]);
      expect(out).not.toContain(DRIVER_INFO[lang]);
      expect(out).toContain('+82-10-8714-0611');
      expect(out).toContain('cocotripkr@gmail.com');
      expect(out).not.toContain(OLD_DRIVER_CONTACT[lang]);
      // 시점 약속을 지어내지 않는다
      for (const w of ['day before', '전날', '前日', '前一天']) expect(out).not.toContain(w);
    }
    expect(html).toContain('wa.me/821087140611');
    expect(html).not.toContain('🇰🇷');
    expect(html).toContain('CocoTrip');
    // 픽업이 있는 상품은 옛 기사 안내 그대로.
    const charter = buildDefaultConfirmationEmail({ ...BOOKING, product: 'charter_seoul_city' }, null, null, lang);
    for (const out of [charter.html, charter.text]) expect(out).toContain(DRIVER_INFO[lang]);
  });

  it('ko·ja·zh 글자 메일에 영어 고정 줄이 없다', () => {
    for (const lang of ['ko', 'ja', 'zh']) {
      const { text } = buildDefaultConfirmationEmail(NIGHT, null, null, lang);
      expect(text).not.toContain('Your Driver');
      expect(text).not.toContain('Need help?');
      expect(text).not.toContain('CocoTripKR Team');
    }
  });

  it('사람이 쓴 이름이 와도 HTML 은 이스케이프', () => {
    const { html } = buildDefaultConfirmationEmail({ ...BOOKING, product: '<b>x</b> Tour' }, null, null, 'en');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<b>x</b>');
  });

  it('투어 예약창 memo 의 투어 제목이 있으면 코드(charter_*)보다 먼저', () => {
    const b = { ...BOOKING, product: 'charter_seoul_suburb', memo: 'Tour: Danyang Nature Day Tour | 2 pax | EN driver' };
    expect(buildDefaultConfirmationEmail(b, null, null, 'ko').html).toContain('단양 자연 투어 (1일)');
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
