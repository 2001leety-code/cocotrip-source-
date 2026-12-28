# 투어 상세 사진 — 공공누리 1유형 점검표 (정류장 2026-12-11 · 갤러리·장면 2026-12-12)

운영자 규칙(2026-12-10): **장소 사진은 진짜 관광지 사진(한국관광공사 공공누리 제1유형)과 출처 한 줄로 쓴다. AI 사람 사진은 장소 사진으로 쓰지 않는다.**
운영자 결정(2026-12-12): 갤러리는 **코스에 있는 장소만** 남긴다 · 출처 줄은 **사진 묶음마다** 한 줄 · DMZ 대표 사진은 1유형 사진으로 바꾼다 · 콘텐츠랩 1유형 사진 12장을 받아 쓴다.

- 화면: 투어 상세 `/tours/<slug>` — 맨 위 갤러리(`src/pages/TourDetailPage.tsx` `ImageGallery`), 일정의 정류장 목록(`src/components/tours/TourStopList.tsx`), 장면 섹션(`src/components/tours/TourSceneSection.tsx`), 관련 투어 카드(`TourCard` = `tour.thumbnail`).
- 판정 한 곳: `src/lib/koglPhotos.ts` `isKoglType1Photo` = 파일 이름 `/Type1_…`(한국관광콘텐츠랩에서 받은 원본 이름) 또는 `KOGL_TYPE1_CONFIRMED`(이름에 `Type1_` 은 없지만 같은 사진의 1유형을 확인한 것). 아직 안 합친 지도 핀 PR #1559 의 `pinPhotoPath` 도 이 판정을 import 한다(#1559 가지 기준).
- 출처 줄 하나: `src/components/tours/KoglPhotoCredit.tsx`(글자 = `KOGL_PHOTO_CREDIT`) — ko "사진: 한국관광공사 (공공누리 제1유형)" / en "Photos: Korea Tourism Organization (KOGL Type 1)" / ja "写真：韓国観光公社（KOGL Type 1）" / zh "照片：韩国观光公社（KOGL Type 1）". 기관 이름(`KOGL_PHOTO_AGENCY`)에 출처 웹사이트 링크 `KOGL_PHOTO_SOURCE_URL` = https://conlab.visitkorea.or.kr (새 창, `rel="noopener noreferrer"`) — 공공누리 1유형 "온라인에서 링크가 가능하면 출처 웹사이트 링크 제공" 조건(운영자 2026-12-12, 촬영자 이름은 안 넣음). 1유형 사진이 한 장이라도 보이는 묶음 아래 한 줄: 갤러리 아래 · 정류장 목록 아래(지도와 한 묶음) · 장면 섹션 끝 · 관련 투어 카드 아래. 서울 하루 = 4줄.
- 잠금:
  - `tests/unit/tour-stop-photo-integrity.test.ts` — G(정류장 사진 = 1유형만), G3(갤러리·대표 사진 = 1유형만, `/tourists/` 차단) — G·G3 는 본 사진이 0장이면 실패, 갤러리 1장 이상·첫 장 = 대표 사진, 포맷만 다른 같은 사진 중복.
  - `tests/unit/tour-stop-kogl-credit.component.test.tsx`(정류장 줄), `tests/unit/kogl-photo-credit.component.test.tsx`(4개 언어 글자·기관 이름 링크 1개·주소·새 창 rel·장면 줄·사진 없는 장면), `tests/unit/build-gallery-slides.test.ts`(`galleryHasKoglPhoto` — Firestore `photos[]` 가 있으면 그것만 봄), `tests/unit/tour-detail-mrt-p3.test.ts`(장면 사진 = 1유형만, 빈 문자열 금지).

## 정류장 사진 (운영 cocotripkr.com 2026-12-11 기준 15곳 → 2026-12-12)

