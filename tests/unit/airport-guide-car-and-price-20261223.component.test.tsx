// @vitest-environment jsdom
/**
 * Astra 2026-12-23 on PR #1638: the plan page's airport guide named one car and priced another, showed the
 * Incheon → Seoul amount for every airport, and the airport picks ignored the suitcases.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AirportToLodgingGuide } from '../../src/pages/PlanDetailPage/components/AirportToLodgingGuide';
import { airportPriceZone, isIncheonToSeoul } from '../../src/lib/airportZone.js';
import { AREX_EXPRESS, nightContact, pickDepartureTransport, pickRecommendedTransport } from '../../api/_ai_core/agents/RouteAgent.js';
import { selfHealArrivalGuide } from '../../api/_ai_core/planPersister.js';
import { loadSupportManual } from '../../api/_shared/support-manual.js';
import { HELD_PRICES } from '../../api/_shared/support-manual-prices.js';
import spec from '../../src/data/pricing_spec.json';

void React;
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: {}, changeLanguage: () => {} }) }));
vi.mock('@/lib/analytics', () => ({ trackAdClick: () => {} }));
afterEach(cleanup);

const ATP = spec.airport_transfer_prices as unknown as Record<string, { priceKRW: number; durationMin: number }>;
const won = (n: number) => `₩${n.toLocaleString('en-US')}`;
const show = (input: Record<string, unknown>) => {
  render(<MemoryRouter><AirportToLodgingGuide plan={{ input: { arrival_time: '10:00', regions: ['Seoul'], ...input } } as never} /></MemoryRouter>);
  return document.body.textContent || '';
};
const ICN = { arrival_airport: 'ICN_T1', hotel_address: '서울 중구 명동역' };

describe('airport guide: one car for the name and the price', () => {
  it('4 guests with 7 suitcases read the Sprinter and its price, with 6 the Staria', () => {
    const seven = show({ ...ICN, pax: 4, luggage: { large: 7 } });
    expect(seven).toContain('Sprinter');
    expect(seven).toContain(won(ATP['seoul-central'].priceKRW * 2));
    expect(seven).not.toContain(won(ATP['seoul-central'].priceKRW));
    cleanup();
    const six = show({ ...ICN, pax: 4, luggage: { large: 6 } });
    expect(six).toContain('Staria');
    expect(six).toContain(won(ATP['seoul-central'].priceKRW));
  });
  it('a bus party and a night pickup (surcharge) show no charter amount', () => {
    expect(show({ ...ICN, pax: 16 })).not.toMatch(/₩(124,800|249,600)/);
    cleanup();
    expect(show({ ...ICN, pax: 4, arrival_time: '18:00' })).not.toContain('₩124,800');
  });
});

describe('airport guide: amount and minutes of the real leg only', () => {
  it('Gimhae → Busan shows the Busan row and no Seoul train or bus', () => {
    const text = show({ arrival_airport: 'PUS', hotel_address: '부산 해운대구 해운대역', regions: ['부산'], pax: 4 });
    expect(text).toContain(won(ATP['busan-metro'].priceKRW));
    expect(text).toContain(`${ATP['busan-metro'].durationMin} min`);
    expect(text).not.toMatch(/AREX Express Train|Airport Limousine Bus|₩124,800|₩60,000|60 min/);
  });
  it('Gangnam has its own row', () => {
    const text = show({ ...ICN, hotel_address: '서울 강남구 강남역', pax: 4 });
    expect(text).toContain(won(ATP['seoul-gangnam'].priceKRW));
    expect(text).not.toContain('₩60,000');
  });
  it('a leg the table does not name shows no charter amount or minutes', () => {
    const text = show({ arrival_airport: 'CJU', hotel_address: '제주 서귀포시 중문관광단지', regions: ['제주'], pax: 4 });
    expect(text).toContain('Book CocoTrip Charter');
    expect(text).not.toMatch(/₩|\d+ min/);
  });
  it('the lodging decides, never the first city of the trip', () => {
    const unseo = show({ ...ICN, hotel_address: '인천 중구 운서동', pax: 2 });
    expect(unseo).not.toMatch(/AREX Express Train|Airport Limousine Bus|₩|\d+ min/);
    cleanup();
    const gyeongju = show({ arrival_airport: 'PUS', hotel_address: '경주시 보문로', regions: ['부산'], pax: 4 });
    expect(gyeongju).not.toMatch(/₩|\d+ min/);
  });
  it('the express train shows the minutes of the arrival terminal and one fare everywhere', () => {
    const t2 = show({ ...ICN, arrival_airport: 'ICN_T2', pax: 2 });
    expect(t2).toContain('51 min');
    expect(t2).toContain('₩13,000');
    expect(t2).not.toContain('43 min');
    cleanup();
    expect(show({ ...ICN, pax: 2 })).toContain('43 min');
    cleanup();
    // Terminal unknown: both times on the screen, the longer one in a schedule.
    expect(show({ ...ICN, arrival_airport: 'ICN', pax: 2 })).toContain('43–51 min');
    expect(AREX_EXPRESS.ICN.express_min).toBe(51);
    for (const [airport, min] of [['ICN T1', 43], ['ICN T2', 51], ['ICN', 51]] as const) {
      const plan: Record<string, unknown> = {};
      selfHealArrivalGuide(plan, airport);
      expect(JSON.stringify(plan)).toContain(`"arex_express":{"price_krw":13000,"duration_min":${min},`);
    }
    expect(AREX_EXPRESS.ICN_T2.express_min).toBe(51);
    for (const file of ['api/_ai_core/buildPrompt.js', 'api/_ai_core/planPersister.js', 'api/_ai_core/agents/RouteAgent.js']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/(?:price_krw: |₩|FARE_KRW = )9,?500/);
    }
  });
  it('zones: a Seoul or Busan district by its full name, or one of our area names alone; nothing else is guessed', () => {
    const zone = (lodging: string, airport = 'ICN') => airportPriceZone({ airport, lodging });
    for (const lodging of ['서울 종로구 세종대로 175', '서울특별시 중구 명동길 14', '175 Sejong-daero, Jongno-gu, Seoul', 'L7 Myeongdong, 137 Toegye-ro, Jung-gu, Seoul',
      '종로구 평창문화로', '钟路区 平昌洞 123', '首尔 龙山区 梨泰院路', 'ソウル 龍山区', 'myeongdong', 'Myeongdong', 'Myeongdong, Seoul', 'Seoul Hongdae', '서울 명동', '명동', '首尔明洞', 'ソウル 明洞', 'jongno']) {
      expect(zone(lodging), lodging).toBe('seoul-central');
      expect(isIncheonToSeoul({ airport: 'ICN', lodging }), lodging).toBe(true);
    }
    for (const lodging of ['gangnam', '서울 강남구 강남역', '강남구 테헤란로 152', '서울 송파구 잠실역', '首尔 江南区', 'Songpa-gu, Seoul']) expect(zone(lodging), lodging).toBe('seoul-gangnam');
    // In Seoul, but the table has no row: train and bus, no charter amount.
    for (const lodging of ['서울 마포구 양화로 45', 'Lotte Hotel, 30 Eulji-ro, Jung-gu, Seoul', 'ソウル 中区', '首尔市中区', 'Seoul, Jung-gu', '30 Eulji-ro, Jung-gu, Seoul 04533, South Korea', '서울특별시 강서구 하늘길', '영등포구 여의대로']) {
      expect(zone(lodging), lodging).toBeNull();
      expect(isIncheonToSeoul({ airport: 'ICN', lodging }), lodging).toBe(true);
    }
    for (const lodging of ['광명시 광명동', '원주시 명동', '原州 明洞', '전주시 명동길 3', '명동길 3', 'Gwangmyeong-dong', 'Wonju Myeongdong', '光明洞', '목포 용산',
      '首尔板桥希尔顿逸林酒店（城南市）', '首尔板桥希尔顿逸林酒店', 'DoubleTree by Hilton Seoul Pangyo', '부산 서울호텔', '부산 중구 서울호텔', 'プサン 中区 ソウルホテル', 'プサン ソウル 中区', '釜山市中区 ソウルホテル', 'Jung-gu Seoul Hotel', '중구 서울호텔', 'テグ 中区 ソウルホテル', 'プサン明洞', 'Suwon Seoul Hotel', '인천 중구 운서동',
      '평창문화로 123', '平昌洞 123', '경기도 오산시 부산동', '부산 해운대구', '강릉시 교동', 'Grand Hotel', '부산 명동', '']) {
      expect(zone(lodging), lodging).toBeNull();
      expect(isIncheonToSeoul({ airport: 'ICN', lodging }), lodging).toBe(false);
    }
    for (const lodging of ['부산 해운대구 우동', '부산광역시 서구 송도해변로', 'haeundae', '부산 해운대', 'Haeundae, Busan', '30 Haeundae-ro, Haeundae-gu, Busan', '釜山 海云台区']) expect(zone(lodging, 'PUS'), lodging).toBe('busan-metro');
    for (const lodging of ['경기도 오산시 부산동', '대구 중구 동성로', '경주시 보문로', '서울 중구', '서울 해운대']) expect(zone(lodging, 'PUS'), lodging).toBeNull();
    for (const airport of ['GMP', 'CJU', 'TAE', '']) for (const lodging of ['명동', '제주시', '부산']) expect(zone(lodging, airport)).toBeNull();
    for (const key of ['seoul-central', 'seoul-gangnam', 'busan-metro']) {
      expect(ATP[key]?.priceKRW).toBeGreaterThan(0);
      expect(HELD_PRICES).not.toContain(key);
    }
  });
});

describe('server picks count the suitcases on arrival and departure', () => {
  const day = { leaveHHMM: '14:00', paxCount: 4, region: 'seoul', airportKey: 'ICN' };
  it('7 suitcases → Sprinter in four languages, 6 → Staria; nobody promises to load everything', () => {
    for (const pick of [pickRecommendedTransport, pickDepartureTransport]) {
      const seven = pick({ ...day, luggage: { large: 4, medium: 2, small: 1 } }) as Record<string, string>;
      const six = pick({ ...day, luggage: { large: 6 } }) as Record<string, string>;
      for (const key of ['reason_ko', 'reason_en', 'reason_ja', 'reason_zh']) {
        expect(seven[key]).toMatch(/스프린터|Sprinter|スプリンター/);
        expect(six[key]).toMatch(/스타리아|Staria|スタリア/);
        expect(six[key]).not.toMatch(/모든 짐|all bags|全荷物|所有行李/);
      }
    }
    for (const l of ['ko', 'en', 'ja', 'zh']) expect(readFileSync(`src/i18n/locales/${l}.json`, 'utf8')).not.toMatch(/모든 짐 적재|loads all luggage|全荷物を積載|装载全部行李/);
  });
  it('the price follows the same car', () => {
    vi.stubEnv('FEATURE_CHARTER_HERO_PRICE', 'true');
    try {
      expect(pickRecommendedTransport({ ...day, luggage: { large: 7 } }).est_price_krw).toBe(ATP['seoul-central'].priceKRW * 2);
      expect(pickRecommendedTransport({ ...day, luggage: { large: 6 } }).est_price_krw).toBe(ATP['seoul-central'].priceKRW);
      expect(pickDepartureTransport({ ...day, luggage: { large: 7 } })?.est_price_krw).toBe(ATP['seoul-central'].priceKRW * 2);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe('texts that do not know the party', () => {
  it('the night WhatsApp line names no seat count', () => {
    for (const l of ['ko', 'en', 'ja', 'zh']) expect(nightContact(l).text).not.toMatch(/7[~–〜-]9/);
  });
  it('the charter page sends name-sign bookings to our team for the meeting spot', () => {
    const words = { ko: '이름 팻말', en: 'name sign', ja: 'お名前のボード', zh: '接机牌' };
    const page = readFileSync('src/components/charter/CharterSeoInfo.tsx', 'utf8').split('\n').filter((line) => /10번 출구|Exit 10|10番出口|10号出口/.test(line));
    expect(page).toHaveLength(4);
    Object.values(words).forEach((word, i) => expect(page[i]).toContain(word));
  });
  it('a flat transfer price is not a promise of no extra-time fee, and Sokcho is never quoted', () => {
    const page = readFileSync('src/components/charter/CharterSeoInfo.tsx', 'utf8');
    expect(page).not.toMatch(/추가 청구가 없습니다|nothing is added afterwards|追加請求はありません|不会追加收费/);
    expect(page.match(/\$\{stariaHour\}/g)).toHaveLength(4);
    expect(page.match(/\$\{sprinterHour\}/g)).toHaveLength(4);
    const change = loadSupportManual().find((item) => item.id === 'CHAR-8');
    for (const l of ['ko', 'en', 'ja', 'zh'] as const) expect(change?.[l]).toContain('90');
    expect(readFileSync('api/chat.js', 'utf8')).not.toMatch(/Sokcho: ₩/);
  });
});
