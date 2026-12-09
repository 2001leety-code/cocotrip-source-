/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 LLM·가짜 네이버 스캐폴딩. */
/**
 * 링크 글에서 장소 뽑기·맞추기 (꼭 갈 곳 1차 A2, 2026-12-09). 바깥 요청 0 — LLM·네이버·우리 자료 모두 가짜.
 * LLM 답은 검색어로만 쓴다 — 좌표·한글 이름·주소는 우리 자료·네이버 것. 응답에 식이 근거 칸이 없다.
 */
import { describe, it, expect, vi } from 'vitest';
import { matchLinkPlaces } from '../../api/_shared/linkPlaceMatch.js';
import { sanitizeMustVisitPlaces } from '../../api/_shared/mustVisitPlaces.js';

const llm = (places: unknown, wrap = (s: string) => s) => ({
  generateContent: vi.fn(async (..._a: any[]) => ({ response: { text: () => wrap(JSON.stringify({ places })) } })),
});
const row = (title: string, address: string, lat: number, lng: number, category = '한식') => ({ title, address, roadAddress: address, category, lat, lng });
const naver = (byQuery: Record<string, any[]>) => vi.fn(async (q: string, _o?: any) => byQuery[q] || []);
const NO_OUR = { food: [], attractions: [] };
const ALLOWED = ['id', 'name', 'nameKo', 'category', 'address', 'lat', 'lng', 'city', 'source', 'rating', 'photo', 'evidence', 'inTripCity', 'alternatives'];

function expectCleanPlaces(places: any[]) {
  for (const p of places) {
    for (const k of Object.keys(p)) expect(ALLOWED).toContain(k);
    expect(Object.keys(p).filter((k) => /diet|halal|vegan|verif|certif|claim|tag/i.test(k))).toEqual([]);
    const [nine] = sanitizeMustVisitPlaces([p]);
    expect(nine).toBeTruthy();
    for (const k of Object.keys(nine)) expect(nine[k]).toEqual(p[k]);
    expect(typeof p.evidence).toBe('string');
    expect(typeof p.inTripCity).toBe('boolean');
    expectCleanPlaces(p.alternatives || []);
  }
}

const DAK = { name: 'Jinokhwa Dakhanmari', queryKo: '진옥화할매원조닭한마리', area: '종로', evidence: 'best dakhanmari in Jongno' };

