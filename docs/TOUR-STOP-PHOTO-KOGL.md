# 투어 상세 정류장 목록 사진 — 공공누리 1유형 점검표 (2026-12-11)

운영자 규칙(2026-12-10): **장소 사진은 진짜 관광지 사진(한국관광공사 공공누리 제1유형)과 출처 한 줄로 쓴다. AI 사람 사진은 장소 사진으로 쓰지 않는다.**

- 화면: 투어 상세 `/tours/<slug>` → 일정(`section#itinerary`) → 지도 아래 정류장 목록(`src/components/tours/TourStopList.tsx`).
- 판정: `src/lib/koglPhotos.ts` `isKoglType1Photo` = 파일 이름 `/Type1_…`(한국관광콘텐츠랩에서 받은 원본 이름) 또는 `KOGL_TYPE1_CONFIRMED`(이름에 `Type1_` 은 없지만 같은 사진의 1유형을 확인한 것).
- 출처 줄: 1유형 사진이 한 장이라도 보이면 목록 아래 한 줄 — ko "사진: 한국관광공사 (공공누리 제1유형)" / en "Photos: Korea Tourism Organization (KOGL Type 1)" / ja "写真：韓国観光公社（KOGL Type 1）" / zh "照片：韩国观光公社（KOGL Type 1）" (PR #1559 지도 아래 줄과 같은 글).
- 잠금: `tests/unit/tour-stop-photo-integrity.test.ts` G(정류장 사진 = 1유형만), `tests/unit/tour-stop-kogl-credit.component.test.tsx`(4개 언어 줄·줄 없는 경우).

## 점검표 (운영 cocotripkr.com 2026-12-11 기준, 사진 있는 정류장 15곳)

| 투어(slug) | 정류장 | 지금 사진 | 판정 | 바꾼 뒤 | 콘텐츠랩 사진번호 · 촬영 · 촬영월 |
|---|---|---|---|---|---|
| seoul-city-full-day | 경복궁 | `/JnR5Ie_경복궁(1).webp` | 1유형 확인(눈 대조) | 그대로 + 출처 줄 | JnR5Ie · 한국관광공사 이범수 · 2023-03 |
| seoul-city-full-day | 북촌한옥마을 | `/3Xgcka_북촌한옥마을(1).webp` | 1유형 확인(눈 대조) | 그대로 + 출처 줄 | 3Xgcka · IR 스튜디오 · 2017-07 |
| seoul-city-full-day | 명동 쇼핑 | `/tourists/people-seoul-myeongdong-night.webp` | **AI 사람 사진** | **사진 뺌** (사이트에 명동 1유형 사진 없음) | — |
| seoul-city-full-day | N서울타워 (남산) | `/서울/서울 (21).jpg` | 이름에 표시 없음 → 1유형 확인(그림 지문 37/256 + 눈 대조) | 그대로 + 출처 줄 | 198zYa "사랑의 자물쇠" · 한국관광공사 이범수 · 2011-08 |
| seoul-city-full-day | 광장시장 | `/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg` | 1유형 | 그대로 + 출처 줄 | 84cpaa · 한국관광공사 이범수 · 2014-02 |
| seoul-city-full-day | 한강공원(반포) | `/1uA0qa_반포대교(1).webp` | 1유형(원본 `Type1_반포대교_…_1uA0qa(1).jpg` 재인코딩) | 그대로 + 출처 줄 | 1uA0qa · 한국관광공사 이범수 · 2017-06 |
| seoul-night-tour | 반포대교 달빛무지개분수 | `/1uA0qa_반포대교(1).webp` | 1유형 | 그대로 + 출처 줄 | 1uA0qa (위와 같음) |
| danyang-day-tour | 도담삼봉 | `/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg` | 1유형 | 그대로 + 출처 줄 | m9M3Ka · 한국관광공사 김지호 · 2019-06 |
| danyang-day-tour | 단양강 잔도 | `/Type1_단양강 잔도_한국관광공사 김지호_6yEHMa(1).jpg` | 1유형 | 그대로 + 출처 줄 | 6yEHMa · 한국관광공사 김지호 · 2021-08 |
| danyang-day-tour | 만천하스카이워크 | `/Type1_만천하스카이워크_한국관광공사 김지호_dAeuea(1).jpg` | 1유형 | 그대로 + 출처 줄 | dAeuea · 한국관광공사 김지호 · 2019-06 |
| danyang-day-tour | 고수동굴 | `/Type1_고수동굴_우창민_OKkx36(1).jpg` | 이름에 공사 표시 없어 불분명 → 1유형 확인(눈 대조) | 그대로 + 출처 줄 | OKkx36 · 우창민 · 2023-08 |
| busan-day-tour | 감천문화마을 | `/tourists/people-busan-gamcheon.webp` | **AI 사람 사진** | **사진 뺌** (사이트에 감천 1유형 사진 없음) | — |
| busan-day-tour | 광안리 해변 | `/Type1_부산 광안대교_한국관광공사 이범수_BTr8Za(1).jpg` | 1유형 | 그대로 + 출처 줄 | BTr8Za · 한국관광공사 이범수 · 2014-11 |
| busan-day-tour | 해운대 | `/tourists/people-busan-haeundae.webp` | **AI 사람 사진** | **사진 뺌** (사이트 안 근처 1유형 = 더베이101 VZJFRa 는 해변이 안 보이는 밤 테라스 사진이라 "Haeundae Beach" 와 안 맞음) | — |
| korea-multicity-3d2n | D3 감천문화마을 | `/tourists/people-busan-gamcheon.webp` | **AI 사람 사진** | **사진 뺌** | — |

정류장 사진이 원래 없는 투어: incheon-ganghwa-tour, dmz-paju-tour, nami-island-chuncheon, gyeongju-day-tour.
바꾼 뒤: 사진 11장(전부 1유형) + 출처 줄 = 서울 하루·서울 밤·단양·부산. 3박은 정류장 사진이 없어 줄도 없다.

## 1유형 근거 (2026-12-11 확인)

- 곳: 한국관광공사 **한국관광콘텐츠랩** https://conlab.visitkorea.or.kr/TAP/#/ (옛 한국관광공사 사진 갤러리가 여기로 옮겨짐). 제목으로 검색 → 사진 상세에 "본 저작물은 공공누리 제1유형 조건에 따라 이용할 수 있습니다". 화면 주소에 사진번호가 안 붙어서 **제목 검색 + 사진번호**로 찾는다.
- 우리 파일 이름 앞 6글자(또는 `Type1_…_<6글자>`) = 콘텐츠랩 사진번호. 검색 결과 자료(`POST /TAP/llm/aiTourPhotoInfo.do`)의 `contentId` 가 사진번호, `cpyrhtDivCd: "Type1"`·`orgCpyrhtNm: "제1유형"`(출처 표시 / 상업·비상업 이용 가능 / 변경·2차 저작물 가능).
- 위 표의 사진 11장(사진번호 10개 — 1uA0qa 를 두 투어가 씀) 모두 `Type1` 로 확인. 원본 기록(검색 결과 JSON·그림 지문 로그·미리보기 대조 캡처)은 운영자 PC 공유 노트 폴더 `conlab-evidence-20261211/` 에 있다. `Type1_` 원본 파일이 public 에 없는 3장(`JnR5Ie`·`3Xgcka`·`서울 (21)`)과 고수동굴 `OKkx36` 은 콘텐츠랩 미리보기와 우리 파일을 눈으로 대조해 같은 사진임을 확인했다. `서울 (21)` 은 사진번호가 이름에 없어 "N서울타워·남산서울타워·사랑의 자물쇠" 검색 결과 747장의 그림 지문과 비교 → 198zYa 만 가깝고(37/256, 나머지 97 이상) 눈으로도 같다.
- 콘텐츠랩 출처 표기 안내: 일반 = "ⓒ한국관광콘텐츠랩 또는 ⓒ한국관광공사", 촬영자를 적을 때 = "ⓒ한국관광콘텐츠랩-촬영자". 이번 줄은 일반 꼴(지도와 같은 글). 촬영자까지 적을지는 운영자 결정(위 표에 촬영자를 적어 둠).

## 새 정류장 사진을 넣을 때

1. 콘텐츠랩에서 제1유형 사진을 받는다(받은 파일 이름 = `Type1_<제목>_<촬영>_<사진번호>.jpg` 그대로 public 에).
2. 이름을 바꾸거나 webp 로 다시 구웠다면 `src/lib/koglPhotos.ts` `KOGL_TYPE1_CONFIRMED` 에 사진번호 주석과 함께 올린다.
3. `tests/unit/tour-stop-photo-integrity.test.ts` `VERIFIED_PHOTO_SUBJECTS` 에 피사체·md5 를 등록한다(파일을 직접 열어 보고).

## 남은 것 (이번에 안 고침)

- 투어 9개 갤러리 모두와 DMZ 장면 섹션(`src/components/tours/tourSceneData.ts`)에 `/tourists/` AI 사람 사진이 남아 있다. 정류장만 고쳤다.
- 1유형 사진이 같은 페이지 다른 자리에는 출처 줄 없이 나온다: 서울 하루 대표 사진·갤러리(`src/data/tours.ts` 396·398·400, JnR5Ie·3Xgcka), 장면 섹션(`src/components/tours/tourSceneData.ts` 101·116), 3박 갤러리(1007), 단양 갤러리(676, 고수동굴), 지역 페이지(`src/pages/RegionDetail.tsx` 31, `서울 (21)`). → 다음 묶음.
- 같은 규칙이 PR #1559 `src/lib/maps/mapRules.ts`(pinPhotoPath)·`mapCopy.ts`(photoCredit)와 `scripts/lib/openmontage-brief.mjs` 에도 있다. #1559 는 `Type1_` 이름 + 반포 webp 만 받고 고수동굴은 "미확인"으로 뺀다 → 그대로 합치면 지도는 경복궁·북촌·N서울타워·고수동굴을 번호 배지로, 바로 아래 목록은 사진으로 보인다(틀린 말은 아님). 둘째로 합치는 PR 이 할 일: `pinPhotoPath` 가 `isKoglType1Photo` 를 쓰게 하거나 `KOGL_TYPE1_REENCODED` 에 JnR5Ie·3Xgcka·`서울 (21)` 을 더하고, `KOGL_TYPE1_UNCONFIRMED`(고수동굴) 줄과 map-rules 시험의 같은 줄을 지우고, 지도 아래·목록 아래 출처 줄 중 하나만 남긴다.
- 명동·감천·해운대 1유형 새 사진(콘텐츠랩에서 받기)은 운영자 확인 뒤 다음 묶음.
