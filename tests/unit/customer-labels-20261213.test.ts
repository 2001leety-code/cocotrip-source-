/**
 * 손님용 상품·차량 이름표 (api/_shared/customer-labels.js) — 2026-12-13
 * 예약 확인 메일·PDF 바우처에 내부 코드(tour_seoul_night 등)가 그대로 나가던 것을 고친다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error — api JS 모듈 (타입 선언 없음)
import { customerServiceLabel, customerVehicleLabel } from '../../api/_shared/customer-labels.js';
// @ts-expect-error — api JS 모듈 (타입 선언 없음)
import { buildManualPaymentEmail } from '../../api/_shared/manual-payment-emails.js';
import { describePointLog } from '../../src/lib/pointLogText';
import { loadLocale } from '../../src/i18n';
import koJson from '../../src/i18n/locales/ko.json';
import enJson from '../../src/i18n/locales/en.json';
import jaJson from '../../src/i18n/locales/ja.json';
import zhJson from '../../src/i18n/locales/zh.json';

const LANGS = ['ko', 'en', 'ja', 'zh'];
const ROOT = resolve(__dirname, '../..');
const CODE_SHAPE = /^[a-z0-9_]+$/;

// 운영용 이름표(pricing.js productDisplayLabel)의 EXACT 키를 글자로 읽는다 — 거기에 상품이 늘면 이 시험이 깨진다.
const pricingSrc = readFileSync(resolve(ROOT, 'api/_shared/pricing.js'), 'utf8');
const exactBlock = /const EXACT = \{([\s\S]*?)\n  \};/.exec(pricingSrc);
const EXACT_KEYS = exactBlock ? [...exactBlock[1].matchAll(/^\s+([a-z0-9_]+):/gm)].map((m) => m[1]) : [];

describe('customerServiceLabel', () => {
  it('잠금: pricing.js EXACT 키 전부 + tour_seoul_night 이 4개 언어 모두 사람 이름', () => {
    expect(EXACT_KEYS.length).toBeGreaterThanOrEqual(20);
    for (const key of [...EXACT_KEYS, 'tour_seoul_night']) {
      for (const lang of LANGS) {
        const label = customerServiceLabel({ product: key }, lang);
        expect(label, `${key}/${lang}`).toBeTruthy();
        expect(label, `${key}/${lang}`).not.toBe(key);
        expect(CODE_SHAPE.test(label), `${key}/${lang}`).toBe(false);
      }
    }
  });

  it('잠금: tours.ts 의 모든 투어 제목(4개 언어) = memo 로 돌려주는 이름 (그 투어의 상품 코드일 때만)', () => {
    const src = readFileSync(resolve(ROOT, 'src/data/tours.ts'), 'utf8');
    const skuBlock = /const TOUR_TO_PRODUCT_TYPE[^{]*\{([\s\S]*?)\n\};/.exec(src);
    const sku: Record<string, string | null> = {};
    for (const m of (skuBlock ? skuBlock[1] : '').matchAll(/'(tour-[a-z0-9-]+)': (?:'([a-z_]+)'|null)/g)) sku[m[1]] = m[2] || null;
    const tours = [...src.matchAll(/^ {4}id: '(tour-[a-z0-9-]+)',[\s\S]*?^ {4}title: \{\s*ko: '([^']+)',\s*en: '([^']+)',\s*ja: '([^']+)',\s*zh: '([^']+)',\s*\},/gm)];
    expect(tours.length).toBe(13); // 13번째는 아직 안 파는 마장호수 코스. 3일 투어는 2026-12-23 부터 팔지 않는다. 옛 예약의 이름은 아래 표에 그대로 있다.
    for (const [, id, ko, en, ja, zh] of tours) {
      expect(id in sku, id).toBe(true);
      const code = sku[id];
      const memo = `Tour: ${en} | 2 pax | EN driver`;
      const expected: Record<string, string> = { ko, en, ja, zh };
      for (const lang of LANGS) {
        if (code) expect(customerServiceLabel({ product: code, memo }, lang), `${id}/${lang}`).toBe(expected[lang]);
        // 다른 상품 코드로 결제했으면 memo 제목을 믿지 않는다(손님이 memo 만 바꾼 경우).
        expect(customerServiceLabel({ product: 'tour_hourly', memo }, lang), `${id}/${lang}`).not.toBe(expected[lang]);
      }
    }
  });

  it('memo 제목 ≠ 결제한 상품: 싼 상품 + 다른 투어 memo → 결제한 상품 이름', () => {
    const memo = 'Tour: DMZ & Paju Day Tour | 2 pax | EN driver';
    expect(customerServiceLabel({ product: 'tour_seoul_night', memo }, 'en')).toBe('Seoul Night Tour');
    expect(customerServiceLabel({ product: 'charter_dmz', memo }, 'en')).toBe('DMZ & Paju Day Tour');
  });

  it('대표 이름: 사이트와 같은 나이트투어', () => {
    expect(customerServiceLabel({ product: 'tour_seoul_night' }, 'ko')).toBe('서울 나이트투어');
    expect(customerServiceLabel({ product: 'tour_seoul_night' }, 'en')).toBe('Seoul Night Tour');
  });

  it('하이픈 꼴은 밑줄 꼴과 같은 이름', () => {
    for (const [a, b] of [['tour-seoul-night', 'tour_seoul_night'], ['charter-seoul-city', 'charter_seoul_city']]) {
      for (const lang of LANGS) {
        expect(customerServiceLabel({ product: a }, lang)).toBe(customerServiceLabel({ product: b }, lang));
      }
    }
  });

  it('접두어 폴백 4개 × 4개 언어', () => {
    const cases: Array<[string, string]> = [
      ['airport_seoul_central', 'Airport Transfer'], ['airport-gangnam', 'Airport Transfer'],
      ['combo_x', 'Combo Package'], ['charter_x', 'Private Charter'], ['charter', 'Private Charter'], ['kpop_x', 'K-pop Shuttle'],
    ];
    for (const [key, en] of cases) {
      expect(customerServiceLabel({ product: key }, 'en')).toBe(en);
      for (const lang of LANGS) {
        const label = customerServiceLabel({ product: key }, lang);
        expect(label, `${key}/${lang}`).toBeTruthy();
        expect(CODE_SHAPE.test(label), `${key}/${lang}`).toBe(false);
      }
    }
  });

  it('모르는 값·빈 값은 일반 이름 — 원래 코드는 절대 안 나간다', () => {
    for (const product of ['', undefined, null, '-', 'tour_gyeongbok', 'xyz_unknown', '코코트립 서비스']) {
      for (const lang of LANGS) {
        const label = customerServiceLabel({ product } as never, lang);
        expect(label, `${String(product)}/${lang}`).toBeTruthy();
        expect(label).not.toContain('tour_gyeongbok');
        expect(label).not.toContain('xyz_unknown');
        expect(CODE_SHAPE.test(label)).toBe(false);
      }
    }
    expect(customerServiceLabel({}, 'en')).toBe('CocoTrip Service');
    expect(customerServiceLabel(undefined as never, 'ko')).toBe('코코트립 서비스');
  });

  it('언어: 미지원·없음 → en, zh-CN → zh', () => {
    expect(customerServiceLabel({ product: 'tour_seoul_night' }, 'fr')).toBe('Seoul Night Tour');
    expect(customerServiceLabel({ product: 'tour_seoul_night' })).toBe('Seoul Night Tour');
    expect(customerServiceLabel({ product: 'tour_seoul_night' }, 'zh-CN')).toBe('首尔夜游');
  });

  it('투어 예약창 memo: 표에 있는 제목만 쓴다(손님 글·머리가 아닌 자리는 무시)', () => {
    const memo = 'Tour: Danyang Nature Day Tour | 2 pax | EN driver | Phone: x';
    expect(customerServiceLabel({ product: 'charter_seoul_suburb', memo }, 'ko')).toBe('단양 자연 투어 (1일)');
    for (const bad of ['Tour: <script>x</script> | 2 pax | EN driver', 'Notes: Tour: Seoul Night Tour | 2 pax | EN driver', 'Tour: Seoul Night Tour']) {
      const label = customerServiceLabel({ product: 'charter_seoul_suburb', memo: bad }, 'en');
      expect(label).toBe('Seoul Suburb Charter');
      expect(label).not.toContain('<script>');
    }
  });

  it('글자가 아닌 값·메일 주소가 섞인 값은 일반 이름(AI·메일로 안 나간다)', () => {
    for (const product of [['guest@example.com'], { a: 'guest@example.com' }, 'guest@example.com', 'Seoul tour for guest@example.com']) {
      const label = customerServiceLabel({ product } as never, 'en');
      expect(label).toBe('CocoTrip Service');
      expect(label).not.toContain('@');
    }
    expect(customerServiceLabel({ product: ['x'], productType: 'tour_seoul_night' } as never, 'en')).toBe('Seoul Night Tour');
  });

  it('productType 폴백: product 가 없는 예약 문서', () => {
    expect(customerServiceLabel({ productType: 'tour_seoul_night' }, 'en')).toBe('Seoul Night Tour');
  });

  it('이미 사람이 쓴 이름은 그대로(하이픈을 밑줄로 바꾸지 않음)', () => {
    expect(customerServiceLabel({ product: 'Seoul City Tour' }, 'en')).toBe('Seoul City Tour');
    expect(customerServiceLabel({ product: 'K-pop Night Special' }, 'en')).toBe('K-pop Night Special');
  });

  it('한국어 운영 이름(옛 재처리 길)은 외국어 손님에게 일반 이름, 한국어 손님에게는 그대로', () => {
    expect(customerServiceLabel({ product: '전세 투어 (서울 시내)' }, 'en')).toBe('CocoTrip Service');
    expect(customerServiceLabel({ product: '전세 투어 (서울 시내)' }, 'ja')).toBe('CocoTripサービス');
    expect(customerServiceLabel({ product: '전세 투어 (서울 시내)' }, 'ko')).toBe('전세 투어 (서울 시내)');
  });
});

describe('마이페이지 productLabels 와 같은 이름 (2026-12-13)', () => {
  it('4개 언어 사전의 모든 상품 키 = 메일 이름표와 같은 글', () => {
    const LOCALES = { ko: koJson, en: enJson, ja: jaJson, zh: zhJson } as Record<string, { mypage: { productLabels: Record<string, string> } }>;
    for (const lang of LANGS) {
      const labels = LOCALES[lang].mypage.productLabels;
      for (const key of ['tour_seoul_night', 'charter_multiday', 'charter_transfer', 'tour_hourly', 'cart']) {
        expect(labels[key], `${lang}/${key}`).toBeTruthy();
      }
      for (const [key, value] of Object.entries(labels)) {
        if (key === 'ai_planner_full') continue; // 화면은 가격을 끼운다
        expect(customerServiceLabel({ product: key }, lang), `${lang}/${key}`).toBe(value);
      }
    }
  });
});

describe('저장한 손님 언어를 먼저 쓴다 (2026-12-13 — 이름·메일 짐작은 없을 때만)', () => {
  const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
  it('4일 전 알림·후기 요청 크론: b.language 가 지원 언어면 그것', () => {
    for (const f of ['api/_crons/refund-reminder.js', 'api/_crons/review-request.js']) {
      expect(src(f), f).toContain("['ko', 'en', 'ja', 'zh'].includes(b.language) ? b.language : detectLanguage(");
    }
  });
  it('재처리 2곳·수동 결제 확정이 처리기에 language 를 넘기고, 수동 확정은 bookings 에도 옮긴다', () => {
    expect(src('api/admin-replay-booking-notifications.js')).toContain('language: booking.language || undefined');
    expect(src('api/admin-scan-suspect-bookings.js')).toContain('language: b.language || undefined');
    const confirm = src('api/_shared/booking-confirm.js');
    expect(confirm).toContain("language: ['ko', 'en', 'ja', 'zh'].includes(pending.language) ? pending.language : null");
    expect(confirm).toContain('language: booking.language || undefined');
  });
});

describe('마이페이지 포인트 내역 (2026-12-13)', () => {
  it('결제 적립 문장의 상품 코드를 손님 언어 이름으로, 모르는 코드는 원문 그대로', async () => {
    await loadLocale('ko');
    expect(describePointLog('Booking confirmed: tour_seoul_night $68', 'en')).toBe('Booking confirmed — Seoul Night Tour ($68)');
    expect(describePointLog('Booking confirmed: tour_seoul_night $68', 'ko')).toBe('예약 확정 적립 — 서울 나이트투어 ($68)');
    expect(describePointLog('Booking confirmed: xyz_unknown $5', 'en')).toBe('Booking confirmed: xyz_unknown $5');
    expect(describePointLog('Booking confirmed: ai_planner_full $5', 'en')).toBe('Booking confirmed — AI Planner ($5)');
    expect(describePointLog('Booking confirmed: ai_planner_full $5', 'ko')).toBe('예약 확정 적립 — AI 플래너 ($5)');
    // 공항·콤보 = 회원 예약 목록과 같은 규칙(prettyProductLabel)
    expect(describePointLog('Booking confirmed: airport_seoul_central $60', 'en')).toBe(`Booking confirmed — ${enJson.mypage.airportPrefix}seoul central ($60)`);
    expect(describePointLog('Booking confirmed: combo_airport_seoul $300', 'en')).toBe(`Booking confirmed — ${enJson.mypage.comboPackage} ($300)`);
  });
});

describe('손님 메일 상품 칸 (2026-12-13 형제 길)', () => {
  it('수동 결제 확정 메일 글자 부분: & 가 든 투어 이름을 &amp; 로 두지 않는다', () => {
    const mail = buildManualPaymentEmail('confirmed', { productType: 'charter_seoul_suburb', memo: 'Tour: Incheon & Ganghwa Island Tour | 2 pax | EN driver', language: 'en', bookingRef: 'CT-1' });
    expect(mail.html).toContain('Incheon &amp; Ganghwa Island Tour');
    expect(mail.text).toContain('Incheon & Ganghwa Island Tour');
    expect(mail.text).not.toContain('&amp;');
  });

  it('수동 결제 확정 메일: 코드 대신 손님 언어 이름', () => {
    const mail = buildManualPaymentEmail('confirmed', { productType: 'tour_seoul_night', language: 'ja', bookingRef: 'CT-1', priceKRW: 1000 });
    expect(mail.html).toContain('ソウル ナイトツアー');
    expect(mail.html).not.toContain('tour_seoul_night');
    expect(mail.text).not.toContain('tour_seoul_night');
  });
});

describe('customerVehicleLabel', () => {
  it('알려진 값은 읽기 좋은 이름, 모르는 값은 그대로', () => {
    for (const v of ['staria', 'Staria', 'staria_9', '스타리아']) expect(customerVehicleLabel(v)).toBe('Hyundai Staria');
    expect(customerVehicleLabel('sprinter')).toBe('Sprinter');
    expect(customerVehicleLabel('van')).toBe('van');
    expect(customerVehicleLabel('')).toBe('');
  });
});