describe('matchLinkPlaces — 글 → LLM 1번 → 네이버', () => {
  it('이름도 같고 지역도 맞음 → ok, 손님 이름 = 글의 원문 이름, 한글 이름·주소·좌표 = 네이버', async () => {
    const model = llm([DAK]);
    const search = naver({ 진옥화할매원조닭한마리: [row('진옥화할매원조닭한마리', '서울특별시 종로구 종로40가길 18', 37.5703, 127.0045, '한식>닭요리')] });
    const r = await matchLinkPlaces({ text: 'caption', cities: ['seoul'], language: 'en', model, naverSearch: search, ourData: NO_OUR });
    expect(r.status).toBe('ok');
    expect(r.places).toHaveLength(1);
    expect(r.places[0]).toMatchObject({ name: 'Jinokhwa Dakhanmari', nameKo: '진옥화할매원조닭한마리', source: 'naver', lat: 37.5703, city: 'seoul', inTripCity: true, evidence: 'best dakhanmari in Jongno' });
    expect(r.places[0].alternatives).toBeUndefined();
    expect(model.generateContent).toHaveBeenCalledTimes(1);
    expectCleanPlaces(r.places);
  });

  it('이름만 비슷하고 지점이 다름 → candidates + alternatives', async () => {
    const search = naver({ 진옥화할매원조닭한마리: [
      row('진옥화할매원조닭한마리 2호점', '서울특별시 중구 을지로 1', 37.566, 126.98),
      row('진옥화 닭한마리', '경기도 고양시 덕양구 1', 37.65, 126.83),
    ] });
    const r = await matchLinkPlaces({ text: 'caption', cities: ['seoul'], language: 'en', model: llm([DAK]), naverSearch: search, ourData: NO_OUR });
    expect(r.status).toBe('candidates');
    expect(r.places[0].nameKo).toBe('진옥화할매원조닭한마리 2호점');
    expect(r.places[0].alternatives.map((a: any) => a.nameKo)).toEqual(['진옥화 닭한마리']);
    expectCleanPlaces(r.places);
  });

  it('영어 가게 이름 Wolsongjeong: LLM 의 한글 검색어로 네이버를 찾고, 엉뚱한 지역 가게는 ok 가 되지 않는다', async () => {
    const search = naver({ 월송정: [row('월송정', '강원특별자치도 고성군 토성면 1', 38.25, 128.56)] });
    const r = await matchLinkPlaces({
      text: 'Wolsongjeong is a must', cities: ['seoul'], language: 'en',
      model: llm([{ name: 'Wolsongjeong', queryKo: '월송정', area: '', evidence: 'Wolsongjeong is a must' }]), naverSearch: search, ourData: NO_OUR,
    });
    expect(search).toHaveBeenCalledWith('월송정', expect.anything());
    expect(r.status).not.toBe('ok');
    expect(r.places[0]).toMatchObject({ nameKo: '월송정', inTripCity: false });
  });

  it('장소 20곳짜리 글 → 5곳만, LLM 호출 1번', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `Place ${i}`, queryKo: `장소${i}`, area: '', evidence: '' }));
    const byQuery = Object.fromEntries(many.map((m, i) => [m.queryKo, [row(m.queryKo, '서울특별시 마포구 1', 37.55 + i / 1000, 126.92)]]));
    const model = llm(many);
    const search = naver(byQuery);
    const r = await matchLinkPlaces({ text: 'x', cities: ['seoul'], language: 'en', model, naverSearch: search, ourData: NO_OUR });
    expect(r.places).toHaveLength(5);
    expect(model.generateContent).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(5);
  });

  it('LLM 답이 코드 울타리에 싸여 와도 읽고, JSON 이 아니면 not_found (던지지 않음)', async () => {
    const search = naver({ 진옥화할매원조닭한마리: [row('진옥화할매원조닭한마리', '서울특별시 종로구 1', 37.57, 127.0)] });
    const fenced = await matchLinkPlaces({ text: 'x', cities: ['seoul'], language: 'en', model: llm([DAK], (s) => '```json\n' + s + '\n```'), naverSearch: search, ourData: NO_OUR });
    expect(fenced.status).toBe('ok');
    const junk = { generateContent: vi.fn(async () => ({ response: { text: () => 'sorry, no JSON here' } })) };
    expect(await matchLinkPlaces({ text: 'x', cities: ['seoul'], language: 'en', model: junk, naverSearch: search, ourData: NO_OUR })).toEqual({ status: 'not_found', places: [] });
  });

  it('LLM 이 던지면 그대로 던진다(끝점이 503 으로 바꾼다)', async () => {
    const bad = { generateContent: vi.fn(async () => { throw Object.assign(new Error('limit'), { code: 'LLM_DAILY_LIMIT' }); }) };
    await expect(matchLinkPlaces({ text: 'x', cities: [], language: 'en', model: bad, naverSearch: naver({}), ourData: NO_OUR })).rejects.toMatchObject({ code: 'LLM_DAILY_LIMIT' });
  });

  it('네이버 실패(null)·0건 → not_found', async () => {
    const r = await matchLinkPlaces({ text: 'x', cities: ['seoul'], language: 'en', model: llm([DAK]), naverSearch: vi.fn(async () => null), ourData: NO_OUR });
    expect(r).toEqual({ status: 'not_found', places: [] });
  });
});

describe('matchLinkPlaces — 도시 안/밖 (주소가 여행 도시에 속하거나 중심 60km 안)', () => {
  const one = (q: string, r: any) => naver({ [q]: [r] });
  it('부산 장소 + cities seoul → inTripCity false (지역이 맞으면 ok)', async () => {
    const r = await matchLinkPlaces({
      text: 'x', cities: ['seoul'], language: 'en', ourData: NO_OUR,
      model: llm([{ name: 'Haeundae Halmae Gukbap', queryKo: '해운대할매국밥', area: '부산', evidence: '' }]),
      naverSearch: one('해운대할매국밥', row('해운대할매국밥', '부산광역시 해운대구 1', 35.163, 129.163)),
    });
    expect(r.places[0]).toMatchObject({ inTripCity: false, city: 'busan' });
    expect(r.status).toBe('ok');
  });
  it('서울 중심 60km 안(수원) + cities seoul → inTripCity true', async () => {
    const r = await matchLinkPlaces({
      text: 'x', cities: ['seoul'], language: 'en', ourData: NO_OUR,
      model: llm([{ name: 'Hwaseong Haenggung', queryKo: '화성행궁', area: '', evidence: '' }]),
      naverSearch: one('화성행궁', row('화성행궁', '경기도 수원시 팔달구 정조로 825', 37.2819, 127.0137, '여행,명소>궁궐')),
    });
    expect(r.places[0].inTripCity).toBe(true);
  });
});