| 투어(slug) | 정류장 | 지금 사진 | 판정 | 바꾼 뒤 | 콘텐츠랩 사진번호 · 촬영 · 촬영월 |
|---|---|---|---|---|---|
| seoul-city-full-day | 경복궁 | `/JnR5Ie_경복궁(1).webp` | 1유형 확인(눈 대조) | 그대로 + 출처 줄 | JnR5Ie · 한국관광공사 이범수 · 2023-03 |
| seoul-city-full-day | 북촌한옥마을 | `/3Xgcka_북촌한옥마을(1).webp` | 1유형 확인(눈 대조) | 그대로 + 출처 줄 | 3Xgcka · IR 스튜디오 · 2017-07 |
| seoul-city-full-day | 명동 쇼핑 | `/tourists/people-seoul-myeongdong-night.webp` | **AI 사람 사진** | 12/11 뺌 → **12/12 새 1유형** `/Type1_명동거리_김형민_C5a39r.webp` (밤 거리 사진 — 13:30 정류장과 시간대가 다른 것을 운영자가 알고 허락) | C5a39r · 김형민 · 2026-07 |
| seoul-city-full-day | N서울타워 (남산) | `/서울/서울 (21).jpg` | 이름에 표시 없음 → 1유형 확인(그림 지문 37/256 + 눈 대조) | 그대로 + 출처 줄 | 198zYa "사랑의 자물쇠" · 한국관광공사 이범수 · 2011-08 |
| seoul-city-full-day | 광장시장 | `/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg` | 1유형 | 그대로 + 출처 줄 | 84cpaa · 한국관광공사 이범수 · 2014-02 |
| seoul-city-full-day | 한강공원(반포) | `/1uA0qa_반포대교(1).webp` | 1유형(원본 `Type1_반포대교_…_1uA0qa(1).jpg` 재인코딩) | 그대로 + 출처 줄 | 1uA0qa · 한국관광공사 이범수 · 2017-06 |
| seoul-night-tour | 반포대교 달빛무지개분수 | `/1uA0qa_반포대교(1).webp` | 1유형 | 그대로 + 출처 줄 | 1uA0qa (위와 같음) |
| danyang-day-tour | 도담삼봉 | `/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg` | 1유형 | 그대로 + 출처 줄 | m9M3Ka · 한국관광공사 김지호 · 2019-06 |
| danyang-day-tour | 단양강 잔도 | `/Type1_단양강 잔도_한국관광공사 김지호_6yEHMa(1).jpg` | 1유형 | 그대로 + 출처 줄 | 6yEHMa · 한국관광공사 김지호 · 2021-08 |
| danyang-day-tour | 만천하스카이워크 | `/Type1_만천하스카이워크_한국관광공사 김지호_dAeuea(1).jpg` | 1유형 | 그대로 + 출처 줄 | dAeuea · 한국관광공사 김지호 · 2019-06 |
| danyang-day-tour | 고수동굴 | `/Type1_고수동굴_우창민_OKkx36(1).jpg` | 이름에 공사 표시 없어 불분명 → 1유형 확인(눈 대조) | 그대로 + 출처 줄 | OKkx36 · 우창민 · 2023-08 |
| busan-day-tour | 감천문화마을 | `/tourists/people-busan-gamcheon.webp` | **AI 사람 사진** | 12/11 뺌 → **12/12 새 1유형** `/Type1_부산 감천문화마을_신민정_4nYtmh.webp` | 4nYtmh · 신민정 · 2026-07 |
| busan-day-tour | 광안리 해변 | `/Type1_부산 광안대교_한국관광공사 이범수_BTr8Za(1).jpg` | 1유형 | 그대로 + 출처 줄 | BTr8Za · 한국관광공사 이범수 · 2014-11 |
| busan-day-tour | 해운대 | `/tourists/people-busan-haeundae.webp` | **AI 사람 사진** | 12/11 뺌 → **12/12 새 1유형** `/Type1_해운대해수욕장_송현우_HVJ220.webp` | HVJ220 · 송현우 · 2026-07 |
| korea-multicity-3d2n | D3 감천문화마을 | `/tourists/people-busan-gamcheon.webp` | **AI 사람 사진** | 12/11 뺌 → **12/12 새 1유형** (위 감천과 같은 4nYtmh) | 4nYtmh |

정류장 사진이 원래 없는 투어: incheon-ganghwa-tour, dmz-paju-tour, nami-island-chuncheon, gyeongju-day-tour.
12/12 뒤: 정류장 사진 15장(전부 1유형) + 출처 줄 = 서울 하루·서울 밤·단양·부산·3박.

## 갤러리 (2026-12-12, 운영 main 4705b908 → 이번)

