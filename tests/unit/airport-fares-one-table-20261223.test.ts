/**
 * 공항 요금은 요금표(airport_transfer_prices) 하나 (2026-12-23).
 * 김포→서울이 요금표 90,000 / 차터 공항 카드 100,000 / 도시 이동 73,150 원으로 갈렸다. 거리표에 값이 비어 있으면
 * 화면과 서버가 저마다 거리로 계산했기 때문이다. 요금표에 있는 길은 거리표에도 같은 값이 있어야 한다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import web from '../../src/data/pricing_spec.json';
import api from '../../api/_pricing_spec.json';
import { curatedStariaKRW } from '../../src/lib/transferQuote';
import { SAME_FARE_ZONES } from '../../api/_shared/quick-book-form.js';
import { loadDraftEntries } from '../../api/_shared/support-manual-draft.js';
import { HELD_PRICES } from '../../api/_shared/support-manual-prices.js';
import { curatedStariaKRW as serverCurated } from '../../api/_shared/charter-transfer-price.js';

// 거리표의 길 → 요금표의 상품. 요금표에 새 길을 넣으면 여기에도 넣는다.
const ROUTES: Record<string, string> = {
  'ICN→SEL_METRO': 'seoul-central',
  'ICN→SEL_GANGNAM': 'seoul-gangnam',
  'ICN→SUWON': 'suwon-yongin',
  'ICN→GAPYEONG': 'gapyeong-nami',
  'ICN→CHUNCHEON': 'chuncheon',
  'ICN→PYEONGCHANG': 'pyeongchang-yongpyong',
  'ICN→GANGNEUNG': 'gangneung',
  'ICN→SOKCHO': 'sokcho',
  'ICN→BUSAN': 'busan',
  'GMP→SEL_METRO': 'gimpo-seoul-central',
  'GMP→SEL_GANGNAM': 'gimpo-seoul-gangnam',
  'PUS→BUS_METRO': 'busan-metro',
  'CJU→JEJU_METRO': 'jeju-metro',
};
type Spec = { distance_matrix: Record<string, { priceKRW?: number }>; airport_transfer_prices: Record<string, { priceKRW?: number }> };

describe('같은 길의 공항 요금은 하나다', () => {
  for (const [name, spec] of [['화면', web], ['서버', api]] as unknown as [string, Spec][]) {
    it.each(Object.entries(ROUTES))(`${name} %s = %s`, (route, product) => {
      expect(spec.distance_matrix[route].priceKRW).toBe(spec.airport_transfer_prices[product].priceKRW);
    });
    it(`${name}: 요금표의 모든 상품이 길과 이어져 있다`, () => {
      const products = Object.keys(spec.airport_transfer_prices).filter((key) => key !== 'comment');
      expect([...new Set(Object.values(ROUTES))].sort()).toEqual(products.sort());
    });
  }

  it('도시 이동도 요금표 값에서 시작한다', () => {
    for (const [route, product] of Object.entries(ROUTES)) {
      const [from, to] = route.split('→');
      const price = (web as unknown as Spec).airport_transfer_prices[product].priceKRW;
      expect(curatedStariaKRW(from, to), route).toBe(price);
      expect(serverCurated(api, from, to), route).toBe(price);
    }
  });

  it('운영자가 정한 값(2026-12-23)과 달러 값', () => {
    const table = (web as unknown as { airport_transfer_prices: Record<string, { priceKRW: number; priceUSD: number }> }).airport_transfer_prices;
    const set = { 'seoul-central': [131000, 97], 'gimpo-seoul-central': [107000, 79], 'gimpo-seoul-gangnam': [117000, 87], 'jeju-metro': [72800, 54], 'seoul-gangnam': [145600, 108], 'suwon-yongin': [150000, 111], 'gapyeong-nami': [208000, 154], chuncheon: [220000, 163], 'pyeongchang-yongpyong': [340000, 252], sokcho: [380000, 281], gangneung: [410000, 304], busan: [660000, 489] };
    for (const [key, [krw, usd]] of Object.entries(set)) expect([table[key].priceKRW, table[key].priceUSD], key).toEqual([krw, usd]);
  });

  it('서울 도심보다 싼 김포 출발 길이 없다 (더 먼데 싸면 안 된다)', () => {
    const city = curatedStariaKRW('GMP', 'SEL_METRO')!;
    for (const route of Object.keys((web as unknown as Spec).distance_matrix).filter((r) => r.startsWith('GMP→'))) {
      expect(curatedStariaKRW('GMP', route.split('→')[1]), route).toBeGreaterThanOrEqual(city);
    }
    expect(curatedStariaKRW('GMP', 'SUWON')).toBe(117000);
  });

  it('요금표에 줄이 없는 길은 왓츠앱 빠른 예약에도 값이 있다 (김포→수원)', () => {
    const table = [...Object.keys(ROUTES)];
    const extra = Object.entries((api as unknown as Spec).distance_matrix).filter(([route, row]) => /^(ICN|GMP|PUS|CJU)→/.test(route) && row.priceKRW && !table.includes(route)).map(([route]) => route);
    const covered = Object.entries(SAME_FARE_ZONES).flatMap(([airport, zones]) => Object.keys(zones).map((key) => `${airport}→${key.toUpperCase()}`));
    expect(extra.sort()).toEqual(covered.sort());
  });

  it('상담 답변의 공항 요금은 요금표에서 나오고, 챗봇 글에는 공항 요금을 따로 적지 않는다', () => {
    const entries = loadDraftEntries();
    const fares = (web as unknown as Spec).airport_transfer_prices;
    for (const key of Object.values(ROUTES).filter((k) => !HELD_PRICES.includes(k))) {
      const entry = entries.find((item) => item.id === `PRICE-${key.toUpperCase()}`);
      const won = `₩${fares[key].priceKRW!.toLocaleString('en-US')}`;
      for (const lang of ['ko', 'en', 'ja', 'zh'] as const) expect(entry![lang], `${key} ${lang}`).toContain(won);
    }
    const chat = readFileSync('api/chat.js', 'utf8');
    for (const { priceKRW } of Object.values(fares)) if (priceKRW) expect(chat).not.toContain(priceKRW.toLocaleString('en-US'));
  });
});
