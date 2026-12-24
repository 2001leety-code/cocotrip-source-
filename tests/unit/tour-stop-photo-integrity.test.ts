import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOURS } from '../../src/data/tours';
import { isKoglType1Photo, KOGL_TYPE1_CONFIRMED } from '../../src/lib/koglPhotos';

// 2026-06-10 운영자 신고: 서울나이트 해방촌 stop 이 반포 분수 사진과 동일(파일만 다른 복제본),
// 단양 잔도길/스카이워크가 같은 사진 -> 투어 상세에서 연속 stop 썸네일이 똑같이 보임.
// 규약: (1) 한 투어 안에서 같은 stop 사진 재사용 금지 (2) 사진 파일은 public/ 에 실재.
//
// 2026-08-21 P0 사진 전수 감사: 위 규약만으로는 "명동 stop 에 경복궁 사진" 류를 못 잡았다.
// 실제로 stop 18곳 중 9곳이 다른 장소 사진이었다(파일명이 '서울 (3).jpg' 처럼 내용을 안 담아
// 배선한 사람도 검토한 사람도 확인할 수 없었던 게 근본 원인).
// -> 파일명 문자열 검사 대신 "내용 계약" 3종을 추가한다:
//    A. 모든 stop 사진은 VERIFIED_PHOTO_SUBJECTS 에 등록돼 있어야 한다(= 사람이 열어보고 피사체 기록).
//    B. 등록된 md5 가 public/ 실제 파일과 일치해야 한다(파일이 바뀌면 재확인 강제).
//    C. stop 이름(ko/en)이 그 사진의 허용 토큰을 포함해야 한다(장소 불일치 차단).
//    + 내용 중복도 하드코딩 목록이 아니라 실제 md5 로 계산한다.
//
// 2026-08-22 후속 감사(독립 리뷰 지적 반영) — 위 3종에 뚫려 있던 구멍 3개를 막는다:
//    D. **AI 생성 이미지 차단**: '/서울/해방촌-남산야경.jpg' 는 그림 안에 "AI로 생성한 콘텐츠"
//       워터마크가 박혀 있었는데 레지스트리가 이를 "검증본"으로 통과시키고 있었다.
//    E. **포맷 변형 중복 복구**: 중복 판정을 md5 로 바꾸면서 "같은 사진을 webp/jpg 로 각각 구운"
//       경우를 못 잡게 됐다. 2026-06-10 반포 사고가 바로 그 유형이라 사람이 묶은 목록을 되살린다.
//    F. **갤러리↔stops 교차 중복**: 두 목록을 따로 보던 탓에 같은 사진이 경로만 달리해
//       한 페이지에서 두 번 로드돼도 통과했다 → 합쳐서 본다(같은 경로는 1장으로 셈).
//
// 2026-12-11 운영자 규칙(12/10) "장소 사진 = 공공누리 1유형 + 출처 한 줄, AI 사람 사진 금지":
//    G. **stop 사진은 공공누리 1유형 확인본만** (src/lib/koglPhotos.ts isKoglType1Photo).
//
// 2026-12-12 2차(web-10-14): 갤러리·대표 사진에도 같은 규칙을 건다(G3). AI 사람 사진(/tourists/)과
//    출처 모르는 사진을 뺐다. 갤러리 첫 장 = 대표 사진, 갤러리는 1장 이상. 근거표 = docs/TOUR-STOP-PHOTO-KOGL.md.
//    2026-12-23: 맞는 진짜 사진이 없는 투어는 PHOTOLESS_TOURS 에 적고 사진 없이 둔다(그림·다른 곳 사진으로 채우지 않는다).
//    장면 사진은 그 투어 images[]·stops[].photo 안의 값만 쓰므로(tour-detail-mrt-p3) G·G3 를 따라 1유형이 된다.

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../public');

/** 맞는 1유형 사진을 아직 못 구한 투어. 사진이 오면 여기서 뺀다. */
const PHOTOLESS_TOURS = ['tour-winter-snow'];

const stopPhotoPath = (photo: unknown): string | null => {
  if (typeof photo === 'string') return photo;
  if (photo && typeof photo === 'object' && 'url' in photo) {
    const url = (photo as { url: unknown }).url;
    if (typeof url === 'string' && url.startsWith('/')) return url;
  }
  return null;
};

