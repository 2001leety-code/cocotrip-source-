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
import { PLACE_FACTS, placeFeeKrw } from '../../api/_shared/place-facts.js';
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
  it('차터 견적 — 값은 사실표(api/_shared/place-facts.js)에서 온다', () => {
    expect(placeFeeKrw('불국사')).toBe(0);
    expect(placeFeeKrw('석굴암')).toBe(0);
  });
  it('AI 플랜이 읽는 장소 표', () => {
    const text = JSON.stringify(spots);
    for (const name of ['불국사', '석굴암', '불국사 청운교 백운교']) {
      expect(text).toMatch(new RegExp(`"name":"${name}",[^{}]*?"priceRange":"free"`));
    }
  });
});

it('경복궁은 화요일이 공휴일이면 연다는 말을 투어 안내가 네 언어로 한다 (사실표와 같게)', () => {
  expect(PLACE_FACTS['경복궁'].closed).toContain('공휴일이면 열고');
  const note = TOURS.find((t) => t.id === 'tour-seoul-city')!.highlights.map((h) => h.text).find((t) => t.ko.startsWith('경복궁은 화요일'))!;
  for (const [lang, word] of [['ko', '공휴일이면 열고'], ['en', 'public holiday, it opens'], ['ja', '祝日の場合は開き'], ['zh', '公众假日则开放']] as const) expect(note[lang], lang).toContain(word);
});
