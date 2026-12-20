/**
 * Photos of the V3 sections. All of them were already in `public/`; nothing was added for V3.
 * Who took each one and under which licence: public/home-v3/ASSET-SOURCES.md (a unit test
 * fails when a path here is missing there). Photos of people made by AI (`/tourists/`) and
 * photos without a known source stay out.
 *
 * Paths in src/data/responsiveTourImages.json are served in several sizes, the others as one
 * file of 70 to 340 KB.
 */
export interface Photo { src: string; width: number; height: number }

export const PHOTOS = {
  bukchonLane: { src: '/blog-images/2026/korea-health-bukchon-1.webp', width: 1280, height: 852 },
  seoulStreet: { src: '/blog-images/2026/korea-health-bukchon-2.webp', width: 1280, height: 762 },
  dakgalbi: { src: '/Type1_닭갈비_스튜디오 4cats_1kgkR7.webp', width: 1600, height: 1068 },
  seongsanSea: { src: '/blog-images/2026/jeju-no-car-2.webp', width: 960, height: 1280 },
  seongsanBeach: { src: '/blog-images/2026/jeju-no-car-1.webp', width: 1280, height: 852 },
  concert: { src: '/blog-images/2026/kpop-big4-seoul.webp', width: 1600, height: 1066 },
  gamcheon: { src: '/Type1_부산 감천문화마을_신민정_4nYtmh.webp', width: 1600, height: 1066 },
  myeongdongNight: { src: '/Type1_명동거리_김형민_C5a39r.webp', width: 1067, height: 1600 },
  banpoNight: { src: '/J7FqPa_서울 밤도깨비 야시장(1).webp', width: 1280, height: 853 },
  bulguksaAutumn: { src: '/Type1_불국사_두드림_z0WAPa.jpg', width: 1280, height: 875 },
  gyeongbokgung: { src: '/JnR5Ie_경복궁(1).webp', width: 853, height: 1280 },
  woljeonggyo: { src: '/hero-gyeongju.webp', width: 1280, height: 853 },
  namiAutumn: { src: '/Type1_남이섬_라이브스튜디오 김학리_nAXeHa(2).jpg', width: 1280, height: 853 },
  tidalFlat: { src: '/Type1_동막해수욕장_한국관광공사 김지호_2DTwNa.webp', width: 1600, height: 1067 },
  stariaStreet: { src: '/vehicles/staria9/staria9-08.webp', width: 1400, height: 1049 },
  stariaSeats: { src: '/vehicles/staria7/staria7-04.webp', width: 1050, height: 1400 },
} satisfies Record<string, Photo>;
