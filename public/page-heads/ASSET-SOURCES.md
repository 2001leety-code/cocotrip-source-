# Page head photos — 2026-12-20

Photos behind the heads of the cream pages (`src/components/page-head/PageHead.tsx`). Size copies go in this folder; their originals stay where they are.

- `/tours`: `/Type1_북촌한옥마을_라이브스튜디오_dJ6Ara.jpg` (7000x4672, already in `public/`, not changed): Bukchon Hanok Village, 라이브스튜디오, photo no. dJ6Ara, Korea Tourism Organization (한국관광콘텐츠랩, https://conlab.visitkorea.or.kr), KOGL Type 1 as its file name says. The credit line must stay visible under the head (`kogl: true`).

The page loads smaller copies of that photo: `/page-heads/bukchon-480.webp`, `/page-heads/bukchon-828.webp`, `/page-heads/bukchon-1280.webp`, `/page-heads/bukchon-1920.webp`, `/page-heads/bukchon-2560.webp` (33 to 447 KB, resized only, made 2026-12-20). The original is 2.98 MB.

- `/planner`: `/JnR5Ie_경복궁(1).webp` (3648x5472, already in `public/`, not changed): Gyeongbokgung Palace, 이범수, photo no. JnR5Ie, Korea Tourism Organization (한국관광콘텐츠랩, https://conlab.visitkorea.or.kr), KOGL Type 1, also listed in `src/data/koglPhotos.ts`. The credit line must stay visible under the head (`kogl: true`).

The page loads `/page-heads/gyeongbokgung-480.webp`, `/page-heads/gyeongbokgung-828.webp`, `/page-heads/gyeongbokgung-1280.webp`, `/page-heads/gyeongbokgung-1920.webp`, `/page-heads/gyeongbokgung-2560.webp` (18 to 143 KB, made 2026-12-20): the roofs only, cut from that photo (rows 250 to 2440) and resized.

- `/charter`: `/vehicles/staria7/staria7-01.webp` (1050x1400, already in `public/`, not changed): our own van, our own photo, number plate already blurred. No credit line (`kogl: false`). Copies: `/page-heads/staria-640.webp`, `/page-heads/staria-960.webp`, `/page-heads/staria-1050.webp` (46 to 109 KB): rows 28.5% to 66.5% of the photo, cut above the plate, resized only, made 2026-12-20.

## Plan result `/my-plans/<id>`

The photo follows the plan's first region (`src/pages/PlanDetailPage/lib/planHeadPhoto.ts`); a region that is not listed here has no photo. All four come from the Korea Tourism Organization (한국관광콘텐츠랩, https://conlab.visitkorea.or.kr), KOGL Type 1, confirmed in `src/lib/koglPhotos.ts`. The credit line must stay visible under the head (`kogl: true`). Originals were already in `public/` and are not changed; copies are 480, 828, 1280, 1920 and 2560 wide, made 2026-12-20.

- Seoul: `/1uA0qa_반포대교(1).webp` (5472x3648): Banpo Bridge, 이범수, photo no. 1uA0qa. Copies `/page-heads/banpo-<width>.webp` (19 to 202 KB), resized only.
- Gyeongju: `/hero-gyeongju.webp` (5464x3640): Gyochon Village, 김지호, photo no. McL7ma. Copies `/page-heads/gyeongju-<width>.webp` (31 to 418 KB): rows 1092 to 3640, the bright sky cut away.
- Ganghwa: `/region-ganghwa.webp` (7008x4672): Ganghwa Island, 천준교, photo no. CbVKL2. Copies `/page-heads/ganghwa-<width>.webp` (13 to 157 KB), resized only.
- Paju: `/파주_dmz/파주 (4).jpg` (5472x3648): Imjingak, the Imjin River railway bridge, 이범수, photo no. rn85la. Copies `/page-heads/paju-<width>.webp` (40 to 520 KB): rows 511 to 3429, part of the white sky cut away.

`bukchon-828`, `gyeongju-828`, `paju-828` and `staria-960` (the sizes phones load) were saved again on 2026-12-20 from the largest copy at WebP quality 45 to 55: same size in pixels, 14 to 46% fewer bytes.
