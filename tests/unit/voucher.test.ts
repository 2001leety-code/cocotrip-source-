// Coverage for api/_generate-voucher.js — Puppeteer-based voucher generator.
//
// PR #424 (Audit CZ5) migrated from PDFKit + Helvetica + safeText() to
// Puppeteer + @sparticuz/chromium. Vitest can't spawn Chromium in the unit
// environment, so we mock puppeteer-core + @sparticuz/chromium and assert
// the HTML template wiring (CJK survives, escape() applied, reconciliation
// notice toggled) plus the Buffer contract.
//
// The "really renders a valid PDF" check now lives in smoke (Chromium
// available there).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const setContentSpy = vi.fn();
const pdfBuffer = Buffer.from('%PDF-1.4\n%mock voucher buffer\n%%EOF\n');
const pdfSpy = vi.fn(async () => pdfBuffer);
const closeSpy = vi.fn();
const evaluateHandleSpy = vi.fn();

const fakePage = {
  setContent: setContentSpy,
  pdf: pdfSpy,
  evaluateHandle: evaluateHandleSpy,
};
const fakeBrowser = {
  newPage: vi.fn(async () => fakePage),
  close: closeSpy,
};

vi.mock('puppeteer-core', () => ({
  default: { launch: vi.fn(async () => fakeBrowser) },
}));
vi.mock('@sparticuz/chromium', () => ({
  default: {
    args: [],
    executablePath: async () => '/mock/path/chromium',
    headless: true,
  },
}));

const BASE_BOOKING = {
  bookingRef: 'CT-20260512-001',
  transactionId: 'TEST-TX-001',
  customerName: 'Test Guest',
  customerEmail: 'test@example.com',
  product: 'Charter — Seoul City',
  tourDate: '2026-06-15',
  pickupLocation: 'Hotel Lotte Myeongdong',
  dropoffLocation: 'Incheon Airport T1',
  paxCount: 2,
  vehicleType: 'Staria',
  amountUSD: '120.00',
  amountKRW: 165600,
};

