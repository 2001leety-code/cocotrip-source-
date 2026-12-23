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
import { curatedStariaKRW as serverCurated } from '../../api/_shared/charter-transfer-price.js';

// 거리표의 길 → 요금표의 상품. 요금표에 새 길을 넣으면 여기에도 넣는다.
const ROUTES: Record<string, string> = {
  'ICN→SEL_METRO': 'seoul-central',
  'ICN→SEL_GANGNAM': 'seoul-gangnam',
  'ICN→SUWON': 'suwon-yongin',
  'ICN→GAPYEONG': 'gapyeong-nami',
  'ICN→CHUNCHEON': 'chuncheon',
  'ICN→PYEONGCHANG': 'pyeongchang-yongpyong',
  'ICN→GANGNEUNG': 'gangneung-sokcho',
  'ICN→SOKCHO': 'gangneung-sokcho',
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

  it('운영자가 정한 값(2026-12-23, 다른 업체 평균)과 달러 값', () => {
    const table = (web as unknown as { airport_transfer_prices: Record<string, { priceKRW: number; priceUSD: number }> }).airport_transfer_prices;
    const set = { 'seoul-central': [131000, 97], 'gimpo-seoul-central': [107000, 79], 'gimpo-seoul-gangnam': [117000, 87], 'jeju-metro': [134000, 99], 'gangneung-sokcho': [364000, 270] };
    for (const [key, [krw, usd]] of Object.entries(set)) expect([table[key].priceKRW, table[key].priceUSD], key).toEqual([krw, usd]);
  });

  it('챗봇 글의 공항 요금이 요금표와 같다', () => {
    const chat = readFileSync('api/chat.js', 'utf8');
    const said = { 'Seoul central': 'seoul-central', Gangnam: 'seoul-gangnam', 'Gapyeong/Nami': 'gapyeong-nami', 'Gangneung/Sokcho': 'gangneung-sokcho' };
    for (const [name, key] of Object.entries(said)) {
      expect(chat, name).toContain(`- Airport ${name}: ₩${(web as unknown as Spec).airport_transfer_prices[key].priceKRW!.toLocaleString('en-US')}`);
    }
  });
});
