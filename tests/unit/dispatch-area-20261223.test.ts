/** 2026-12-23 수락 전 배차 글의 지역 이름: 표에 있는 이름만 돌려주고, 손님이 적은 글은 한 글자도 새지 않는다. 합성 주소만. */
import { describe, expect, it } from 'vitest';
import { DISPATCH_AREA_UNKNOWN, dispatchArea, dispatchAreaText } from '../../api/_shared/dispatch-area.js';
import pricing from '../../src/data/pricing_spec.json';

describe('dispatchArea', () => {
  it.each([
    ['L7 Fixture Myeongdong (137 Fixture-ro, Jung-gu, Seoul)', '서울 명동'],
    ['픽스처호텔 명동점', '서울 명동'],
    ['明洞フィクスチャーホテル', '서울 명동'],
    ['픽스처호텔 (서울특별시 마포구 픽스처로 1)', '서울 마포'],
    ['Fixture Stay (1 Fixture-daero, Songpa-gu, Seoul)', '서울 송파구'],
    ['Fixture Hotel Busan, Haeundae-gu, Busan', '부산 해운대'],
    ['픽스처호텔 (부산광역시 부산진구 픽스처로 1)', '부산진구'],
    ['Fixture Resort (Jeju-si, Jeju)', '제주시'],
    ['강원특별자치도 강릉시 픽스처로 1', '강릉'],
    ['경기도 용인시 처인구 픽스처로 1', '용인'],
    ['Fixture Hotel Seoul', '서울'],
    ['Seoul Station', '서울역'],
    ['Nami Island', '가평·남이섬'],
    ['ICN', '인천국제공항'],
    ['ICN T1', '인천국제공항 1터미널'],
    ['Incheon International Airport Terminal 2', '인천국제공항 2터미널'],
    ['SEL_METRO', '서울 시내'],
  ])('%s → %s', (typed, area) => expect(dispatchArea(typed)).toBe(area));

  it.each([
    ['픽스처시티호텔 김포공항점', '김포국제공항 근처'],
    ['픽스처시티호텔 김포공항점 (서울특별시 강서구 픽스처로 1)', '서울 강서구'],
    ['Fixture City Hotel Gimpo Airport', '김포국제공항 근처'],
    ['Fixture Hotel Incheon Airport T1, Incheon', '인천국제공항 근처'],
    ['픽스처카페 김포공항점', '김포국제공항 근처'],
    ['김포공항 국내선', '김포국제공항'],
    ['인천국제공항 제1여객터미널 (인천광역시 중구 픽스처로 1)', '인천국제공항 1터미널'],
  ])('공항 이름이 붙은 숙소·가게는 공항이 아니다: %s → %s', (typed, area) => expect(dispatchArea(typed)).toBe(area));

  it.each([
    ['경기도 광주시 오포읍 픽스처로 1', '경기 광주'], ['Fixture Resort, Gwangju-si, Gyeonggi-do', '경기 광주'],
    ['광주광역시 서구 픽스처로 1', '광주 서구'], ['Fixture Hotel, Gwangju', '광주'],
  ])('경기도 광주시와 광주광역시를 구별한다: %s → %s', (typed, area) => expect(dispatchArea(typed)).toBe(area));

  it('호텔 이름의 동네와 주소의 구가 다르면 주소를 따른다', () => {
    expect(dispatchArea('픽스처스테이 강남 (서울특별시 마포구 픽스처로 1)')).toBe('서울 마포');
    expect(dispatchArea('청주 강남호텔')).toBe('청주');
    expect(dispatchArea('광명동 어느 집')).not.toContain('명동');
  });

  it.each(['Fixture Hotel', 'My place, call +82 1000000000', 'CUSTOM', '', undefined, null, 3])('지역을 모르면 적힌 글 대신 까닭: %s', (typed) => {
    expect(dispatchArea(typed)).toBe('');
    expect(dispatchAreaText(typed)).toBe(DISPATCH_AREA_UNKNOWN);
  });

  it('차터 화면의 출발지·목적지 코드는 모두 이름이 있다', () => {
    const codes = new Set<string>();
    const walk = (v: unknown): void => {
      if (typeof v === 'string' && /^(ICN|GMP|PUS|CJU|TAE|CJJ|MWX|KWJ|RSU|USN|[A-Z]+_METRO)$/.test(v)) codes.add(v);
      if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { walk(k); walk(x); });
    };
    walk(pricing);
    expect(codes.size).toBeGreaterThan(5);
    for (const code of codes) expect(dispatchArea(code), code).not.toBe('');
  });
});