describe('api/_generate-voucher — generateVoucherPDF (Puppeteer)', () => {
  beforeEach(() => {
    setContentSpy.mockClear();
    pdfSpy.mockClear();
    closeSpy.mockClear();
    evaluateHandleSpy.mockClear();
  });

  it('returns a Buffer with PDF magic bytes', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    const buf = await generateVoucherPDF(BASE_BOOKING);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.slice(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('templates booking fields into HTML (latin text preserved)', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    await generateVoucherPDF(BASE_BOOKING);
    expect(setContentSpy).toHaveBeenCalled();
    const html = setContentSpy.mock.calls[0]?.[0] as string;
    expect(html).toContain('CT-20260512-001');
    expect(html).toContain('Test Guest');
    expect(html).toContain('Hotel Lotte Myeongdong');
  });

  it('preserves CJK characters (no longer stripped to ?) — the CZ5 fix', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    const langSamples = [
      { ...BASE_BOOKING, customerName: '홍길동' },      // ko Hangul
      { ...BASE_BOOKING, customerName: '山田太郎' },     // ja
      { ...BASE_BOOKING, customerName: '王小明' },       // zh
    ];
    for (const booking of langSamples) {
      setContentSpy.mockClear();
      await generateVoucherPDF(booking);
      const html = setContentSpy.mock.calls[0]?.[0] as string;
      // Each non-Latin name must appear verbatim in the HTML (pre-fix it
      // would have been replaced with `?` characters by safeText()).
      expect(html, `${booking.customerName} should not be stripped`)
        .toContain(booking.customerName);
    }
  });

  it('includes reconciliation notice only when requiresReconciliation=true', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');

    setContentSpy.mockClear();
    await generateVoucherPDF(BASE_BOOKING);
    const htmlA = setContentSpy.mock.calls[0]?.[0] as string;
    expect(htmlA).not.toContain('Reconciliation Notice');

    setContentSpy.mockClear();
    await generateVoucherPDF({ ...BASE_BOOKING, requiresReconciliation: true });
    const htmlB = setContentSpy.mock.calls[0]?.[0] as string;
    expect(htmlB).toContain('Reconciliation Notice');

    // web-10-12: 예약 문서 꼴(productType 만, 표식 없음) — 바우처 다시 받기·날짜 변경 바우처 길도 안내가 붙는다.
    setContentSpy.mockClear();
    await generateVoucherPDF({ ...BASE_BOOKING, product: undefined, productType: 'charter_custom_estimate' });
    expect(setContentSpy.mock.calls[0]?.[0] as string).toContain('Reconciliation Notice');
  });

  it('handles missing optional fields without throwing', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    const minimal = {
      bookingRef: 'CT-MIN-001',
      customerName: 'Minimal',
      product: 'Charter',
      tourDate: '2026-06-15',
      paxCount: 1,
      amountUSD: '50.00',
    };
    const buf = await generateVoucherPDF(minimal);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.slice(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('always closes the browser to avoid leaking child processes', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    await generateVoucherPDF(BASE_BOOKING);
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it('escapes user-controlled fields (PR #421 helper still active)', async () => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    setContentSpy.mockClear();
    await generateVoucherPDF({ ...BASE_BOOKING, customerName: '<img src=x onerror=alert(1)>' });
    const html = setContentSpy.mock.calls[0]?.[0] as string;
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;img');
  });
});

// 2026-12-10 — 픽업·출발 시각 줄(api/_shared/pickup-time.js). PDF 는 영어 한 벌이라 칸 이름·시간대 표기도 영어.
describe('api/_generate-voucher — Pickup / Start Time row', () => {
  const htmlFor = async (booking: Record<string, unknown>) => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    setContentSpy.mockClear();
    await generateVoucherPDF(booking);
    return setContentSpy.mock.calls[0]?.[0] as string;
  };

  it('pickupTime 이 있으면 Tour Date 바로 아래 줄 + (Korea time)', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, pickupTime: '19:30' });
    expect(html).toMatch(
      /<td class="label">Tour Date<\/td><td class="value">2026-06-15<\/td><\/tr>\s*<tr><td class="label">Pickup \/ Start Time<\/td><td class="value">19:30 \(Korea time\)<\/td><\/tr>/,
    );
  });

  it('시각이 없거나 꼴이 틀리면 줄이 없다(지어내지 않음)', async () => {
    for (const pickupTime of [undefined, '', '24:00', '9 am', ['09:00']]) {
      const html = await htmlFor({ ...BASE_BOOKING, pickupTime });
      expect(html, JSON.stringify(pickupTime)).not.toContain('Pickup / Start Time');
    }
  });

  it('PDF 다시 받기 길(Firestore 문서 그대로, 처리기 칸 없음): 투어 슬롯 memo 로 같은 줄', async () => {
    const doc = {
      ...BASE_BOOKING,
      memo: 'Tour: Seoul Night Tour | 2 pax | EN driver | Phone: x | Notes: y | Slot: s1 @ 18:00 "Evening" (+₩10,000)',
      tourTime: '',
    };
    expect(await htmlFor(doc)).toContain('18:00 (Korea time)');
  });

  it('00:30 은 날짜를 바꾸지 않고 그대로 보인다', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, pickupTime: '00:30' });
    expect(html).toContain('>2026-06-15<');
    expect(html).toContain('>00:30 (Korea time)<');
  });
});

