/** Concert private van — the facts behind the screen: real concerts, four languages, and the operator's view of a booking. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLocale, type Language } from '../../src/i18n';
import { getCutoffHours } from '../../api/_shared/booking-cutoff.js';
import { KPOP_CONCERTS } from '../../src/data/kpopConcerts';
import { concertVanArea, concertVanBoarding, concertVanPickupTimes, concertVanPrice, isConcertVanHotel, isConcertVanPhone } from '../../src/data/concertVan';
import { concertVanGuestRows } from '../../api/_shared/concert-van.js';
import { CONCERT_VAN_NAMES, concertVanDriverLines, concertVanName } from '../../src/lib/concertVanAdmin';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { RETURN, ROUND } from './helpers/concert-van-fixture';

const LANGS: Language[] = ['en', 'ja', 'zh', 'ko'];
const read = (path: string) => readFileSync(path, 'utf8');
const copyOf = async (lang: Language) => (await loadLocale(lang) as unknown as { concertVan: Record<string, unknown> }).concertVan;
const paths = (value: unknown, at = ''): string[] => (value && typeof value === 'object'
  ? Object.entries(value).flatMap(([key, child]) => paths(child, `${at}.${key}`)) : [at]).sort();

describe('rules in words', () => {
  it.each(LANGS)('%s: the cutoff sentence says the hours the server enforces, the boarding one is the 60 minutes of the mail', async (lang) => {
    const { cutoff } = await copyOf(lang);
    for (const code of [RETURN, ROUND]) expect(cutoff).toContain(String(getCutoffHours(code)));
    const board = concertVanBoarding(lang);
    expect(board).toContain('60');
    const concertVan = { artist: 'Fixture One', title: 'Fixture Tour', showDate: '2027-01-02', showTime: '18:00', venue: 'Fixture Dome', venueKo: '가상 공연장' };
    for (const productType of [RETURN, ROUND]) expect(concertVanGuestRows({ productType, concertVan }, lang).map((row: string[]) => row[1])).toContain(board);
  });

  it('hotel and phone: the screen gives the answer of the order check', () => {
    expect(isConcertVanHotel('Fixture Hotel', '서울특별시 중구 가상로 1')).toBe(true);
    for (const [name, address] of [['', '서울특별시 중구 가상로 1'], ['Fixture Hotel', '서울특별시 중구'], ['Fixture Hotel', '부산광역시 해운대구 가상로 2'], ['Fixture Hotel', '1 Gasang-ro, Jung-gu, Seoul']]) expect(isConcertVanHotel(name, address), address).toBe(false);
    for (const phone of ['+00 000 000 0000', '010-0000-0000']) expect(isConcertVanPhone(phone), phone).toBe(true);
    for (const phone of ['', '555 0100', '+1', 'call me']) expect(isConcertVanPhone(phone), phone).toBe(false);
  });

  it('every sentence of the screen exists in the four languages', async () => {
    const en = paths(await copyOf('en'));
    for (const lang of LANGS) expect(paths(await copyOf(lang)), lang).toEqual(en);
  });
});

describe('real concerts', () => {
  const onSale = KPOP_CONCERTS.filter((c) => c.shuttleAvailable);
  it('each one on sale has two prices, an area name in four languages and pickup times on every day', async () => {
    expect(onSale.length).toBeGreaterThan(0);
    const areas = await Promise.all(LANGS.map(async (lang) => (await copyOf(lang)).areas as Record<string, string>));
    for (const c of onSale) {
      for (const code of [RETURN, ROUND] as const) expect(concertVanPrice(c.venueKey, code)?.usd, c.id).toBeGreaterThan(0);
      for (const area of areas) expect(area[concertVanArea(c.venueKey)], c.id).toBeTruthy();
      for (const date of c.dates) expect(concertVanPickupTimes(c.venueKey, date, c.startTimes[date], new Date(0)).length, `${c.id} ${date}`).toBeGreaterThan(2);
    }
  });

  it('pickup times lose the closed ones as the day comes closer', () => {
    const at = (iso: string) => concertVanPickupTimes('kspo-dome', '2027-01-02', '18:00', new Date(iso));
    const all = at('2026-12-20T00:00:00Z');
    const later = at('2027-01-01T06:15:00Z'); // 15:15 in Korea on the day before
    expect(all).toContain('15:00');
    expect(later).not.toContain('15:00');
    expect(later[0]).toBe('15:30');
    expect(at('2027-01-01T12:00:00Z')).toEqual([]);
  });
});

describe('operator screens', () => {
  const booking = (productType: string, over: Record<string, unknown>) => ({
    productType, tourDate: '2027-01-02',
    concertVan: { artist: 'Fixture One', title: 'Fixture Tour', showDate: '2027-01-02', showTime: '18:00', venue: 'Fixture Dome', venueKo: '가상 공연장' }, ...over,
  });
  it('a return booking shows its time as the start of the show, never as a pickup', () => {
    const lines = concertVanDriverLines(booking(RETURN, { pickupLocation: 'Fixture Dome', dropoffLocation: 'Fixture Hotel', pickupTime: '', tourTime: '18:00' }));
    expect(lines.filter((l: string) => l.includes('18:00'))).toEqual(['공연 시작: 2027-01-02 18:00 (한국 시간)']);
    expect(lines.join(' ')).not.toContain('픽업');
    expect(concertVanDriverLines(booking(ROUND, { pickupLocation: 'Fixture Hotel', dropoffLocation: 'Fixture Dome', pickupTime: '16:00', tourTime: '16:00' }))[0]).toBe('호텔 픽업: 2027-01-02 16:00 (한국 시간)');
    expect(concertVanDriverLines({ productType: 'charter_dmz' })).toEqual([]);
  });

  it('the Korean names are the ones on the mails', () => {
    for (const code of [RETURN, ROUND]) expect(concertVanName(code)).toBe(customerServiceLabel({ productType: code }, 'ko'));
    expect(Object.keys(CONCERT_VAN_NAMES)).toEqual([RETURN, ROUND]);
    expect(concertVanName('charter_dmz')).toBe('');
    expect(concertVanName(undefined)).toBe('');
  });
});

describe('the old product name is gone from what a guest or a search engine reads', () => {
  it.each(['index.html', 'public/llms.txt', 'src/App.tsx', 'src/components/charter/CharterSeoInfo.tsx', 'src/hooks/useChatSession.ts', 'src/sections/MobileHome.tsx', 'src/sections/HeroCards.tsx'])('%s', (file) => {
    expect(read(file)).not.toMatch(/shuttle|셔틀|シャトル|班车/i);
  });
});