const md5Cache = new Map<string, string>();
const md5Of = (publicPath: string): string => {
  const cached = md5Cache.get(publicPath);
  if (cached) return cached;
  const hash = createHash('md5').update(readFileSync(join(PUBLIC_DIR, publicPath))).digest('hex').toUpperCase();
  md5Cache.set(publicPath, hash);
  return hash;
};

/**
 * 눈으로 확인한 사진 레지스트리 — 파일명이 아니라 **픽셀**을 보고 적은 것.
 *  - subject : 실제로 그 이미지에 찍혀 있는 것
 *  - matches : 이 사진을 붙여도 되는 stop 이름 조각 (stop.name.ko 또는 name.en 에 포함돼야 함)
 *  - md5     : 확인 당시 파일 내용. 파일 교체 시 테스트가 깨져 재확인을 강제한다.
 *
 * 새 stop 사진을 추가하려면: public/ 파일을 **직접 열어보고** 여기에 한 줄 등록한다.
 * (md5 = `certutil -hashfile "<파일>" MD5` 또는 `Get-FileHash -Algorithm MD5`)
 */
const VERIFIED_PHOTO_SUBJECTS: Record<string, { subject: string; matches: string[]; md5: string }> = {
  '/JnR5Ie_경복궁(1).webp': {
    subject: '경복궁 근정문 앞 한복 관람객 (현판 勤政門 판독)',
    matches: ['경복궁', 'Gyeongbokgung'],
    md5: '7A5E04F31D045FA34D217EB6F86DC90D',
  },
  '/3Xgcka_북촌한옥마을(1).webp': {
    subject: '북촌 한옥 골목과 붉은 한복 인물',
    matches: ['북촌', 'Bukchon'],
    md5: '2AE608E2FECB2CACCDB53F0DC012CAAE',
  },
  '/서울/서울 (21).jpg': {
    subject: 'N서울타워 사랑의 자물쇠 (안내판 "N SEOUL TOWER" 판독)',
    matches: ['N서울타워', 'N Seoul Tower', '남산', 'Namsan'],
    md5: 'F60AE92CBDD738719511E95B2C79B332',
  },
  '/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg': {
    subject: '전통시장 김밥 좌판 (광장시장 마약김밥)',
    matches: ['광장시장', 'Gwangjang'],
    md5: '4AD614050EC2E39FFB9F8232A4C4AB58',
  },
  '/1uA0qa_반포대교(1).webp': {
    subject: '반포대교 달빛무지개분수 야경',
    matches: ['반포', 'Banpo'],
    md5: '032D8487042E28EFD8F70BE115AF3797',
  },
  '/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg': {
    subject: '남한강 위 세 봉우리와 정자 — 도담삼봉',
    matches: ['도담삼봉', 'Dodamsambong'],
    md5: 'D46DE6E88014F9EF585AA2B93810346F',
  },
  '/Type1_단양강 잔도_한국관광공사 김지호_6yEHMa(1).jpg': {
    subject: '절벽을 따라 난 데크길과 남한강 — 단양강 잔도',
    matches: ['잔도', 'Cliff Trail'],
    md5: '91AF7D0DD1569079BD2957BBFDAA3ED0',
  },
  '/Type1_만천하스카이워크_한국관광공사 김지호_dAeuea(1).jpg': {
    subject: '나선형 전망탑과 단양강 — 만천하스카이워크',
    matches: ['만천하', 'Mancheonha'],
    md5: '0A9B1C4E801F0C7E540414B0F15CAAF8',
  },
  '/Type1_고수동굴_우창민_OKkx36(1).jpg': {
    subject: '조명 켜진 석회동굴 내부 — 고수동굴',
    matches: ['고수동굴', 'Gosu Cave'],
    md5: 'C3D700F02A59DEA68ACA0385E2816135',
  },
  '/Type1_부산 광안대교_한국관광공사 이범수_BTr8Za(1).jpg': {
    subject: '광안대교 야경 (광안리 해변 쪽 수면 너머 전망)',
    matches: ['광안', 'Gwangal'],
    md5: '5D1CB386C0858A694080BBBFF8B789ED',
  },
  // 2026-12-12: 한국관광콘텐츠랩 1유형 원본을 받아(운영자 허락) 긴 변 1600px webp 로 줄인 파일.
  '/Type1_명동거리_김형민_C5a39r.webp': {
    subject: '밤의 명동 거리 — 네온 간판과 인파 (C5a39r 명동거리 · 김형민 · 202607)',
    matches: ['명동', 'Myeongdong'],
    md5: '66B6C39B8C12164FB1363C368D56631B',
  },
  '/Type1_부산 감천문화마을_신민정_4nYtmh.webp': {
    subject: '산비탈의 알록달록한 집들과 골목 — 감천문화마을 (4nYtmh · 신민정 · 202607)',
    matches: ['감천', 'Gamcheon'],
    md5: '32F8D1ECD14AE3CEF98B43D661CBB98D',
  },
  '/Type1_해운대해수욕장_송현우_HVJ220.webp': {
    subject: '백사장과 파도, 뒤로 고층 건물 — 해운대해수욕장 (HVJ220 · 송현우 · 202607)',
    matches: ['해운대', 'Haeundae'],
    md5: 'F4946794054F63183EF00D79D4DB63E4',
  },
};