// 2026-12-13 — 내부 상품 코드·"Taeo"(AI 채팅 이름) 가 PDF 에 나가던 것을 고침. PDF 는 영어 한 벌.
describe('api/_generate-voucher — 상품 이름·기사 안내·차량 이름 (2026-12-13)', () => {
  const htmlFor = async (booking: Record<string, unknown>) => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    setContentSpy.mockClear();
    await generateVoucherPDF(booking);
    return setContentSpy.mock.calls[0]?.[0] as string;
  };

  it('내부 코드 tour_seoul_night 대신 영어 이름', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, product: 'tour_seoul_night' });
    expect(html).toContain('>Seoul Night Tour<');
    expect(html).not.toContain('tour_seoul_night');
  });

  it('고정 기사 이름·"기사 번호" 말이 없고 CocoTrip 문의처로 나간다', async () => {
    const html = await htmlFor(BASE_BOOKING);
    expect(html).not.toContain('Taeo');
    expect(html).not.toContain('Your Driver');
    expect(html).not.toContain('Contact driver');
    expect(html).toContain('Driver Details');
    expect(html).toContain('CocoTrip Support');
    expect(html).toContain('Contact CocoTrip via WhatsApp if needed');
    expect(html).toContain('+82-10-8714-0611');
    expect(html).toContain('cocotripkr@gmail.com');
  });

  // 2026-12-13 (운영자 "비면 줄 빼기"): 차종이 없으면 'Staria' 를 채우지 않고 Vehicle 줄을 안 그린다.
  it('차량: staria → Hyundai Staria, 아는 차종만 · 모르는 값·손님 글·없거나 빈칸이면 Vehicle 줄 없음', async () => {
    expect(await htmlFor({ ...BASE_BOOKING, vehicleType: 'staria' })).toContain('>Hyundai Staria<');
    expect(await htmlFor({ ...BASE_BOOKING, vehicleType: 'sprinter' })).toContain('>Sprinter<');
    expect(await htmlFor({ ...BASE_BOOKING, vehicleType: 'large_bus' })).toContain('>Bus<');
    // 맞춤 견적은 손님 쪽이 보낸 차종 글을 받는다(charter-extras.js) → 모르는 글은 회사 바우처에 안 찍는다.
    for (const vehicleType of ['van', 'Sprinter + guide included', '<b>VIP</b>']) {
      const html = await htmlFor({ ...BASE_BOOKING, vehicleType });
      expect(html, vehicleType).not.toContain('>Vehicle<');
      expect(html).not.toContain('guide included');
      expect(html).not.toContain('VIP');
      expect(html).not.toContain('>van<');
    }
    for (const vehicleType of [undefined, '', '   ']) {
      const html = await htmlFor({ ...BASE_BOOKING, vehicleType });
      expect(html, JSON.stringify(vehicleType)).not.toContain('>Vehicle<');
      expect(html).not.toContain('Staria');
      expect(html).toContain('>Party Size<');
    }
  });

  // 2026-12-13 (총괄): 바우처는 memo 에서 시각(Slot)과 정해진 표의 투어 이름만 읽는다 — 추가 선택·한복·기사 언어·손님 글은 0.
  it('memo 잠금: 꾸민 Add-ons·Hanbok·기사 언어·손님 글은 바우처에 없고, 시각·투어 이름만 나온다', async () => {
    // 진짜 memo 순서(pickup-time.js memoPickupTime): 투어 · 인원 · 기사 언어가 앞 3칸, 시각 줄(Slot)은 맨 끝 — 이래야 시각이 실제로 읽힌다.
    const memo = 'Tour: Seoul City Full-Day Tour | 2 pax | JA driver | Messenger: x | Add-ons: japanese_driver, hanbok_rental'
      + ' | Hanbok: 99 pax | Notes: MEMO_SENTINEL | Add-ons: licensed_guide | Slot: x @ 18:00';
    const html = await htmlFor({ ...BASE_BOOKING, product: 'charter_seoul_city', memo });
    for (const bad of ['Add-ons', 'Hanbok', 'hanbok', 'japanese_driver', 'licensed_guide', '99 pax', 'JA driver', 'MEMO_SENTINEL', 'Messenger']) {
      expect(html, bad).not.toContain(bad);
    }
    expect(html).toContain('>Seoul City Full-Day Tour<');
    // 빈 통과 막기: memo 의 시각은 실제로 읽혀 시각 줄로 나온다.
    expect(html).toContain('>Pickup / Start Time<');
    expect(html).toContain('18:00 (Korea time)');
  });

  it('PDF 다시 받기 길(예약 문서: product 없이 productType)도 이름이 나온다', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, product: undefined, productType: 'charter_dmz' });
    expect(html).toContain('>DMZ Charter<');
  });
});