| 투어 | 장수 | 뺀 것 (이유) | 넣거나 바꾼 것 |
|---|---|---|---|
| seoul-city-full-day | 9 → 5 | AI 3(경복궁 한복·북촌·한강) · `서울 (10)` 김장 체험(Kg5oKa, 코스 밖) | `서울 (1)` → `Type1_북촌한옥마을_라이브스튜디오_dJ6Ara.jpg`, `서울 (7)` → `Type1_경복궁 근정전_…4hPP1a(1).jpg` (바이트 같음) |
| seoul-night-tour | 8 → 3 | AI 2(명동 밤·DDP 밤) · `서울 (2)`(= 대표 J7FqPa 와 같은 사진) · `서울 (14)`·`(15)`(출처 못 찾음) · 광장시장 84cpaa(코스 밖) | 새 1유형 C5a39r 명동거리(명동 집합·드랍) |
| danyang-day-tour | 12 → 7 | AI 3 · `단양 (1)` 상선암(NxiAfa, 코스 밖) · 구인사 I9Wwhg(코스 밖) | `단양 (3)`·`(5)` → `Type1_고수동굴_우창민_fe88vW(1)`·`VD5JRr(1)` (바이트 같음) |
| incheon-ganghwa-tour | 12 → 4 | AI 3 · `강화도 (1)(2)(6)(8)(10)`·`인천 (1)`(출처 못 찾음) · `강화도 (4)`(= 대표 region-ganghwa 와 같은 사진) · `인천 (3)` 월미바다열차(eAmKbw, 코스 밖) | 새 1유형 u0LgNA 전등사 · 2ddhWJ 광성보 · 2DTwNa 동막해수욕장 |
| dmz-paju-tour | 12 → 8 | AI 3 · `region-dmz.webp`·`파주 (1)`(같은 사진 — 도라전망대에서 본 경의선, 출처 못 찾음) · `파주 (2)`(출처 못 찾음) · `파주 (9)` 감악산 출렁다리(Ef8yaa, 코스 밖) | **대표 사진** `region-dmz.webp` → `파주 (6)` 임진각 장단역 증기기관차(WX0kEa, 카드 변환본 새로 만듦) · 새 1유형 8F3ptR 도라전망대 · bWJbia 도라산역 · h23SUa 통일촌 |
| nami-island-chuncheon | 11 → 4 | AI 3 · `춘천 (1)`~`(6)`(출처 못 찾음) · `hero-chuncheon.webp`(단양 구인사 사진 — 다른 도시) | 새 1유형 AAzG2v 남이섬 · loCGef 쁘띠프랑스 · 1kgkR7 닭갈비 |
| gyeongju-day-tour | 12 → 7 | AI 3 · `경주 (3)` 교촌마을(McL7ma, 코스 밖) · `경주 (10)` 운곡서원(bWtFDp, 코스 밖) | `경주 (1)`·`(5)`·`(7)` → `Type1_첨성대_…jHzDia`·`Type1_과거와 현재의 공존_…spB4IZ(1)`·`Type1_대릉원의 가을_…NoD0fa(1)` (바이트 같음) |
| busan-day-tour | 9 → 5 | AI 3(해운대·감천·자갈치) · 해동용궁사 Ha9TWa(코스 밖) · 깡통야시장 sS5JDa·`부산 (3)`(= sS5JIa)(코스 밖) | 새 1유형 4nYtmh 감천 · HVJ220 해운대 |
| korea-multicity-3d2n | 10 → 5 | AI 3(경복궁 한복·불국사·해운대) · `hero-busan-real.webp`(출처 못 찾음) · `부산 (2)` 깡통야시장(sS5JDa, 코스 밖) | `경주 (2)` → `Type1_황리단길_…p6JHdG.jpg` (바이트 같음). 대표 사진 `hero-gyeongju.webp`(경주 교촌마을·월정교 McL7ma)은 운영자 결정으로 그대로 |

"바이트 같음" = `public/` 의 `Type1_…` 원본과 md5 가 같아 경로만 원본으로 바꿈. "출처 못 찾음" = 콘텐츠랩 1만여 장(검색어 80여 개)과 16×16 차이 해시로 대조해도 같은 사진이 없음.

경주 당일 갤러리의 황리단길 2장(`p6JHdG`·`spB4IZ(1)`)과 첨성대 2장은 **운영자 결정으로 남김(2026-12-12 "남김")**. 정류장 목록에는 없지만 근거가 있다: 장면 4(`tourSceneData.ts`)가 "대릉원 곁으로 이어지는 황리단길 … 경주의 하루를 마무리한다"고 안내하고, `zone_courses/gyeongju_bulguksa_standard.json` 주제가 "불국사 + 석굴암 + 황리단길"(정류장 황리단길, 대릉원 팁 "황리단길과 연계")이며, `p6JHdG` 는 main 갤러리에 이미 있었다. 첨성대는 대릉원 정류장 팁 "주변 첨성대·계림 함께 도보 산책"이 근거다.

## 장면 섹션 (`src/components/tours/tourSceneData.ts`, `photo` 칸은 없을 수 있음 — 없으면 글만 넓게)