/**
 * 2026-08-22 후속 감사 — **AI 생성 이미지 차단 목록**.
 * 파일을 열면 그림 안에 "AI로 생성한 콘텐츠" 워터마크가 픽셀로 박혀 있다.
 * 실제로 가는 투어의 정류지·갤러리 사진으로 쓰면 고객에게 없는 장면을 판 것이 된다.
 * md5 는 "그 파일이 맞는지" 확인용 — 파일이 바뀌면 다시 열어보고 판단하라고 깨진다.
 */
const AI_GENERATED_PHOTOS: Record<string, { reason: string; md5: string }> = {
  '/서울/해방촌-남산야경.jpg': {
    reason: '좌하단에 "AI로 생성한 콘텐츠" 워터마크 (998x666, 주변 KTO 원본과 규격도 다름)',
    md5: '91B803D93364B5F6F7CAEAF2FF3974FB',
  },
};

/**
 * 2026-08-22 후속 감사 — **포맷만 다른 같은 사진** 목록(md5 로는 절대 못 잡는 중복).
 * 같은 원본을 webp/jpg 로 각각 인코딩하면 바이트가 달라 해시가 갈린다.
 * 2026-06-10 사고(반포 분수 사진이 4벌 → 나이트 갤러리에 3번 노출)가 바로 이 유형이라,
 * 해시 자동계산으로 바꾸면서 이 목록을 지우면 그 사고를 다시 못 잡는다.
 * 한 그룹은 한 투어(갤러리+stops 합쳐서)에서 1개까지만.
 * 새 그룹 추가 = 두 파일을 실제로 열어 같은 사진인지 눈으로 확인한 뒤.
 */
const FORMAT_VARIANT_GROUPS: string[][] = [
  // 반포대교 달빛무지개분수 — webp 1벌 + jpg 3벌(jpg 3개는 서로 md5 동일)
  [
    '/1uA0qa_반포대교(1).webp',
    '/Type1_반포대교_한국관광공사 이범수_1uA0qa(1).jpg',
    '/서울/서울 (11).jpg',
    '/서울/서울 (18).jpg',
  ],
  // 경복궁 근정문 앞 한복 인물 2명 — 둘 다 3648x5472 동일 프레임, 인코딩만 다름
  ['/JnR5Ie_경복궁(1).webp', '/서울/서울 (3).jpg'],
  // 2026-12-12 2차 — 콘텐츠랩 대조(차이 해시)로 찾고 나란히 놓고 눈으로 같은 사진임을 확인
  // 서울 밤도깨비 야시장 (J7FqPa) — 서울 밤 대표 webp + jpg
  ['/J7FqPa_서울 밤도깨비 야시장(1).webp', '/서울/서울 (2).jpg'],
  // 강화도 노을 (CbVKL2) — 강화 대표 webp + jpg
  ['/region-ganghwa.webp', '/강화도/강화도 (4).jpg'],
  // 경주 교촌마을·월정교 (McL7ma) — 3박 대표 webp + jpg 2벌(둘은 md5 동일)
  ['/hero-gyeongju.webp', '/경주/경주 (3).jpg', '/Type1_경주 교촌마을_한국관광공사 김지호_McL7ma(1).jpg'],
  // 도라전망대에서 본 경의선 철길 — webp + jpg
  ['/region-dmz.webp', '/파주_dmz/파주 (1).jpg'],
];

