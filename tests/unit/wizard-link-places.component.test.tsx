// @vitest-environment jsdom
/**
 * 꼭 갈 곳 1차 A5 (2026-12-09) — "가고 싶은 곳" 칸 화면 시험.
 * 지키는 것: [넣기] 전에는 안 들어간다 · 후보는 고른 뒤에만 · 고른 도시 밖은 손님이 정한다 · 실패는 한 줄(막지 않음)
 * · 5곳·중복·빼기 · 식이(conflict 막힘, unverified 노란 줄, 우리 자료 식당도 노란 줄) · 날짜 스위치.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WizardLinkPlaces } from '../../src/components/WizardForm/WizardLinkPlaces';
import { findLinkPlaces, linkPlacesBody, LINK_PLACES_TIMEOUT_MS, type LinkPlace, type LinkPlacesResult } from '../../src/components/WizardForm/linkPlacesApi';
import { LINK_PLACES_OPEN_DATE, isLinkPlacesOpen } from '../../src/pages/privacyVersions';
import { LINK_PLACES_OPEN_DATE as SERVER_OPEN_DATE } from '../../api/link-places.js';
import ko from '../../src/i18n/locales/ko.json';
import type { MustVisitPlace } from '../../src/pages/PlannerPage/lib/mustVisitPlaces';

afterEach(cleanup);

const P = ko.planner as unknown as Record<string, string>;
const place = (o: Partial<LinkPlace> = {}): LinkPlace => ({
  id: 'naver:1', name: 'Onion Anguk', nameKo: '어니언 안국', category: '카페,디저트', address: '서울 종로구 계동길 5',
  lat: 37.578, lng: 126.986, city: 'seoul', source: 'naver', evidence: 'cafe Onion in Anguk', inTripCity: true, ...o,
});
const nine = (o: Partial<MustVisitPlace> = {}): MustVisitPlace => ({
  id: 'naver:9', name: 'Somewhere', nameKo: '어딘가', category: '관광명소', address: '서울', lat: 37.5, lng: 127, city: 'seoul', source: 'naver', ...o,
});

function setup(opts: { result?: LinkPlacesResult; diets?: string[]; value?: MustVisitPlace[]; cityKeys?: string[] } = {}) {
  const findImpl = vi.fn(async () => opts.result || { status: 'ok' as const, places: [place()] });
  const onChange = vi.fn();
  const onAddCity = vi.fn();
  const utils = render(
    <WizardLinkPlaces p={P} language="en" cityKeys={opts.cityKeys || ['seoul']} diets={opts.diets || []}
      value={opts.value || []} onChange={onChange} onAddCity={onAddCity} findImpl={findImpl} />,
  );
  const search = async (text = 'https://www.instagram.com/p/abc/') => {
    fireEvent.change(screen.getByLabelText(P.linkPlacesInputLabel), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: P.linkPlacesFind }));
    await waitFor(() => expect(findImpl).toHaveBeenCalled());
  };
  return { ...utils, findImpl, onChange, onAddCity, search };
}

describe('WizardLinkPlaces — 넣기 전에는 안 들어간다', () => {
  it('찾으면 카드가 뜨고, [넣기]를 눌러야 onChange 가 9칸으로 불린다', async () => {
    const { search, onChange, findImpl } = setup();
    await search();
    expect(await screen.findByTestId('link-place-card')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(findImpl).toHaveBeenCalledWith('https://www.instagram.com/p/abc/', ['seoul'], 'en');
    fireEvent.click(screen.getByRole('button', { name: P.linkPlacesAdd }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const [next] = onChange.mock.calls[0];
    expect(next).toHaveLength(1);
    expect(Object.keys(next[0]).sort()).toEqual(['address', 'category', 'city', 'id', 'lat', 'lng', 'name', 'nameKo', 'source']);
  });

  it('[아니에요] → 카드만 사라지고 넣지 않는다', async () => {
    const { search, onChange } = setup();
    await search();
    fireEvent.click(await screen.findByRole('button', { name: P.linkPlacesNotThis }));
    expect(screen.queryByTestId('link-place-card')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('주소 꼴이 아닌 글은 text 로, 주소는 url 로 보낸다', () => {
    expect(linkPlacesBody('어니언 안국', ['seoul'], 'ko')).toEqual({ text: '어니언 안국', cities: ['seoul'], language: 'ko' });
    expect(linkPlacesBody('Onion: Anguk', [], 'en')).toHaveProperty('text', 'Onion: Anguk');
    expect(linkPlacesBody(' youtu.be/abc ', [], 'en')).toHaveProperty('url', 'youtu.be/abc');
    expect(linkPlacesBody('https://maps.app.goo.gl/x', [], 'en')).toHaveProperty('url', 'https://maps.app.goo.gl/x');
  });
});

describe('후보·도시 밖', () => {
  it('후보가 여럿이면 고르기 전에는 [넣기]가 안 눌리고, 고른 곳이 들어간다', async () => {
    const alt = place({ id: 'naver:2', name: 'Onion Seongsu', nameKo: '어니언 성수', address: '서울 성동구' });
    const { search, onChange } = setup({ result: { status: 'candidates', places: [place({ alternatives: [alt] })] } });
    await search('Onion');
    const addBtn = await screen.findByRole('button', { name: P.linkPlacesAdd });
    expect((addBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/어니언 성수/));
    expect((addBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(addBtn);
    expect(onChange.mock.calls[0][0][0].id).toBe('naver:2');
  });

  it('고른 도시 밖 → 안내와 [도시 추가]·[그래도 넣기]·[빼기], 아무것도 안 누르면 안 들어간다', async () => {
    const busan = place({ id: 'naver:3', city: 'busan', inTripCity: false, name: 'Huinnyeoul', nameKo: '흰여울' });
    const { search, onChange, onAddCity } = setup({ result: { status: 'ok', places: [busan] } });
    await search('흰여울');
    await screen.findByTestId('link-place-card');
    expect(screen.queryByRole('button', { name: P.linkPlacesAdd })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: P.linkPlacesAddCity.replace('{city}', P.city_busan) }));
    expect(onAddCity).toHaveBeenCalledWith('busan');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('위자드 도시 칩에 없는 도시(속초)는 [도시 추가]가 없고 [그래도 넣기]만', async () => {
    const sokcho = place({ id: 'naver:4', city: 'sokcho', inTripCity: false });
    const { search } = setup({ result: { status: 'ok', places: [sokcho] } });
    await search('x x');
    expect(await screen.findByRole('button', { name: P.linkPlacesAddAnyway })).toBeTruthy();
    expect(screen.queryByRole('button', { name: P.linkPlacesAddCity.replace('{city}', P.city_sokcho) })).toBeNull();
  });

  it('[그래도 넣기]는 도시를 안 바꾸고 넣고, [빼기]는 안 넣는다', async () => {
    const busan = place({ id: 'naver:3', city: 'busan', inTripCity: false });
    const a = setup({ result: { status: 'ok', places: [busan] } });
    await a.search('x x');
    fireEvent.click(await screen.findByRole('button', { name: P.linkPlacesAddAnyway }));
    expect(a.onAddCity).not.toHaveBeenCalled();
    expect(a.onChange).toHaveBeenCalledTimes(1);
    cleanup();
    const b = setup({ result: { status: 'ok', places: [busan] } });
    await b.search('x x');
    fireEvent.click(await screen.findByRole('button', { name: P.linkPlacesSkip }));
    expect(b.onChange).not.toHaveBeenCalled();
  });
});

describe('실패는 한 줄 — 막지 않는다', () => {
  it.each([
    ['busy', { status: 'busy', places: [] }, P.linkPlacesBusy],
    ['not_found(인스타)', { status: 'not_found', kind: 'instagram', places: [] }, P.linkPlacesNotFoundInsta],
    ['not_found(그 밖)', { status: 'not_found', kind: 'youtube', places: [] }, P.linkPlacesNotFoundName],
    ['not_found(글)', { status: 'not_found', places: [] }, P.linkPlacesNotFoundName],
    ['unsupported', { status: 'unsupported', places: [] }, P.linkPlacesUnsupported],
  ] as const)('%s', async (_l, result, line) => {
    const { search, onChange } = setup({ result: result as LinkPlacesResult });
    await search();
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByTestId('link-place-card')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('찾는 중에는 단추 글이 바뀌고 다시 누를 수 없다(움직임 없음)', async () => {
    let release: (r: LinkPlacesResult) => void = () => {};
    const findImpl = vi.fn(() => new Promise<LinkPlacesResult>((r) => { release = r; }));
    render(<WizardLinkPlaces p={P} language="en" cityKeys={['seoul']} diets={[]} value={[]} onChange={vi.fn()} onAddCity={vi.fn()} findImpl={findImpl} />);
    fireEvent.change(screen.getByLabelText(P.linkPlacesInputLabel), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: P.linkPlacesFind }));
    const busyBtn = await screen.findByRole('button', { name: P.linkPlacesFinding });
    expect((busyBtn as HTMLButtonElement).disabled).toBe(true);
    release({ status: 'busy', places: [] });
    expect(await screen.findByText(P.linkPlacesBusy)).toBeTruthy();
  });
});

describe('findLinkPlaces — 어떤 실패도 busy', () => {
  const json = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  it('429·503·깨진 응답·네트워크 오류 → busy', async () => {
    expect((await findLinkPlaces('a b', [], 'en', json(429, { status: 'rate_limited', places: [] }) as unknown as typeof fetch)).status).toBe('busy');
    expect((await findLinkPlaces('a b', [], 'en', json(503, { status: 'unavailable', places: [] }) as unknown as typeof fetch)).status).toBe('busy');
    expect((await findLinkPlaces('a b', [], 'en', vi.fn(async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch)).status).toBe('busy');
    expect((await findLinkPlaces('a b', [], 'en', vi.fn(async () => { throw new TypeError('net'); }) as unknown as typeof fetch)).status).toBe('busy');
  });
  it(`${LINK_PLACES_TIMEOUT_MS / 1000}초 넘김 → busy`, async () => {
    vi.useFakeTimers();
    try {
      const hang = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_r, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }));
      const pending = findLinkPlaces('a b', [], 'en', hang as unknown as typeof fetch);
      await vi.advanceTimersByTimeAsync(LINK_PLACES_TIMEOUT_MS + 1);
      expect((await pending).status).toBe('busy');
    } finally {
      vi.useRealTimers();
    }
  });
  it('ok 인데 장소가 없거나 깨졌으면 not_found, 후보는 장소 모양만 남긴다', async () => {
    expect((await findLinkPlaces('a b', [], 'en', json(200, { status: 'ok', places: [{ x: 1 }] }) as unknown as typeof fetch)).status).toBe('not_found');
    const r = await findLinkPlaces('a b', [], 'en', json(200, { status: 'candidates', places: [{ ...place(), alternatives: [null, place({ id: 'n:2' })] }] }) as unknown as typeof fetch);
    expect(r.status).toBe('candidates');
    expect(r.places[0].alternatives?.map((a) => a.id)).toEqual(['n:2']);
  });
});

describe('5곳·중복·빼기·도시 밖 칩', () => {
  it('5곳이 차면 칸이 잠기고 까닭 한 줄', () => {
    setup({ value: [1, 2, 3, 4, 5].map((n) => nine({ id: `n:${n}`, name: `P${n}`, lat: 37 + n / 100 })) });
    expect((screen.getByLabelText(P.linkPlacesInputLabel) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(P.linkPlacesFull)).toBeTruthy();
  });
  it('이미 넣은 곳을 또 넣으면 하나만 남는다', async () => {
    const { search, onChange } = setup({ value: [nine({ id: 'naver:1', name: 'Onion Anguk', lat: 37.578, lng: 126.986 })] });
    await search();
    fireEvent.click(await screen.findByRole('button', { name: P.linkPlacesAdd }));
    expect(onChange.mock.calls[0][0]).toHaveLength(1);
  });
  it('칩 ✕ → 빠진다. 고른 도시 밖 칩에는 경고', () => {
    const { onChange } = setup({ value: [nine({ id: 'a', name: 'Alpha' }), nine({ id: 'b', name: 'Beta', city: 'busan', lat: 35.1, lng: 129 })] });
    expect(screen.getAllByTestId('must-visit-chip')[1].textContent).toContain(P.linkPlacesOutsideTrip);
    expect(screen.getAllByTestId('must-visit-chip')[0].textContent).not.toContain(P.linkPlacesOutsideTrip);
    fireEvent.click(screen.getByRole('button', { name: P.linkPlacesRemove.replace('{name}', 'Alpha') }));
    expect(onChange.mock.calls[0][0].map((v: MustVisitPlace) => v.id)).toEqual(['b']);
  });
});

describe('식이 — 경고가 빠지는 길이 없다', () => {
  it('conflict → [넣기]가 안 눌리고 이유 한 줄', async () => {
    const pork = place({ id: 'naver:7', name: 'Hanam Pig House', nameKo: '하남돼지집', category: '음식점>한식' });
    const { search, onChange } = setup({ diets: ['Halal'], result: { status: 'ok', places: [pork] } });
    await search('하남돼지집');
    expect(await screen.findByTestId('link-place-diet-conflict')).toBeTruthy();
    const addBtn = screen.getByRole('button', { name: P.linkPlacesAdd }) as HTMLButtonElement;
    expect(addBtn.disabled).toBe(true);
    fireEvent.click(addBtn);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('unverified → 노란 줄(식이 이름이 들어감), [넣기]는 된다', async () => {
    const { search, onChange } = setup({ diets: ['Vegan'] });
    await search();
    const line = await screen.findByTestId('link-place-diet-unverified');
    expect(line.textContent).toContain(P.dietaryRestrictionVegan);
    fireEvent.click(screen.getByRole('button', { name: P.linkPlacesAdd }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('우리 자료의 친화 등급 식당(끝점이 돌려줌) + 할랄 손님 → 노란 줄이 있다', async () => {
    // 끝점은 친화·인증 등급 칸을 옮기지 않는다 — 혹시 실려 와도 판정은 장소·식이 둘만 본다.
    const ours = { ...place({ id: 'food:ChIJhalal', source: 'our_data', name: 'Eid Halal Korean Food', nameKo: '이드 할랄 코리안 푸드', category: '음식점>한식' }), muslim_friendly: 'certified', dietaryVerified: true } as LinkPlace;
    const { search } = setup({ diets: ['Halal'], result: { status: 'ok', places: [ours] } });
    await search('Eid');
    expect(await screen.findByTestId('link-place-diet-unverified')).toBeTruthy();
  });
  it('식이 없음 → 줄 없음', async () => {
    const { search } = setup({ diets: [] });
    await search();
    await screen.findByTestId('link-place-card');
    expect(screen.queryByTestId('link-place-diet-unverified')).toBeNull();
    expect(screen.queryByTestId('link-place-diet-conflict')).toBeNull();
  });
});

describe('날짜 스위치 isLinkPlacesOpen', () => {
  const kst = (iso: string) => new Date(`${iso}+09:00`);
  const [oy, om, od] = LINK_PLACES_OPEN_DATE.split('-').map(Number);
  const dayBefore = new Date(Date.UTC(oy, om - 1, od - 1)).toISOString().slice(0, 10);
  it('운영 주소: 발효 전날 23:59(한국) 닫힘, 발효일 00:00(한국) 열림', () => {
    for (const host of ['cocotripkr.com', 'www.cocotripkr.com']) {
      expect(isLinkPlacesOpen(kst(`${dayBefore}T23:59:59`), host)).toBe(false);
      expect(isLinkPlacesOpen(kst(`${LINK_PLACES_OPEN_DATE}T00:00:00`), host)).toBe(true);
    }
  });
  // 2026-12-17 판(운영자 2026-12-13): 글자 그대로 적은 경계.
  it('운영 주소: 2026-12-16 23:59:59(한국) 닫힘, 2026-12-17 00:00(한국) 열림', () => {
    for (const host of ['cocotripkr.com', 'www.cocotripkr.com']) {
      expect(isLinkPlacesOpen(kst('2026-12-16T23:59:59'), host)).toBe(false);
      expect(isLinkPlacesOpen(kst('2026-12-17T00:00:00'), host)).toBe(true);
    }
  });
  it('미리보기·localhost 는 날짜와 상관없이 열림, 주소를 모르면 닫힘', () => {
    const early = kst('2026-01-01T00:00:00');
    expect(isLinkPlacesOpen(early, 'cocotrip-source2026-git-x-2001leety-3613s-projects.vercel.app')).toBe(true);
    expect(isLinkPlacesOpen(early, 'localhost')).toBe(true);
    expect(isLinkPlacesOpen(early, '')).toBe(false);
  });
  it('화면 날짜 = 서버 날짜', () => {
    expect(LINK_PLACES_OPEN_DATE).toBe(SERVER_OPEN_DATE);
  });
});

describe('문구 — 일정표에 넣는다는 뜻이 없다', () => {
  it('칸 설명이 "이번 일정표에는 넣지 않아요"를 말한다(4개 언어 키가 있음은 check:i18n)', () => {
    setup();
    expect(screen.getByText(P.linkPlacesDesc)).toBeTruthy();
    expect(P.linkPlacesDesc).toContain('이번 일정표에는 넣지 않아요');
  });
});

describe('누르는 곳 48px (A9 검토: 44 였음)', () => {
  // .ec-night .ec-btn(min-height 44)가 Tailwind min-h 보다 세서 단추는 인라인 48 로 건다.
  const h = (el: HTMLElement) => el.style.minHeight;
  it('[찾기]·[넣기]·[아니에요]', async () => {
    const { search } = setup();
    expect(h(screen.getByRole('button', { name: P.linkPlacesFind }))).toBe('48px');
    await search();
    expect(h(await screen.findByRole('button', { name: P.linkPlacesAdd }))).toBe('48px');
    expect(h(screen.getByRole('button', { name: P.linkPlacesNotThis }))).toBe('48px');
  });
  it('도시 밖 카드 3단추·후보 줄·칩 ✕', async () => {
    const busan = place({ id: 'naver:3', city: 'busan', inTripCity: false });
    const { search } = setup({ result: { status: 'ok', places: [busan] }, value: [nine()] });
    await search('부산');
    for (const name of [P.linkPlacesAddCity.replace('{city}', P.city_busan), P.linkPlacesAddAnyway, P.linkPlacesSkip]) {
      expect(h(await screen.findByRole('button', { name }))).toBe('48px');
    }
    const x = screen.getByRole('button', { name: P.linkPlacesRemove.replace('{name}', 'Somewhere') });
    expect(x.className).toContain('min-h-[48px]');
    expect(x.className).toContain('min-w-[48px]');
    cleanup();
    const alt = place({ id: 'naver:2', name: 'Onion Seongsu', nameKo: '어니언 성수' });
    const s2 = setup({ result: { status: 'candidates', places: [place({ alternatives: [alt] })] } });
    await s2.search('Onion');
    expect(screen.getByLabelText(/어니언 성수/).closest('label')!.className).toContain('min-h-[48px]');
  });
});