| 투어 | 장면 | 예전 | 지금 |
|---|---|---|---|
| tour-dmz | 1 임진각 | AI 사람 사진 | `파주 (5)` (rn85Qa 임진각) |
| tour-dmz | 2 제3땅굴 | AI 사람 사진 | `파주 (7)` (rn85Ta 제3땅굴) |
| tour-dmz | 3 도라산 전망대 | AI 사람 사진 | 새 1유형 8F3ptR |
| tour-dmz | 4 도라산역 | `파주 (4)` = 임진각 임진강 철교(장소 틀림) | 새 1유형 bWJbia |
| tour-dmz | 5 통일촌 | `파주 (1)` = 도라전망대에서 본 경의선(장소 틀림) | 새 1유형 h23SUa 통일촌 농산물 직판장 |
| tour-gyeongju | 3 첨성대 | `경주 (1)` | `Type1_첨성대_한국관광공사 이범수_jHzDia.jpg` (바이트 같음) |
| tour-gyeongju | 4 황리단길 | `경주 (5)` | `Type1_과거와 현재의 공존_표길영_spB4IZ(1).jpg` (바이트 같음) |

## 1유형 근거

- 곳: 한국관광공사 **한국관광콘텐츠랩** https://conlab.visitkorea.or.kr/TAP/#/ (옛 한국관광공사 사진 갤러리가 여기로 옮겨짐). 제목으로 검색 → 사진 상세에 "본 저작물은 공공누리 제1유형 조건에 따라 이용할 수 있습니다". 화면 주소에 사진번호가 안 붙어서 **제목 검색 + 사진번호**로 찾는다.
- 우리 파일 이름 앞 6글자(또는 `Type1_…_<6글자>`) = 콘텐츠랩 사진번호. 검색 결과 자료(`POST /TAP/llm/aiTourPhotoInfo.do`)의 `contentId` 가 사진번호, `cpyrhtDivCd: "Type1"`·`orgCpyrhtNm: "제1유형"`(출처 표시 / 상업·비상업 이용 가능 / 변경·2차 저작물 가능).
- 12/11 정류장 사진 11장: 모두 `Type1` 확인. `Type1_` 원본 파일이 public 에 없는 3장(`JnR5Ie`·`3Xgcka`·`서울 (21)`)과 고수동굴 `OKkx36` 은 콘텐츠랩 미리보기와 우리 파일을 눈으로 대조했다. `서울 (21)` 은 "N서울타워·남산서울타워·사랑의 자물쇠" 검색 결과 747장의 그림 지문과 비교 → 198zYa 만 가깝고(37/256, 나머지 97 이상) 눈으로도 같다.
- 12/12 `KOGL_TYPE1_CONFIRMED` 에 더한 8장(J7FqPa webp · region-ganghwa · hero-gyeongju · 파주 (3)(4)(5)(6)(7))은 줄마다 사진번호·제목·촬영·촬영월·해시 거리를 주석으로 적었다. 모두 나란히 놓고 눈으로 같은 사진임을 확인했다.
- 12/12 새로 받은 12장: 운영자 허락(12/12) 뒤 원본(`depotOrgImgUrl` …`/it17`)을 격리 폴더에 받아 바이트 수를 요청 목록과 대조 → Loki 검사(걸린 것 0) → 긴 변 1600px·webp 품질 80·메타데이터 없이 줄여 `public/Type1_<제목>_<촬영>_<사진번호>.webp` 로 넣었다(장당 0.16~0.52MB). 워터마크 없음을 눈으로 확인.
- 원본 기록(검색 결과 JSON·그림 지문 로그·대조 캡처·내려받기 기록)은 운영자 PC 공유 노트 폴더 `conlab-evidence-20261211/`·`gallery-photos-20261212/` 에 있다.
- 콘텐츠랩 출처 표기 안내: 일반 = "ⓒ한국관광콘텐츠랩 또는 ⓒ한국관광공사", 촬영자를 적을 때 = "ⓒ한국관광콘텐츠랩-촬영자". 지금 줄은 일반 꼴. 촬영자는 안 넣기로 함(운영자 2026-12-12 · 위 표에 촬영자를 적어 둠).

## 새 코스 4개 (2026-12-23, 운영자 "그림을 관광공사 사진으로")