const nameMatchesSubject = (stopNameKo: string, stopNameEn: string, matches: string[]) =>
  matches.some((m) => stopNameKo.includes(m) || stopNameEn.toLowerCase().includes(m.toLowerCase()));

/** 한 투어가 그 페이지에서 실제로 불러오는 사진 URL 전부 (갤러리 + stops, 경로 기준 중복 제거). */
const tourPhotoUrls = (tour: (typeof TOURS)[number]): string[] => [
  ...new Set(
    [
      ...(tour.images || []),
      ...(tour.stops || []).map((s) => stopPhotoPath(s.photo)),
    ].filter((p): p is string => !!p && p.startsWith('/')),
  ),
];

const stopPhotoEntries = () =>
  TOURS.flatMap((tour) =>
    (tour.stops || []).map((stop) => ({ tour, stop, path: stopPhotoPath(stop.photo) })),
  ).filter((e): e is { tour: (typeof TOURS)[number]; stop: NonNullable<(typeof TOURS)[number]['stops']>[number]; path: string } =>
    !!e.path && e.path.startsWith('/'),
  );

describe('투어 stop 사진 정합 (사진 중복/누락 잠금)', () => {
  it('한 투어 안에서 같은 사진 경로 재사용 금지', () => {
    for (const tour of TOURS) {
      const photos = (tour.stops || [])
        .map((s) => stopPhotoPath(s.photo))
        .filter((p): p is string => !!p);
      const dups = photos.filter((p, i) => photos.indexOf(p) !== i);
      expect(dups, `${tour.slug} 에서 stop 사진 중복: ${dups.join(', ')}`).toEqual([]);
    }
  });

  it('투어 갤러리(images) 안에서 같은 사진 경로 재사용 금지', () => {
    for (const tour of TOURS) {
      const imgs = tour.images || [];
      const dups = imgs.filter((p, i) => imgs.indexOf(p) !== i);
      expect(dups, `${tour.slug} 갤러리 경로 중복: ${dups.join(', ')}`).toEqual([]);
    }
  });

  // public/ 실제 파일 md5 로 계산 — 새 복제본이 추가돼도 자동으로 잡힌다.
  // 2026-08-22: 갤러리와 stops 를 따로 보던 것을 **합쳐서** 본다. 경로가 다르면 브라우저는
  // 같은 사진이라도 두 번 내려받고, 화면에도 같은 사진이 두 번 나오기 때문(같은 경로면 1장으로 셈).
  it('한 투어가 부르는 사진(갤러리+stops) 중 내용이 같은 것이 2개 이상이면 실패', () => {
    const dupReport: string[] = [];
    for (const tour of TOURS) {
      const byHash = new Map<string, string[]>();
      for (const p of tourPhotoUrls(tour)) {
        if (!existsSync(join(PUBLIC_DIR, p))) continue; // 실재 검사는 아래 케이스가 담당
        const h = md5Of(p);
        byHash.set(h, [...(byHash.get(h) || []), p]);
      }
      for (const [h, paths] of byHash) {
        if (paths.length > 1) dupReport.push(`${tour.slug}: ${paths.join(' == ')} (md5 ${h})`);
      }
    }
    expect(dupReport, `내용 동일 사진이 한 투어 안에 2번 이상 실림:\n${dupReport.join('\n')}`).toEqual([]);
  });

  // md5 는 "바이트가 같은가"만 본다 → 같은 사진을 webp/jpg 로 각각 구우면 못 잡는다.
  // 2026-06-10 반포 분수 사고가 그 유형이라 사람이 눈으로 묶은 목록을 함께 돌린다.
  it('포맷만 다른 같은 사진(webp vs jpg)이 한 투어에 2개 이상이면 실패', () => {
    const dupReport: string[] = [];
    for (const tour of TOURS) {
      const urls = tourPhotoUrls(tour);
      for (const group of FORMAT_VARIANT_GROUPS) {
        const hits = urls.filter((p) => group.includes(p));
        if (hits.length > 1) dupReport.push(`${tour.slug}: ${hits.join(' ≈ ')} (같은 사진의 포맷 변형)`);
      }
    }
    expect(
      dupReport,
      `같은 사진이 포맷만 바뀐 채 한 투어에 두 번 실렸다 (한 벌만 남길 것):\n${dupReport.join('\n')}`,
    ).toEqual([]);
  });

  // 실제로 가는 투어에 AI 로 만든 그림을 실을 수 없다. 정류지·갤러리 양쪽 다 차단.
  it('AI 생성 이미지는 stop 사진에도 갤러리에도 쓰지 않는다', () => {
    const violations: string[] = [];
    for (const tour of TOURS) {
      for (const p of tourPhotoUrls(tour)) {
        const banned = AI_GENERATED_PHOTOS[p];
        if (banned) violations.push(`${tour.slug}: ${p} — ${banned.reason}`);
      }
    }
    expect(
      violations,
      `AI 생성 이미지가 실투어 사진으로 쓰였다:\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  // 차단 목록의 근거(그 파일이 정말 그 파일인지)도 md5 로 고정 — 파일이 바뀌면 다시 열어보라고 깨진다.
  it('AI 생성 이미지 차단 목록의 md5 가 public/ 실제 파일과 일치한다', () => {
    const drift: string[] = [];
    for (const [path, entry] of Object.entries(AI_GENERATED_PHOTOS)) {
      if (!existsSync(join(PUBLIC_DIR, path))) {
        drift.push(`${path}: 파일 없음 (목록에서 지울지 판단 필요)`);
        continue;
      }
      const actual = md5Of(path);
      if (actual !== entry.md5) drift.push(`${path}: 등록 ${entry.md5} != 실제 ${actual}`);
    }
    expect(drift, `AI 차단 목록 대상 파일이 바뀌었다. 다시 열어보고 판단할 것:\n${drift.join('\n')}`).toEqual([]);
  });

  it('stop 사진 파일이 public/ 에 실재 (깨진 경로 차단)', () => {
    for (const tour of TOURS) {
      for (const s of tour.stops || []) {
        const p = stopPhotoPath(s.photo);
        if (!p || !p.startsWith('/')) continue; // Firebase Storage URL 등은 제외
        expect(existsSync(join(PUBLIC_DIR, p)), `${tour.slug}: ${p} 파일 없음`).toBe(true);
      }
    }
  });
});

describe('투어 stop 사진 내용 계약 (P0 2026-08-21 — 장소 오배선 잠금)', () => {
  it('A. 모든 stop 사진이 검증본 레지스트리에 등록돼 있다', () => {
    const unregistered = stopPhotoEntries()
      .filter((e) => !VERIFIED_PHOTO_SUBJECTS[e.path])
      .map((e) => `${e.tour.slug} / ${e.stop.name.ko} -> ${e.path}`);
    expect(
      unregistered,
      `사진을 직접 열어 피사체를 확인하고 VERIFIED_PHOTO_SUBJECTS 에 등록할 것:\n${unregistered.join('\n')}`,
    ).toEqual([]);
  });

  it('B. 레지스트리 md5 가 public/ 실제 파일과 일치한다 (파일 교체 시 재확인 강제)', () => {
    const drift: string[] = [];
    for (const [path, entry] of Object.entries(VERIFIED_PHOTO_SUBJECTS)) {
      if (!existsSync(join(PUBLIC_DIR, path))) {
        drift.push(`${path}: 파일 없음`);
        continue;
      }
      const actual = md5Of(path);
      if (actual !== entry.md5) drift.push(`${path}: 등록 ${entry.md5} != 실제 ${actual}`);
    }
    expect(drift, `사진 내용이 바뀌었다. 다시 눈으로 확인하고 subject/md5 를 갱신할 것:\n${drift.join('\n')}`).toEqual([]);
  });

  it('C. stop 이름이 그 사진의 피사체와 일치한다 (명동에 경복궁 사진 차단)', () => {
    const mismatched: string[] = [];
    for (const e of stopPhotoEntries()) {
      const entry = VERIFIED_PHOTO_SUBJECTS[e.path];
      if (!entry) continue; // 케이스 A 가 담당
      const ko = e.stop.name.ko || '';
      const en = e.stop.name.en || '';
      if (!nameMatchesSubject(ko, en, entry.matches)) {
        mismatched.push(`${e.tour.slug} / "${ko}" 에 "${entry.subject}" 사진이 걸려 있다 (${e.path})`);
      }
    }
    expect(mismatched, `stop 과 사진 피사체 불일치:\n${mismatched.join('\n')}`).toEqual([]);
  });

  // stopPhotoEntries() 는 "/" 경로만 남긴다 → G 는 http(Storage·외부) 사진까지 보도록 따로 돈다.
  it('G. stop 사진은 공공누리 1유형 확인본만 (AI 사람 사진·출처 모르는 사진 차단)', () => {
    // 빈 목록이면 아무것도 안 보고 초록이 된다(자료 꼴이 바뀌거나 TOURS 가 비면) → 본 사진 수부터 잠근다.
    const withPhoto = TOURS.flatMap((tour) => (tour.stops || []).filter((stop) => stop.photo));
    expect(withPhoto.length, 'G 가 본 정류장 사진이 0장 — 정류장 자료 꼴이 바뀌었는지 볼 것').toBeGreaterThan(0);
    const notKogl = TOURS.flatMap((tour) =>
      (tour.stops || [])
        .filter((stop) => stop.photo && !isKoglType1Photo(stop.photo))
        .map((stop) => `${tour.slug} / ${stop.name.ko} -> ${JSON.stringify(stop.photo)}`),
    );
    expect(
      notKogl,
      `공공누리 1유형이 확인 안 된 stop 사진 — 빼거나, 한국관광콘텐츠랩에서 1유형을 확인해 src/lib/koglPhotos.ts 에 올릴 것:\n${notKogl.join('\n')}`,
    ).toEqual([]);
  });

  it('G. 공공누리 확인 목록(KOGL_TYPE1_CONFIRMED)의 파일이 public/ 에 실재한다', () => {
    const missing = KOGL_TYPE1_CONFIRMED.filter((p) => !existsSync(join(PUBLIC_DIR, p)));
    expect(missing, `확인 목록에 있는데 파일이 없다:\n${missing.join('\n')}`).toEqual([]);
  });

  it('G3. 갤러리·대표 사진도 공공누리 1유형 확인본만 (AI 사람 사진 /tourists/·출처 모르는 사진 차단)', () => {
    const checked = TOURS.flatMap((tour) => [tour.thumbnail, ...(tour.images || [])]);
    expect(checked.length, 'G3 가 본 사진이 0장 — 투어 자료 꼴이 바뀌었는지 볼 것').toBeGreaterThan(0);
    const notKogl = TOURS.flatMap((tour) =>
      [tour.thumbnail, ...(tour.images || [])]
        .filter((p) => p && !isKoglType1Photo(p))
        .map((p) => `${tour.slug} -> ${JSON.stringify(p)}`),
    );
    expect(
      notKogl,
      `공공누리 1유형이 확인 안 된 갤러리·대표 사진 — 빼거나, 한국관광콘텐츠랩에서 1유형을 확인해 src/lib/koglPhotos.ts 에 올릴 것:\n${notKogl.join('\n')}`,
    ).toEqual([]);
  });

  it('갤러리는 1장 이상이고 첫 장이 대표 사진과 같다 (목록 카드와 상세 첫 화면이 같은 사진)', () => {
    for (const tour of TOURS) {
      if (PHOTOLESS_TOURS.includes(tour.id)) {
        expect([tour.thumbnail, ...tour.images], tour.slug).toEqual(['']);
        continue;
      }
      expect((tour.images || []).length, tour.slug).toBeGreaterThan(0);
      expect((tour.images || [])[0], tour.slug).toBe(tour.thumbnail);
    }
  });
});