// 2026-12-13 (총괄): 차·기사가 없는 상품(ai_planner*, 메일과 같은 판정)은 픽업·시각·하차·차량 줄과 기사·픽업 안내를 뺀다.
describe('api/_generate-voucher — 차·기사 없는 상품 (ai_planner, 2026-12-13)', () => {
  const htmlFor = async (booking: Record<string, unknown>) => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    setContentSpy.mockClear();
    await generateVoucherPDF(booking);
    return setContentSpy.mock.calls[0]?.[0] as string;
  };
  const RIDE_ONLY = ['>Pickup<', 'Pickup / Start Time', '>Destination<', '>Vehicle<', 'Hotel Lobby', 'Hotel Lotte Myeongdong', 'Incheon Airport T1',
    'Staria', 'Driver Details', 'assigned driver', '10 minutes before pickup', 'sign with your name', 'hotel lobby'];

  it('ai_planner 상품(처리기 product · 예약 문서 productType · 줄표 꼴) → 그 줄·안내가 없고 나머지는 있다', async () => {
    for (const extra of [{ product: 'ai_planner_full' }, { product: 'ai-planner-lite' }, { product: undefined, productType: 'ai_planner_full' }]) {
      const html = await htmlFor({ ...BASE_BOOKING, ...extra, pickupTime: '09:00', vehicleType: 'staria' });
      for (const bad of RIDE_ONLY) expect(html, `${JSON.stringify(extra)} ${bad}`).not.toContain(bad);
      for (const good of ['CT-20260512-001', 'Test Guest', '>Tour Date<', '>Party Size<', '>Amount Paid<', '$120.00 USD',
        'CocoTrip Support', 'Contact CocoTrip via WhatsApp if needed', '+82-10-8714-0611', 'OFFICIAL VOUCHER', 'Non-transferable']) {
        expect(html, `${JSON.stringify(extra)} ${good}`).toContain(good);
      }
      expect(html).toContain('<div class="driver">\n    <div class="label">CocoTrip Support</div>');
    }
  });

  it('투어·차터 바우처는 그대로: 픽업·시각·하차·차량 줄과 기사 안내가 전과 같은 글자', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, pickupTime: '19:30', vehicleType: 'staria' });
    expect(html).toContain([
      '<tr><td class="label">Tour Date</td><td class="value">2026-06-15</td></tr>',
      '      <tr><td class="label">Pickup / Start Time</td><td class="value">19:30 (Korea time)</td></tr>',
      '      <tr><td class="label">Pickup</td><td class="value">Hotel Lotte Myeongdong</td></tr>',
      '      <tr><td class="label">Destination</td><td class="value">Incheon Airport T1</td></tr>',
      '      <tr><td class="label">Party Size</td><td class="value">2 person(s)</td></tr>',
      '      <tr><td class="label">Vehicle</td><td class="value">Hyundai Staria</td></tr>',
    ].join('\n'));
    expect(html).toContain([
      '<div class="driver">',
      '    <div class="label">Driver Details</div>',
      "    <div class=\"contact\">Your assigned driver's details will be sent to you before pickup via KakaoTalk/WhatsApp/LINE.</div>",
      '    <div class="label" style="margin-top:8px;">CocoTrip Support</div>',
    ].join('\n'));
    expect(html).toContain([
      '<ul>',
      '        <li>Please be ready 10 minutes before pickup time</li>',
      '        <li>Contact CocoTrip via WhatsApp if needed</li>',
      '        <li>Driver will hold a sign with your name at hotel lobby</li>',
      '      </ul>',
    ].join('\n'));
    // 픽업 칸이 비면 전처럼 Hotel Lobby
    expect(await htmlFor({ ...BASE_BOOKING, pickupLocation: '' })).toContain('<td class="label">Pickup</td><td class="value">Hotel Lobby</td>');
  });
});