describe('matchLinkPlaces — 구글 지도 핀 (LLM 0번)', () => {
  const PIN = { name: 'Gwangjang Market', lat: 37.5701, lng: 126.9997 };
  it('우리 자료·네이버에 안 맞으면 링크 속 이름·좌표로 google_link, 분류·주소·한글 이름은 빈 글자', async () => {
    const model = llm([DAK]);
    const r = await matchLinkPlaces({ pin: PIN, cities: ['seoul'], language: 'en', model, naverSearch: naver({}), ourData: NO_OUR });
    expect(model.generateContent).not.toHaveBeenCalled();
    expect(r.status).toBe('ok');
    expect(r.places[0]).toMatchObject({ source: 'google_link', name: 'Gwangjang Market', nameKo: '', category: '', address: '', lat: 37.5701, lng: 126.9997, inTripCity: true });
    expectCleanPlaces(r.places);
  });
  it('네이버에 같은 이름이 1km 안에 있으면 네이버 것을 쓴다(먼 곳은 안 씀)', async () => {
    const pin = { name: '광장시장', lat: 37.5701, lng: 126.9997 };
    const near = await matchLinkPlaces({ pin, cities: ['seoul'], language: 'en', model: null, naverSearch: naver({ 광장시장: [row('광장시장', '서울특별시 종로구 창경궁로 88', 37.57, 126.9996, '시장')] }), ourData: NO_OUR });
    expect(near.places[0]).toMatchObject({ source: 'naver', nameKo: '광장시장', address: '서울특별시 종로구 창경궁로 88' });
    const far = await matchLinkPlaces({ pin, cities: ['seoul'], language: 'en', model: null, naverSearch: naver({ 광장시장: [row('광장시장', '부산광역시 1', 35.1, 129.0)] }), ourData: NO_OUR });
    expect(far.places[0].source).toBe('google_link');
  });
  it('핀이 한국 밖이면 not_found', async () => {
    const r = await matchLinkPlaces({ pin: { name: 'Tokyo Tower', lat: 35.65, lng: 139.74 }, cities: ['seoul'], language: 'en', model: null, naverSearch: naver({}), ourData: NO_OUR });
    expect(r).toEqual({ status: 'not_found', places: [] });
  });
});

describe('matchLinkPlaces — 우리 자료', () => {
  const OUR = {
    food: [{
      name: '한식왕비집 을지로점', nameEn: 'Hansik Wangbijip Euljiro Branch', address: '서울특별시 중구 명동7길 21', lat: 37.5646, lng: 126.9838,
      rating: 4.8, reviewCount: 2334, cuisine: 'Korean', cuisineKo: '한식', tag: 'halal', placeId: 'ChIJabc', city: 'seoul',
      dietary_claim: 'halal', certification_type: 'KMF', verification_status: 'verified', dietary_status: 'muslim_friendly', allergens: { nuts: false },
    }],
    attractions: [{ key: 'gyeongbokgung', name: { ko: '경복궁', en: 'Gyeongbokgung Palace' }, theme: 'palace', city: 'seoul', lat: 37.5796, lng: 126.977, rating: 4.7 }],
  };

  it('친화·인증 등급 식당이 와도 places 에 식이 근거 칸이 없다. 우리 자료에서 온 곳만 rating 이 있다', async () => {
    const search = naver({ 진옥화할매원조닭한마리: [row('진옥화할매원조닭한마리', '서울특별시 종로구 1', 37.57, 127.0)] });
    const r = await matchLinkPlaces({
      text: 'x', cities: ['seoul'], language: 'en', ourData: OUR, naverSearch: search,
      model: llm([{ name: 'Hansik Wangbijip', queryKo: '한식왕비집 을지로점', area: '', evidence: 'halal friendly!' }, DAK]),
    });
    expect(r.status).toBe('ok');
    const ours = r.places.find((p: any) => p.source === 'our_data');
    expect(ours).toMatchObject({ id: 'food:ChIJabc', name: 'Hansik Wangbijip Euljiro Branch', nameKo: '한식왕비집 을지로점', rating: 4.8, city: 'seoul' });
    expect(ours.category.startsWith('음식점')).toBe(true);
    const fromNaver = r.places.find((p: any) => p.source === 'naver');
    expect(fromNaver).not.toHaveProperty('rating');
    expect(fromNaver).not.toHaveProperty('photo');
    expect(search).toHaveBeenCalledTimes(1); // 우리 자료에서 찾은 곳은 네이버를 안 부른다
    expectCleanPlaces(r.places);
  });

  it('한국어 화면이면 우리 자료 이름도 한글, 관광 자료도 찾는다', async () => {
    const r = await matchLinkPlaces({ text: 'x', cities: ['seoul'], language: 'ko', ourData: OUR, naverSearch: naver({}), model: llm([{ name: 'Gyeongbokgung Palace', queryKo: '', area: '', evidence: '' }]) });
    expect(r.places[0]).toMatchObject({ id: 'attr:gyeongbokgung', name: '경복궁', nameKo: '경복궁', source: 'our_data' });
    expectCleanPlaces(r.places);
  });

  it('우리 자료 이름이 같아도 여행 도시 밖·지역 불일치면 우리 자료로 확정하지 않는다', async () => {
    const r = await matchLinkPlaces({ text: 'x', cities: ['busan'], language: 'en', ourData: OUR, naverSearch: naver({}), model: llm([{ name: 'Gyeongbokgung', queryKo: '경복궁', area: '', evidence: '' }]) });
    expect(r.places.filter((p: any) => p.source === 'our_data')).toEqual([]);
  });
});
