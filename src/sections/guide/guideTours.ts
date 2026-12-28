import type { GuideLang } from './guideCopy';

/**
 * Guide → our tours (2026-12-28).
 *
 * The guides are the pages people find us by, and five of the thirteen tours had one single link on the whole
 * site, from /tours. An article names the tours on its own subject (hanbok: the palace day and Suwon), and a
 * guide without such a tour has no list.
 *
 * The titles are written here because src/data/tours.ts is 92 KB and a reader of an article should not wait
 * for it. tests/unit/guide-tours.test.ts compares every one of them with the product.
 */
export type GuideTourLink = { slug: string; title: string };

export const TOUR_TITLES: Record<string, Record<GuideLang, string>> = {
  'winter-snow-starlight-garden-tour': {
    ko: '겨울 눈썰매·별빛정원 투어 (1일)',
    en: 'Winter Snow Park & Starlight Garden Tour',
    ja: '冬の雪遊び・星明かり庭園ツアー（1日）',
    zh: '冬季玩雪·星光庭园一日游',
  },
  'seoraksan-sokcho-day-tour': {
    ko: '설악산·속초 투어 (1일)',
    en: 'Seoraksan & Sokcho Day Tour',
    ja: '雪岳山・束草 ツアー（1日）',
    zh: '雪岳山·束草一日游',
  },
  'nami-island-chuncheon': {
    ko: '남이섬·춘천 투어 (1일)',
    en: 'Nami Island & Chuncheon Tour',
    ja: 'ナミ島・春川 ツアー（1日）',
    zh: '南怡岛·春川一日游',
  },
  'gyeongju-day-tour': {
    ko: '경주 역사 투어 (1일)',
    en: 'Gyeongju History Day Tour',
    ja: '慶州 歴史ツアー（1日）',
    zh: '庆州历史一日游',
  },
  'busan-day-tour': {
    ko: '부산 시티투어 (1일)',
    en: 'Busan City Day Tour',
    ja: '釜山 シティツアー（1日）',
    zh: '釜山城市一日游',
  },
  'seoul-city-full-day': {
    ko: '서울 시티투어 (1일)',
    en: 'Seoul City Full-Day Tour',
    ja: 'ソウル シティツアー（1日）',
    zh: '首尔城市一日游',
  },
  'suwon-folk-village-day-tour': {
    ko: '수원화성·한국민속촌 투어 (1일)',
    en: 'Suwon Hwaseong & Korean Folk Village Tour',
    ja: '水原華城・韓国民俗村 ツアー（1日）',
    zh: '水原华城·韩国民俗村一日游',
  },
  'seoul-night-tour': {
    ko: '서울 나이트투어',
    en: 'Seoul Night Tour',
    ja: 'ソウル ナイトツアー',
    zh: '首尔夜游',
  },
  'gyeongju-day-tour-from-busan': {
    ko: '부산 출발 경주 투어 (1일)',
    en: 'Gyeongju Day Tour from Busan',
    ja: '釜山発 慶州ツアー（1日）',
    zh: '釜山出发 庆州一日游',
  },
};

export const GUIDE_TOURS: Record<string, readonly string[]> = {
  '2026-korea-winter-guide-skiing-ice': ['winter-snow-starlight-garden-tour'],
  'best-autumn-foliage-spots-in-korea-2026': ['seoraksan-sokcho-day-tour', 'nami-island-chuncheon'],
  'best-cherry-blossom-spots-in-korea-2026': ['gyeongju-day-tour', 'busan-day-tour'],
  'how-to-rent-hanbok-explore-seoul': ['seoul-city-full-day', 'suwon-folk-village-day-tour'],
  '2026-best-k-drama-filming-locations-in': ['seoul-city-full-day'],
  'best-seoul-street-food-markets-2026': ['seoul-night-tour'],
  'gyeongju-koreas-open-air-museum-guide': ['gyeongju-day-tour', 'gyeongju-day-tour-from-busan'],
};

export function toursForGuide(slug: string | undefined, language: string): GuideTourLink[] {
  const lang: GuideLang = language === 'ko' || language === 'ja' || language === 'zh' ? language : 'en';
  return (slug && Object.prototype.hasOwnProperty.call(GUIDE_TOURS, slug) ? GUIDE_TOURS[slug] : []).map((tour) => ({ slug: tour, title: TOUR_TITLES[tour][lang] }));
}