| 투어 | 사진 (첫 장 = 대표) |
|---|---|
| gyeongju-from-busan | public 에 있던 콘텐츠랩 1유형 5장: r4H57a 첨성대 · z0WAPa 불국사 · spB4IZ 황리단길 · 651iea 대릉원 · McL7ma 월정교 |
| seoraksan-sokcho | 3567272 울산바위 추경(이진옥, 202411) · 2444206 설악 케이블카(한국관광공사 이범수, 201610) · 2620251 의상대지킴소나무 = 낙산사 의상대(김건수, 2019) |
| suwon-folk-village | 3415042 방화수류정의 여름 = 수원화성 화홍문(최형욱, 202207) · 1569386 한국민속촌 한국식 정원(한국관광공사 김지호, 201111) · 3553579 화성행궁(박아름, 202507) |
| majang-lake (꺼진 초안, 2026-12-28) | 3332708 마장호수 출렁다리(황성훈, 202405). 콘텐츠랩 사진번호 TZ6Nlh 상세 화면에서 제1유형과 촬영지(파주시 광탄면)를 확인하고 눈으로 대조함. 운영자가 고름 |
| winter-snow | 사진 없음. 스노위랜드·별빛정원 진짜 사진을 못 구했다. 그림이나 다른 곳 사진으로 채우지 않는다 |

숫자 7자리 사진번호는 한국관광공사 관광사진 정보 API(PhotoGalleryService1)의 contentId 다. API 안내(https://www.data.go.kr/data/15101914/openapi.do)가 이 사진들이 공공누리 제1유형이라고 적는다(2026-12-23 확인). 파일은 긴 쪽 1280px 원본을 webp 로만 바꿨다. 여섯 장 모두 열어 보고 장소, 얼굴, 로고를 확인했다.

## 새 사진을 넣을 때

1. 콘텐츠랩에서 제1유형 사진을 받는다(내려받기는 운영자 허락 뒤). 저장 이름 = `Type1_<제목>_<촬영>_<사진번호>.<확장자>` 로 public 에.
2. 이름에 `Type1_` 을 못 붙이는 기존 파일이면 `src/lib/koglPhotos.ts` `KOGL_TYPE1_CONFIRMED` 에 사진번호 주석과 함께 올린다.
3. 정류장 사진이면 `tests/unit/tour-stop-photo-integrity.test.ts` `VERIFIED_PHOTO_SUBJECTS` 에 피사체·md5 를 등록한다(파일을 직접 열어 보고).
4. 갤러리는 그 투어 코스에 있는 장소 사진만. 첫 장 = 대표 사진(`thumbnail`). 대표 사진을 바꾸면 `scripts/responsive-tour-image-sources.json` 에 더하고 `node scripts/build-responsive-tour-images.mjs --reuse-existing --sharp-module=<sharp 0.35.4>` 로 카드 변환본을 만든다(먼저 `--check` 로 기존 변환본이 바이트까지 다시 만들어지는지 확인).

## 남은 것 (이번에 안 고침)

- 투어 목록(`/tours`)·홈 카드에는 대표 사진만 있고 출처 줄이 없다.
- 지역 페이지·홈 슬라이드(`src/pages/RegionDetail.tsx`·`HeroSlider`·`Regions`)의 사진은 아직 1유형 점검을 안 했다(`region-dmz.webp`·`hero-busan-real.webp` 같은 출처 못 찾은 사진이 그쪽에 남아 있을 수 있음).
- 강화·DMZ·남이섬 정류장은 여전히 사진이 없다(이번에 받은 사진은 갤러리·장면에만 씀).
- 어드민이 Firestore `photos[]` 로 올린 사진은 이름으로 1유형을 알 수 없다 — 출처 칸이 생길 때까지 줄을 못 붙인다.
- 지도 핀 PR #1559 를 합칠 때: 핀 판정이 이 파일의 `isKoglType1Photo` 를 쓰는지(사본이 따로 생기지 않았는지), 지도 아래 정류장 목록 줄 하나만 출처를 맡고 지도 쪽에 줄이 겹치지 않는지 확인한다.
- 경주 당일: 정류장 목록(불국사·석굴암·한정식·대릉원·천마총·동궁과 월지)에 황리단길이 없는데 장면 4·갤러리는 황리단길을 보여 준다. 정류장에 넣을지, 장면 4 글을 바꿀지는 다음 콘텐츠 일(사진 일이 아님).
- 투어 상세 `og:image`·모바일 홈 추천 줄(`MobileHomeV2`, 지금은 로컬 개발(DEV) 전용 `/preview/mobile-home` 에만 붙어 운영에는 없음)은 `images[0]` 원본을 그대로 쓴다(DMZ = `파주 (6).jpg` 약 2.2MB, 주소에 빈칸·괄호). 변환본·`encodeURI` 로 바꾸는 일은 다음 묶음.
