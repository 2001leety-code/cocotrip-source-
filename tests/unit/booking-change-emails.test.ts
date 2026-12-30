/* eslint-disable @typescript-eslint/no-explicit-any -- 메일·바우처 모킹 스캐폴딩. */
/**
 * 날짜 변경 확인 메일 (2026-10-23, 후속 ②b) — api/_shared/booking-change-emails.js.
 * 잠그는 것: 4개 언어 · escape · 게스트 새 관리 링크 / 회원 마이페이지 분기 · "무료 취소는 새 날짜 기준" ·
 *   바우처 입력 매핑(저장 형태 예약 → 이름·상품·거래번호·새 날짜) · 첨부 · 바우처 실패 시 첨부 없이 + 안내 ·
 *   수신자(userEmail → payerEmail) · 발송 실패는 throw 대신 { sent:false }.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const sendEmailSpy = vi.fn<(args: any) => Promise<any>>(async () => ({ messageId: 'm' }));
const voucherSpy = vi.fn<(booking: any) => Promise<any>>(async () => Buffer.from('%PDF-fake'));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: (args: any) => sendEmailSpy(args) }));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: (b: any) => voucherSpy(b) }));

const { buildBookingChangeEmail, buildChangeVoucherInput, sendBookingChangeEmail } = await import('../../api/_shared/booking-change-emails.js');
const { isMeetingPointBooking } = await import('../../api/_shared/booking-details.js');

// capturePaypalOrder.js bookingDocPayload 와 같은 저장 형태(게스트 결제).
const STORED = {
  bookingRef: 'ORD-77', orderID: 'ORD-77', captureID: 'CAP-77', userEmail: '', uid: null,
  payerEmail: 'guest@example.com', payerName: 'Kim Minji', status: 'CONFIRMED', productType: 'tour_gyeongbok',
  tourDate: '2099-11-01', tourTime: '', pickupLocation: 'Myeongdong <Hotel>', dropoffLocation: '', paxCount: 2,
  vehicleType: 'van', amountUSD: '100.00', amountKRW: 135000, currency: 'USD', paypalEnvironment: 'live', language: 'ja',
};
const MANAGE = 'https://cocotripkr.com/booking/manage#t=new.token';

beforeEach(() => {
  sendEmailSpy.mockClear();
  voucherSpy.mockReset();
  voucherSpy.mockResolvedValue(Buffer.from('%PDF-fake'));
});

describe('buildBookingChangeEmail', () => {
  const base = { bookingRef: 'ORD-77', label: 'Gyeongbok Tour', oldDate: '2099-11-01', newDate: '2099-11-05', pickupLocation: 'Lobby', paxCount: 2 };

  it.each([
    ['en', 'Booking date changed', 'Free cancellation now follows the new date'],
    ['ko', '예약 날짜 변경 완료', '무료 취소 기한은 이제 새 날짜 기준'],
    ['ja', 'ご予約日を変更しました', '無料キャンセルの期限は新しい日程'],
    ['zh', '预订日期已更改', '免费取消期限现以新日期为准'],
  ])('%s subject + policy line', (language, subject, policy) => {
    const m = buildBookingChangeEmail({ ...base, language, manageUrl: MANAGE });
    expect(m.subject).toContain(subject);
    expect(m.html).toContain(policy);
    expect(m.text).toContain(policy);
    expect(m.text).toContain('2099-11-01 → 2099-11-05');
  });

  it('unknown / region language falls back sensibly', () => {
    expect(buildBookingChangeEmail({ ...base, language: 'fr' }).subject).toContain('Booking date changed');
    expect(buildBookingChangeEmail({ ...base, language: 'zh-CN' }).subject).toContain('预订日期已更改');
  });

  it('guest → new manage link (both html and text), member → My Page link', () => {
    const g = buildBookingChangeEmail({ ...base, language: 'en', manageUrl: MANAGE, myPageUrl: null });
    expect(g.html).toContain(`href="${MANAGE}"`);
    expect(g.text).toContain(MANAGE);
    expect(g.html).toContain('replaces the one in your earlier emails');
    const m = buildBookingChangeEmail({ ...base, language: 'en', manageUrl: null, myPageUrl: 'https://cocotripkr.com/mypage' });
    expect(m.html).toContain('href="https://cocotripkr.com/mypage"');
    expect(m.html).not.toContain('#t=');
  });

  it('escapes user-controlled fields and link attributes', () => {
    const m = buildBookingChangeEmail({ ...base, language: 'en', label: '<script>x</script>', pickupLocation: 'A & "B"', manageUrl: 'https://x/"><img>' });
    expect(m.html).not.toContain('<script>x</script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('A &amp; &quot;B&quot;');
    expect(m.html).not.toContain('"><img>');
  });

  it('voucher attached / not attached wording', () => {
    expect(buildBookingChangeEmail({ ...base, language: 'en' }).text).toContain('updated voucher is attached');
    expect(buildBookingChangeEmail({ ...base, language: 'en', voucherAttached: false }).text).toContain('could not attach the updated voucher');
  });
});

describe('buildChangeVoucherInput — stored booking shape → voucher fields', () => {
  it('fills name / product / transaction id from stored fields and uses the new date', () => {
    const v = buildChangeVoucherInput(STORED, 'ORD-77', '2099-11-05');
    expect(v).toMatchObject({
      tourDate: '2099-11-05', bookingRef: 'ORD-77', customerName: 'Kim Minji', product: 'tour_gyeongbok', transactionId: 'ORD-77',
      pickupLocation: 'Myeongdong <Hotel>', paxCount: 2,
    });
  });

  it('existing voucher fields win', () => {
    const v = buildChangeVoucherInput({ ...STORED, customerName: 'Given', product: 'Nice Label', transactionId: 'TX-1' }, 'ORD-77', '2099-11-05');
    expect(v).toMatchObject({ customerName: 'Given', product: 'Nice Label', transactionId: 'TX-1' });
  });
});

describe('sendBookingChangeEmail', () => {
  it('예약 번호가 비면 변경 메일과 바우처 모두 문서 번호로 서울 투어 일정을 고른다', async () => {
    const booking = { ...STORED, bookingRef: '', productType: 'charter_seoul_city', memo: 'Tour: Seoul City Full-Day Tour' };
    const bookingID = 'CT-20261229-123';
    await sendBookingChangeEmail({ booking, bookingID, label: 'Seoul', oldDate: 'a', newDate: 'b', language: 'en' });
    expect(voucherSpy.mock.calls[0][0].bookingRef).toBe(bookingID);
    expect(sendEmailSpy.mock.calls[0][0].text).toContain(bookingID);
    expect(sendEmailSpy.mock.calls[0][0].text).toContain('10.5 hours');
  });

  it('바우처 언어 = 메일 언어: 넘긴 언어 먼저, 없으면 예약에 저장된 언어 (2026-12-15)', async () => {
    const base = { booking: STORED, bookingID: 'ORD-77', label: 'Gyeongbok', oldDate: '2099-11-01', newDate: '2099-11-05', manageUrl: MANAGE };
    await sendBookingChangeEmail({ ...base, language: 'ko' });
    await sendBookingChangeEmail(base);
    expect(voucherSpy.mock.calls.map(([v]) => v.language)).toEqual(['ko', 'ja']);
  });

  it('regenerates the voucher for the new date and attaches it; recipient = payerEmail for guests', async () => {
    const r = await sendBookingChangeEmail({ booking: { ...STORED, tourDate: '2099-11-05' }, bookingID: 'ORD-77', label: 'Gyeongbok', oldDate: '2099-11-01', newDate: '2099-11-05', manageUrl: MANAGE });
    expect(r).toEqual({ sent: true, voucherAttached: true });
    expect(voucherSpy.mock.calls[0][0]).toMatchObject({ customerName: 'Kim Minji', product: 'tour_gyeongbok', transactionId: 'ORD-77', tourDate: '2099-11-05' });
    const mail = sendEmailSpy.mock.calls[0][0];
    expect(mail.to).toBe('guest@example.com');
    expect(mail.subject).toContain('ご予約日を変更しました');
    expect(mail.attachments).toEqual([{ filename: 'CocoTripKR_Voucher.pdf', content: Buffer.from('%PDF-fake'), contentType: 'application/pdf' }]);
    expect(mail.html).toContain(MANAGE);
  });

  it('explicit language wins — stored booking without a language field still gets Japanese', async () => {
    const stored: Record<string, any> = { ...STORED };
    delete stored.language; // capturePaypalOrder bookingDocPayload 에 language 가 없던 기간의 예약
    await sendBookingChangeEmail({ booking: stored, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b', manageUrl: MANAGE, language: 'ja' });
    expect(sendEmailSpy.mock.calls[0][0].subject).toContain('ご予約日を変更しました');
    sendEmailSpy.mockClear();
    await sendBookingChangeEmail({ booking: stored, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b', manageUrl: MANAGE });
    expect(sendEmailSpy.mock.calls[0][0].subject).toContain('Booking date changed'); // 명시·저장 언어 둘 다 없으면 en
  });

  it('member recipient = userEmail', async () => {
    await sendBookingChangeEmail({ booking: { ...STORED, userEmail: 'member@example.com', uid: 'u1' }, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b', myPageUrl: 'https://cocotripkr.com/mypage' });
    expect(sendEmailSpy.mock.calls[0][0].to).toBe('member@example.com');
  });

  it('voucher failure → sends without attachment and says so', async () => {
    voucherSpy.mockRejectedValue(new Error('chromium down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await sendBookingChangeEmail({ booking: STORED, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b', manageUrl: MANAGE });
    warn.mockRestore();
    expect(r).toEqual({ sent: true, voucherAttached: false });
    const mail = sendEmailSpy.mock.calls[0][0];
    expect(mail.attachments).toEqual([]);
    expect(mail.text).toContain('新しいバウチャーを添付できませんでした');
  });

  it('send failure → { sent:false } (no throw); no recipient → NO_RECIPIENT', async () => {
    sendEmailSpy.mockRejectedValueOnce(new Error('smtp down'));
    await expect(sendBookingChangeEmail({ booking: STORED, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b' }))
      .resolves.toMatchObject({ sent: false, error: 'smtp down' });
    await expect(sendBookingChangeEmail({ booking: { ...STORED, payerEmail: '' }, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b' }))
      .resolves.toMatchObject({ sent: false, error: 'NO_RECIPIENT' });
  });
});

// 2026-12-10 — 날짜 변경: 새 바우처 PDF 와 메일 본문이 같은 시각(api/_shared/pickup-time.js)을 쓴다.
describe('픽업·출발 시각 — 날짜 변경 PDF·메일 본문', () => {
  const send = (booking: Record<string, unknown>) =>
    sendBookingChangeEmail({ booking, bookingID: 'ORD-77', label: 'x', oldDate: '2099-11-01', newDate: '2099-11-05', manageUrl: MANAGE, language: 'en' });

  it('문서의 pickupTime·memo 가 바우처 입력에 그대로 가고, 메일 본문도 같은 시각', async () => {
    await send({ ...STORED, pickupTime: '19:30', memo: 'free note' });
    expect(voucherSpy.mock.calls[0][0]).toMatchObject({ pickupTime: '19:30', memo: 'free note', tourDate: '2099-11-05' });
    expect(sendEmailSpy.mock.calls[0][0].text).toContain('2099-11-05 19:30 (Korea time)');
  });

  it('문서에 pickupTime 이 없으면 투어 슬롯 memo 시각, tourTime 꼴이 틀리면 시각 없음', async () => {
    await send({ ...STORED, memo: 'Tour: Seoul Night Tour | 2 pax | EN driver | Slot: s1 @ 18:00' });
    expect(sendEmailSpy.mock.calls[0][0].text).toContain('2099-11-05 18:00');
    sendEmailSpy.mockClear();
    await send({ ...STORED, tourTime: 'evening' });
    const text = sendEmailSpy.mock.calls[0][0].text;
    expect(text).not.toContain('evening');
    expect(text).toContain('2099-11-01 → 2099-11-05');
  });
});

describe('buildBookingChangeEmail — 시각이 있으면 날짜 줄 끝에 시간대 한 번', () => {
  const base = { bookingRef: 'R1', label: 'Seoul', oldDate: '2026-12-20', newDate: '2026-12-22' };
  it.each([
    ['en', 'Date', ' (Korea time)'],
    ['ko', '일정', ' (한국 시간)'],
    ['ja', '日程', '（韓国時間）'],
    ['zh', '日期', '（韩国时间）'],
  ])('%s', (language, label, zone) => {
    const line = (t: string) => t.split('\n').find((l) => l.startsWith(label + ':')) || '';
    const m = buildBookingChangeEmail({ ...base, language, tourTime: '19:30' });
    expect(line(m.text)).toBe(label + ': 2026-12-20 19:30 → 2026-12-22 19:30' + zone);
    expect(m.html).toContain('2026-12-20 19:30 → 2026-12-22 19:30' + zone + '</p>');
    const none = buildBookingChangeEmail({ ...base, language, tourTime: '' });
    expect(line(none.text)).toBe(label + ': 2026-12-20 → 2026-12-22');
  });
});

// 2026-12-14 (PR 3): 서울 나이트투어 — 날짜 변경 메일 본문도 첨부 바우처·확인 메일과 같은 집합 장소(손님 호텔 아님).
// 바우처가 실패해 첨부가 없을 때도 본문만으로 집합 장소를 안다.
describe('서울 나이트투어 — 날짜 변경 메일 본문 = 집합 장소', () => {
  const MEET: Record<string, [string, string]> = {
    en: ['Meeting point', 'Myeongdong Station Exit 3 Small Park'],
    ko: ['집합 장소', '명동역 3번 출구 작은 공원'],
    ja: ['集合場所', '明洞駅3番出口の小さな公園'],
    zh: ['集合地点', '明洞站3号出口的小公园'],
  };
  const PICKUP: Record<string, string> = { en: 'Pickup', ko: '픽업', ja: 'お迎え', zh: '接送' };
  // 확인 메일과 같은 안내 문장(시각 포함) — 운영 예약은 시각이 저장되지 않아 날짜 줄에 시각이 없다.
  const NOTE: Record<string, string> = {
    en: 'We meet at 6 PM at the small park beside Myeongdong Station Exit 3. Exit 3 is on the Namsan side, not the Myeongdong Cathedral side.',
    ko: '오후 6시, 명동역 3번 출구 옆 작은 공원에서 만나 출발합니다. 3번 출구는 명동성당 쪽이 아니라 남산 쪽입니다.',
    ja: '18時に明洞駅3番出口横の小さな公園で合流して出発します。3番出口は明洞聖堂側ではなく、南山側です。',
    zh: '18:00在明洞站3号出口旁的小公园会合后出发。3号出口在南山一侧，不在明洞圣堂一侧。',
  };
  const NIGHT = { ...STORED, productType: 'tour-seoul-night', pickupLocation: 'L7 Myeongdong' };

  for (const lang of Object.keys(MEET)) {
    for (const voucherOk of [true, false]) {
      it(`${lang} · 바우처 ${voucherOk ? '첨부' : '실패'}`, async () => {
        if (!voucherOk) voucherSpy.mockRejectedValue(new Error('chromium down'));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const r = await sendBookingChangeEmail({ booking: NIGHT, bookingID: 'ORD-77', label: 'Seoul Night Tour', oldDate: '2099-11-01', newDate: '2099-11-05', manageUrl: MANAGE, language: lang });
        warn.mockRestore();
        expect(r).toEqual({ sent: true, voucherAttached: voucherOk });
        const { html, text } = sendEmailSpy.mock.calls[0][0];
        const [label, place] = MEET[lang];
        expect(text).toContain(`${label}: ${place}`);
        expect(html).toContain(`<strong>${label}:</strong> ${place}`);
        expect(text).toContain(NOTE[lang]);
        expect(html).toContain(NOTE[lang]);
        expect(text).not.toContain(`${PICKUP[lang]}:`);
        expect(html + text).not.toContain('L7 Myeongdong');
        // 첨부 바우처 입력도 같은 판정(집합 장소) — 본문과 첨부가 다시 갈리지 않게.
        expect(isMeetingPointBooking(voucherSpy.mock.calls[0][0])).toBe(true);
      });
    }
  }

  it('다른 상품을 보내면 그대로 손님 호텔 = 픽업 줄, 바우처 입력도 집합 장소 아님', async () => {
    await sendBookingChangeEmail({ booking: STORED, bookingID: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b', manageUrl: MANAGE });
    const { text } = sendEmailSpy.mock.calls[0][0];
    expect(text).toContain('お迎え: Myeongdong <Hotel>');
    expect(text).not.toContain('集合場所');
    expect(text).not.toContain(NOTE.ja);
    expect(isMeetingPointBooking(voucherSpy.mock.calls[0][0])).toBe(false);
  });

  it('다른 상품은 그대로 손님 호텔 = 픽업 줄', () => {
    const m = buildBookingChangeEmail({ language: 'ko', bookingRef: 'ORD-77', label: 'x', oldDate: 'a', newDate: 'b', pickupLocation: 'L7 Myeongdong' });
    expect(m.text).toContain('픽업: L7 Myeongdong');
    expect(m.text).not.toContain('집합 장소');
  });
});
