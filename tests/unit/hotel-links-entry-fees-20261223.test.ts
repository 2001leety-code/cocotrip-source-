/**
 * 2026-12-23: 호텔 링크의 도시 숫자와 입장료 세 곳.
 *
 * 도시 숫자: 부산 손님은 몬트리올, 단양 손님은 중국 단양 호텔 목록으로 갔다. 값의 근거는 Trip.com 도시 화면 주소
 * (/hotels/<도시>-hotels-list-<숫자>/)다. 입장료: 고수동굴 11,000원(고수동굴 공식 요금표·한국관광공사),
 * 불국사·석굴암 무료(두 절 공식 안내, 2023-05-04부터).
 */
import { describe, expect, it } from 'vitest';
import { buildAccommodationLinks, buildHotelListLink, buildZoneHotelLink } from '@/config/affiliateLinks';
import { HOTELS } from '@/data/hotels';
import { TOURS } from '@/data/tours';
import web from '../../src/data/pricing_spec.json';
import api from '../../api/_pricing_spec.json';
import spots from '../../api/_korea_spots.json';

const cityOf = (url: string) => new URL(url).searchParams.get('city');

describe('Trip.com 호텔 링크는 한국 도시로 간다', () => {
  it.each([
    ['seoul', '274'], ['busan', '253'], ['jeju', '737'], ['gyeongju', '3675'],
    ['jeonju', '61380'], ['chuncheon', '35788'], ['danyang', '61294'], ['incheon', '410'],
  ])('%s → city=%s', (key, id) => {
    expect(cityOf(buildHotelListLink(key))).toBe(id);
    expect(cityOf(buildZoneHotelLink('역', key))).toBe(id);
  });

  it.each([['Busan', '253'], ['busan', '253'], [' BUSAN ', '253'], ['danyang', '61294'], ['Seoul', '274']])(
    '추천 숙소 링크: %s → city=%s', (region, id) => {
      expect(cityOf(buildAccommodationLinks('Hotel', region)[0].url)).toBe(id);
    });

  it('숙소 카드에도 예전 숫자가 없다', () => {
    const wrong = ['759', '1649', '3786', '3791', '238', '3701'];
    for (const h of HOTELS) expect(wrong, h.id).not.toContain(cityOf(h.affiliateUrl));
  });
});

describe('입장료는 공식 안내와 같다', () => {
  const fee = (id: string, name: string) => TOURS.find((t) => t.id === id)!.stops!.find((s) => s.name.ko === name)!.entry_fee_krw;
  it('투어 일정', () => {
    expect(fee('tour-danyang', '고수동굴')).toBe(11000);
    expect(fee('tour-gyeongju', '불국사')).toBe(0);
    expect(fee('tour-gyeongju', '석굴암')).toBe(0);
  });
  it('값 표 두 벌', () => {
    for (const spec of [web, api]) {
      const text = JSON.stringify(spec);
      expect(text).toContain('"불국사":0');
      expect(text).toContain('"석굴암":0');
    }
  });
  it('AI 플랜이 읽는 장소 표', () => {
    const text = JSON.stringify(spots);
    for (const name of ['불국사', '석굴암', '불국사 청운교 백운교']) {
      expect(text).toMatch(new RegExp(`"name":"${name}",[^{}]*?"priceRange":"free"`));
    }
  });
});