// 2026-12-14 (PR 3, 운영자 문구 승인): 서울 나이트투어는 손님 호텔·호텔 로비 이름표 대신 집합 장소(사이트 tours.ts 집합 정류지).
describe('api/_generate-voucher — 서울 나이트투어 집합 장소 (2026-12-14)', () => {
  const htmlFor = async (booking: Record<string, unknown>) => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    setContentSpy.mockClear();
    await generateVoucherPDF(booking);
    return setContentSpy.mock.calls[0]?.[0] as string;
  };

  it('tour_seoul_night(처리기 product · 예약 문서 productType 하이픈 꼴) → Meeting Point 줄·집합 안내, 손님 호텔·Pickup 줄·이름표 없음', async () => {
    for (const extra of [{ product: 'tour_seoul_night' }, { product: undefined, productType: 'tour-seoul-night' }, { product: 'tour_seoul_night', pickupLocation: '' }]) {
      const html = await htmlFor({ ...BASE_BOOKING, ...extra, pickupTime: '18:00', vehicleType: 'staria' });
      const why = JSON.stringify(extra);
      expect(html, why).toContain([
        '      <tr><td class="label">Pickup / Start Time</td><td class="value">18:00 (Korea time)</td></tr>',
        '      <tr><td class="label">Meeting Point</td><td class="value">Myeongdong Station Exit 3 Small Park</td></tr>',
        '      <tr><td class="label">Destination</td><td class="value">Incheon Airport T1</td></tr>',
      ].join('\n'));
      expect(html, why).toContain([
        '        <li>Please arrive at the meeting point 10 minutes early</li>',
        '        <li>Contact CocoTrip via WhatsApp if needed</li>',
        '        <li>Meet at 6 PM at the small park beside Myeongdong Station Exit 3 (Exit 3 is on the Namsan side, not the Myeongdong Cathedral side)</li>',
      ].join('\n'));
      expect(html, why).toContain("<div class=\"contact\">Your assigned driver's details will be sent to you before the tour via KakaoTalk/WhatsApp/LINE.</div>");
      for (const bad of ['>Pickup<', 'Hotel Lotte Myeongdong', 'Hotel Lobby', 'hotel lobby', 'sign with your name', 'before pickup']) expect(html, `${why} ${bad}`).not.toContain(bad);
    }
  });

  it('운영 꼴(예약 문서 productType 하이픈 · 시각 없음) → 시각 줄 없이 Meeting Point 줄·집합 안내', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, product: undefined, productType: 'tour-seoul-night', pickupTime: undefined, tourTime: undefined, memo: undefined });
    expect(html).not.toContain('Pickup / Start Time');
    expect(html).toContain('<tr><td class="label">Meeting Point</td><td class="value">Myeongdong Station Exit 3 Small Park</td></tr>');
    expect(html).toContain('<li>Meet at 6 PM at the small park beside Myeongdong Station Exit 3 (Exit 3 is on the Namsan side, not the Myeongdong Cathedral side)</li>');
    for (const bad of ['>Pickup<', 'Hotel Lotte Myeongdong', 'Hotel Lobby', 'sign with your name']) expect(html, bad).not.toContain(bad);
  });
});

// 2026-12-27 — 하차지를 받지 않는 나이트투어에 'Destination -' 빈 줄이 찍히던 것.
describe('api/_generate-voucher — Destination row', () => {
  const htmlFor = async (booking: Record<string, unknown>) => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    setContentSpy.mockClear();
    await generateVoucherPDF(booking);
    return setContentSpy.mock.calls[0]?.[0] as string;
  };

  it('하차지가 있으면 그대로 적는다', async () => {
    expect(await htmlFor(BASE_BOOKING)).toContain('<tr><td class="label">Destination</td><td class="value">Incheon Airport T1</td></tr>');
  });

  it('투어 예약창 예약: 하차지를 받지 않으니 빈 줄을 뺀다 (2026-12-29)', async () => {
    const html = await htmlFor({ ...BASE_BOOKING, product: 'charter_majang', memo: 'Tour: Majang Lake Bridge & North Korea View Tour | 2 pax | EN driver', dropoffLocation: '' });
    expect(html).not.toContain('Destination');
    expect(html).toContain('>Pickup<');
  });

  it.each([undefined, '', null])('나이트투어: 하차지가 %s 이면 줄을 뺀다 (집합 장소 줄은 남는다)', async (dropoffLocation) => {
    const html = await htmlFor({ ...BASE_BOOKING, product: 'tour_seoul_night', productType: 'tour_seoul_night', dropoffLocation });
    expect(html).not.toContain('Destination');
    expect(html).toContain('<td class="label">Meeting Point</td>');
  });
});
