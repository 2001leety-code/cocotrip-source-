// ─────────────────────────────────────────────────────────────────────────────
// CocoTrip – Tour Product Data
// 이미지: public/ 폴더 기준 경로 사용 (RegionDetail.tsx 방식 동일)
// 가격: pricing_spec.json (SSOT) 의 daily_tour_prices 에서 자동 산출.
// TOURS_RAW 의 priceFrom 은 spec 매핑 없을 때 (multicity 등) fallback.
// ─────────────────────────────────────────────────────────────────────────────
import pricingSpec from './pricing_spec.json';
import { fixedUsdAmountForProduct } from '@/lib/charterUsd';
import { closedDayNote } from '../../api/_shared/closed-days.js';

// Sales amounts use the same fixed conversion contract as checkout.
const CHARTER_USD_FIX_RATE = (pricingSpec as { charter_usd_fix_rate?: number }).charter_usd_fix_rate || 1350;

/** Tour ID → pricing_spec.daily_tour_prices key. null이면 spec에 없음 (fallback 사용). */
const TOUR_TO_CHARTER_KEY: Record<string, string | null> = {
  'tour-seoul-city':     'seoul-city',
  'tour-seoul-night':    null,             // join-in 야간 투어는 그룹 차터와 다른 고정 1인 요금 SKU
  'tour-danyang':        'seoul-suburb',   // 단양은 서울 근교 인터시티 기준
  'tour-ganghwa':        'seoul-suburb',
  'tour-dmz':            'dmz',
  'tour-nami-chuncheon': 'seoul-suburb',
  'tour-gyeongju':       'gyeongju-jeonju',
  'tour-busan-day':      'busan-day',
  'tour-multicity-3d':   null,             // 멀티데이는 spec daily 가격 없음 → priceFrom fallback
};

/** Server charge SKU per public tour. The price-spec key above is intentionally independent. */
const TOUR_TO_PRODUCT_TYPE: Record<string, string | null> = {
  'tour-seoul-city': 'charter_seoul_city',
  'tour-seoul-night': 'tour_seoul_night',
  'tour-danyang': 'charter_seoul_suburb',
  'tour-ganghwa': 'charter_seoul_suburb',
  'tour-dmz': 'charter_dmz',
  'tour-nami-chuncheon': 'charter_seoul_suburb',
  'tour-gyeongju': 'charter_gyeongju',
  'tour-busan-day': 'charter_busan',
  'tour-multicity-3d': null,
};

/** Tour 가격(KRW) — pricing_spec.json SSOT 우선, 없으면 priceFrom × fixed checkout rate.
 *  priceUnit='per_person' 투어는 spec 매핑 무시하고 priceFrom × KRW만 사용 (1인당 가격). */
export function getTourPriceKRW(tourId: string, fallbackPriceFromUSD = 0, priceUnit: 'group' | 'per_person' = 'group'): number {
  if (priceUnit === 'per_person') {
    const fixedUsd = fixedUsdAmountForProduct(getTourProductType(tourId) || '', 1);
    return (fixedUsd || fallbackPriceFromUSD) * CHARTER_USD_FIX_RATE;
  }
  const key = TOUR_TO_CHARTER_KEY[tourId];
  if (key) {
    const spec = (pricingSpec as { daily_tour_prices?: Record<string, { priceKRW?: number }> }).daily_tour_prices;
    const krw = spec?.[key]?.priceKRW;
    if (typeof krw === 'number') return krw;
  }
  return fallbackPriceFromUSD * CHARTER_USD_FIX_RATE;
}

/** PayPal createPaypalOrder.js allowed charge SKU. */
export function getTourProductType(tourId: string): string | null {
  return TOUR_TO_PRODUCT_TYPE[tourId] || null;
}

export type VehicleType = 'Staria' | 'Sprinter' | 'SprinterMid' | 'Bus';
export type TourTag = 'Popular' | 'AI-Curated' | 'Best Value' | 'New' | 'Multi-City' | 'Night Tour' | 'Nature' | 'History';

/**
 * 공개 카드 배지로 내보내면 안 되는 태그 (2026-08-11).
 *
 *   Popular / Best Value — 집계 근거가 없는 수동 라벨 (PR #1276).
 *   AI-Curated           — AI 를 서비스 행위자로 내세운다 (PR #1276 목표 미달분).
 *
 * 태그 값 자체는 지우지 않는다. 필터 칩·검색은 그대로 이 태그로 거르고,
 * 어드민(`ProductEditor/BasicInfoTab`)도 계속 편집할 수 있다 — **공개 카드
 * 배지에서만** 뺀다.
 *
 * 비교는 정규화 후에 한다. 값이 어드민 입력·상품 데이터에서 오므로
 * `AI Curated` / `ai-curated` / `Best  Value` 같은 변형이 들어올 수 있고,
 * 정확 문자열 Set 은 그 변형을 전부 통과시킨다.
 */
const UNGROUNDED_BADGE_KEYS = new Set(['popular', 'bestvalue', 'aicurated']);

const badgeKey = (tag: string): string => tag.toLowerCase().replace(/[^a-z0-9]/g, '');

export function isUngroundedBadgeTag(tag: string): boolean {
  return UNGROUNDED_BADGE_KEYS.has(badgeKey(tag));
}

/** 공개 카드가 노출할 첫 배지 태그. 근거 없는 태그는 건너뛴다. 남는 게 없으면 undefined(배지 미렌더). */
export function publicBadgeTag<T extends string>(tags: readonly T[] | null | undefined): T | undefined {
  return (tags || []).find((tag) => !isUngroundedBadgeTag(tag));
}
export type TourRegion = 'Seoul' | 'Busan' | 'Jeju' | 'Danyang' | 'Ganghwa' | 'DMZ' | 'Chuncheon' | 'Gyeongju' | 'Incheon' | 'Multi-City';

export type I18nString = {
  ko: string;
  en: string;
  ja: string;
  zh: string;
};

export type TourHighlight = {
  icon: string;
  text: I18nString;
};

/** 운전기사 가능 언어. 영업 정책상 일본어/중국어는 추가 요금일 수 있음 (pricing_spec.json `addons` 참조). */
export type DriverLanguage = 'en' | 'ja' | 'zh';

/** 투어 stop 간 이동 정보. 정적 데이터 — 영업가이드 기준. */
export type TourTransit = {
  method: 'walk' | 'car' | 'transit';
  /** 분 단위 추정 시간. */
  minutes: number;
  /** km 단위. 도보 시 생략. */
  distance_km?: number;
  /** "지하철 4호선 + 도보" 같은 보조 안내 (i18n optional). */
  note?: I18nString;
};

/** 투어 일정의 한 stop. 시간순 배열로 Tour.stops 에 저장. */
export type TourStop = {
  /** "09:30" 24시간 형식 */
  time: string;
  /** stop 이름 (한국어 = naver map 검색용 정식 명칭, 다른 언어 = 표시용) */
  name: I18nString;
  /** 머무는 시간 (분) */
  stay_min: number;
  /**
   * 사진 — 두 형태 모두 허용:
   *   1) string: /public 기준 경로 (정적 9 투어 legacy)
   *   2) TourPhoto: Firebase Storage URL + alt/blurhash/variants (어드민 등록)
   * resolvePhotoUrl() 가 양쪽 통합 처리. UI 렌더 시 그 헬퍼 사용 의무.
   */
  photo?: string | TourPhoto;
  /** 무엇을 보고/하는지 1-2문장 설명 */
  description: I18nString;
  /** 입장료 (KRW). 0 또는 생략 시 무료. */
  entry_fee_krw?: number;
  /** 현지 팁 — 추천 메뉴, 포토 스팟, 시간대 주의 등 */
  tip?: I18nString;
  /** 네이버 지도 직링크 (없으면 PlanDetailPage 패턴으로 자동 생성 가능) */
  naver_map_url?: string;
  /**
   * 위경도 (WGS84). 투어 상세 지도(CourseMiniMap)에 핀을 찍는 근거.
   * 없으면 그 stop은 지도에서 생략된다(핀 없이 타임라인에만 표시).
   * 점심 등 식당이 고정되지 않은 stop은 근사 좌표라 어드민에서 보정 가능.
   */
  lat?: number;
  lng?: number;
  /** 이전 stop에서 여기로 오는 방법. 첫 stop은 생략. */
  transit_from_prev?: TourTransit;
};

// ─────────────────────────────────────────────────────────────────────────────
// v3 OTA-standard types (Phase 1, 2026-05-19) — Firestore 기반 어드민 상품 등록
// 모두 optional. 기존 정적 9 투어는 영향 없음. tours-firestore.ts CRUD 가 사용.
// ─────────────────────────────────────────────────────────────────────────────

/** 사진 객체 — Firebase Storage 마이그용. legacy_public_path 가 /public 폴백. */
export type TourPhoto = {
  /** Firebase Storage HTTPS URL 또는 /public 정적 경로 */
  url: string;
  alt: I18nString;
  width?: number;
  height?: number;
  /** 로딩 placeholder (선택) */
  blurhash?: string;
  /** 정적 마이그용 — /public 경로 보존. resolvePhotoUrl() 이 처리. */
  legacy_public_path?: string;
  /**
   * P109 (2026-05-20): Firebase Extension storage-resize-images 가 비동기로
   * 생성하는 variant URLs. 모바일/데스크톱 srcset 분기 + LCP 5초→1초 개선.
   * 모두 optional — Extension 미설치 환경 / 기존 사진 (backfill 안 함) 도
   * resolvePhotoUrl 가 자동 원본 폴백. webp 단일 포맷.
   */
  variants?: {
    /** 400×400 (모바일 thumbnail / TourCard) */
    '400'?: string;
    /** 800×800 (모바일 갤러리) */
    '800'?: string;
    /** 1600×1600 (데스크톱 풀 갤러리) */
    '1600'?: string;
  };
};

/** P109: TourPhoto.variants 의 키 — srcset 생성 / preferredWidth 매칭에 사용. */
export type TourPhotoVariantWidth = '400' | '800' | '1600';

export type GuideType = 'live_guide' | 'driver_only' | 'audio' | 'self_guided';

/** 다중 픽업 존 — meeting_point.kind='multi_zone' 일 때 */
export type PickupZone = {
  id: string;
  name: I18nString;
  area_label: I18nString;
  surcharge_krw?: number;
  /** "HH:mm" KST */
  pickup_time?: string;
};

export type MeetingPoint = {
  kind: 'hotel_pickup' | 'fixed_address' | 'multi_zone';
  address?: I18nString;
  lat?: number;
  lng?: number;
  photo?: TourPhoto;
  instructions?: I18nString;
  naver_map_url?: string;
  google_maps_url?: string;
  zones?: PickupZone[];
};

/** 출발 시간 슬롯 — `tours/{id}/slots` 서브컬렉션에 저장 가능 (또는 메인 doc 배열). */
export type TourSlot = {
  id: string;
  /** "HH:mm" 24시간 KST */
  start_time: string;
  price_modifier_krw?: number;
  capacity?: number;
  label?: I18nString;
  is_active: boolean;
};

export type CancellationTier = {
  hours_before: number;
  /** 0-100 정수 % */
  refund_percent: { general: number; gold: number; platinum: number };
};

export type CancellationPolicy = {
  /** 'inherit_global' = RefundPolicyModal 의 글로벌 표 사용 */
  kind: 'inherit_global' | 'custom';
  tiers?: CancellationTier[];
  /** 글로벌 NOTES 위에 추가됨 (4-lang) */
  extra_notes?: I18nString[];
};

export type FAQ = {
  id: string;
  question: I18nString;
  answer: I18nString;
  /** 낮은 숫자가 위 */
  order: number;
};

export type Suitability = {
  min_age?: number;
  max_age?: number;
  fitness_level?: 'easy' | 'moderate' | 'challenging';
  wheelchair_accessible?: boolean;
  stroller_friendly?: boolean;
  pregnancy_safe?: boolean;
  infant_seat_available?: boolean;
  notes?: I18nString;
};

export type TourStatus = 'draft' | 'published' | 'archived';

export type Tour = {
  id: string;
  slug: string;
  region: TourRegion;
  title: I18nString;
  summary: I18nString;
  description: I18nString;
  priceFrom: number;   // USD. priceUnit='group'(default) → 차량 1대 그룹가, 'per_person' → 1인당
  /** 가격 단위. 미지정 시 'group' (전세 차량 1대 기준). 'per_person' 투어는 결제 시 priceFrom × pax. */
  priceUnit?: 'group' | 'per_person';
  currency: 'USD';
  durationDays: number;
  durationHours?: number; // 당일 투어 시 시간 단위
  isNightTour?: boolean;
  vehicleType: VehicleType;
  maxPax: number;
  thumbnail: string;       // /public 기준 메인 사진 (legacy) 또는 TourPhoto.url
  images: string[];        // /public 기준 갤러리 사진들 (legacy) 또는 photos[].url
  tags: TourTag[];
  highlights: TourHighlight[];

  // ── v1 신규 (Tour data model — 2026-04-25)
  /** 기본 운전기사 가능 언어. 미설정 시 ['en'] 가정. */
  driverLanguages?: DriverLanguage[];
  /** 시간순 stops 배열 (P0-가3). 미설정 시 상세에 "coming soon" 폴백. */
  stops?: TourStop[];
  /** 투어별 default 픽업 위치 (예: 서울 시내 호텔). 명시 안 하면 글로벌 default. */
  defaultPickup?: I18nString;

  // ── v2 신규 (rating + included/excluded — 2026-04-25)
  /** 평점 (5점 만점). 미설정 시 카드/상세에 평점 칩 미표시. */
  rating?: number;
  /** 리뷰 수. */
  reviewCount?: number;
  /** 평점 출처. 'internal' = 자체 집계, 외부 API 도입 시 변경. */
  reviewSource?: 'internal' | 'google';
  /** 투어별 추가 included 항목. 미설정 시 GLOBAL_INCLUDED만 표시. */
  included?: TourHighlight[];
  /** 투어별 추가 excluded 항목. 미설정 시 GLOBAL_EXCLUDED만 표시. */
  excluded?: TourHighlight[];

  // ── v3 신규 (Phase 1, 2026-05-19) — Firestore 어드민 상품 등록 시스템
  /** 데이터 출처. undefined/false='static' (tours.ts 정적), 'firestore' 는 어드민 등록. */
  source?: 'static' | 'firestore';
  /** draft = 어드민 작성 중 (운영자만 조회), published = 공개, archived = 비공개 */
  status?: TourStatus;
  /** 낙관적 lock 용. 어드민 두 명 동시 편집 충돌 감지. */
  version?: number;
  /** 운영자가 publish 한 시각 (ms epoch) */
  publishedAt?: number;
  createdAt?: number;
  updatedAt?: number;
  createdBy?: string;
  updatedBy?: string;
  /** cleanup cron 보호 플래그 (architecture index 의 PDF golden 패턴 동일) */
  do_not_delete?: boolean;

  // 미디어 (v2)
  /** 신규 사진 갤러리. images[] 보다 우선. 비어있으면 images[] 폴백. */
  photos?: TourPhoto[];
  thumbnail_photo?: TourPhoto;
  video_embed_url?: string;
  /** 즉시확정 컷오프 최소 인원 */
  minPax?: number;

  // 가이드 / 미팅
  guide_type?: GuideType;
  meeting_point?: MeetingPoint;

  // 가격 표시
  price_display_note?: I18nString;

  // 시간 슬롯 (메인 doc 인라인 — slot 1-10개라 서브컬렉션 미사용)
  slots?: TourSlot[];

  // 취소 정책 (투어별 override)
  cancellation_policy?: CancellationPolicy;

  // 적합성 / 준비물 / 중요 정보
  suitability?: Suitability;
  what_to_bring?: I18nString;
  important_info?: I18nString;

  // FAQ (메인 doc 인라인 — 20개 cap)
  faqs?: FAQ[];
};

// ─────────────────────────────────────────────────────────────────────────────
// 글로벌 default 포함/불포함 — 모든 투어 공통 베이스라인.
// pricing_spec.json `includes`/`excludes` 와 동기화.
// ─────────────────────────────────────────────────────────────────────────────
export const GLOBAL_INCLUDED: TourHighlight[] = [
  { icon: 'Car',    text: { ko: '전용 스타리아 차량', en: 'Private Staria van', ja: '専用スターリア車両', zh: '专属Staria面包车' } },
  { icon: 'User',   text: { ko: '영어 가능 기사', en: 'English-speaking driver', ja: '英語対応ドライバー', zh: '英语司机' } },
  { icon: 'Fuel',   text: { ko: '연료비·톨비·주차비', en: 'Fuel · Tolls · Parking', ja: '燃料・料金所・駐車場', zh: '燃油费·过路费·停车费' } },
  { icon: 'Heart',  text: { ko: '톨비 포함 (현장 추가 비용 0)', en: 'Tolls included (no on-site extras)', ja: '通行料込み（現場追加費用なし）', zh: '含过路费（无现场额外费用）' } },
];

export const GLOBAL_EXCLUDED: TourHighlight[] = [
  { icon: 'Utensils',  text: { ko: '식사 비용 (별도 결제)', en: 'Meals (pay-as-you-go)', ja: '食事代（別途）', zh: '餐费（另付）' } },
  { icon: 'Ticket',    text: { ko: '입장료·액티비티 (옵션 패스로 통합 가능)', en: 'Attraction entry (optional pass available)', ja: '入場料・アクティビティ（オプションパスあり）', zh: '景点门票（可选通票）' } },
  { icon: 'Plane',     text: { ko: '호텔 픽업 외 지역은 추가 협의', en: 'Pickups outside metro hotels (custom quote)', ja: 'メトロ外送迎は別途見積', zh: '市区酒店外接送另议' } },
];

// ─────────────────────────────────────────────────────────────────────────────
// 투어 데이터 — 실제 사진 경로 사용
// ─────────────────────────────────────────────────────────────────────────────
const TOURS_RAW: Tour[] = [

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 1. 서울 시티투어 (당일)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-seoul-city',
    slug: 'seoul-city-full-day',
    region: 'Seoul',
    title: {
      ko: '서울 시티투어 (1일)',
      en: 'Seoul City Full-Day Tour',
      ja: 'ソウル シティツアー（1日）',
      zh: '首尔城市一日游',
    },
    summary: {
      ko: '경복궁·북촌·명동·한강 — 서울 핵심 명소를 하루에 · 톨비 포함',
      en: 'Gyeongbokgung · Bukchon · Myeongdong · Han River — tolls included',
      ja: '景福宮・北村・明洞・漢江 — 通行料込み',
      zh: '景福宫·北村·明洞·汉江 — 含过路费',
    },
    description: {
      ko: '전용 스타리아 차량과 영어 기사님과 함께 서울의 핵심 명소를 알차게 둘러봅니다. 경복궁의 고즈넉한 아침, 북촌한옥마을의 골목길, 명동 쇼핑, 저녁 무렵의 한강 공원까지. 톨비·주차비 전부 포함 — 현장 추가 비용 제로.',
      en: "Explore Seoul's top landmarks in a private Staria van with an English-speaking driver. Gyeongbokgung's morning calm, Bukchon Hanok Village alleyways, Myeongdong shopping, and early evening by the Han River. Tolls and parking all included.",
      ja: 'スタリア専用車両と英語対応ドライバーでソウルの名所を巡ります。景福宮の静かな朝、北村韓屋村の路地、明洞ショッピング、夕方の漢江まで。通行料・駐車場がすべて込み。',
      zh: '乘坐专属Staria面包车，配备英语司机，游览首尔主要景点。景福宫清晨、北村韩屋村小巷、明洞购物、傍晚的汉江。过路费·停车费全含。',
    },
    priceFrom: 259, // fallback only — spec daily_tour_prices.seoul-city (₩350,000) overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 9,
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/JnR5Ie_경복궁(1).webp',
    images: [
      '/JnR5Ie_경복궁(1).webp',
      '/3Xgcka_북촌한옥마을(1).webp',
      '/Type1_북촌한옥마을_라이브스튜디오_dJ6Ara.jpg',
      // 2026-08-22 후속 감사 제거: '/서울/서울 (3).jpg' 는 위 '/JnR5Ie_경복궁(1).webp' 와
      // 같은 사진의 JPEG 재인코딩본(둘 다 3648x5472, 근정문 앞 같은 인물 2명) → 캐러셀 중복.
      // md5 는 다르므로(포맷 변형) 해시 비교로는 못 잡는다 → 테스트의 FORMAT_VARIANT_GROUPS 로 잠금.
      '/Type1_경복궁 근정전_한국관광공사 김지호_4hPP1a(1).jpg',
      '/1uA0qa_반포대교(1).webp',
    ],
    tags: ['Popular', 'AI-Curated'],
    highlights: [
      { icon: 'Landmark', text: { ko: '경복궁·북촌한옥마을 포함', en: 'Gyeongbokgung · Bukchon Hanok Village', ja: '景福宮・北村韓屋村', zh: '景福宫·北村韩屋村' } },
      // 2026-12-23: 화요일은 경복궁이 쉰다(한국관광공사 안내). 예약 전에 보이게 한다.
      { icon: 'CalendarX', text: {
        ko: '경복궁은 화요일에 쉽니다. 경복궁을 보시려면 다른 요일을 골라 주세요',
        en: 'Gyeongbokgung is closed on Tuesdays. To see the palace, please pick another day',
        ja: '景福宮は火曜日が休みです。ご覧になりたい方は別の曜日をお選びください',
        zh: '景福宫周二休息。想参观请选择其他日期' } },
      { icon: 'ShoppingBag', text: { ko: '명동 쇼핑·먹거리 탐방', en: 'Myeongdong shopping & street food', ja: '明洞ショッピング＆屋台', zh: '明洞购物及街头美食' } },
      { icon: 'Sunset', text: { ko: '저녁 무렵 한강공원 산책', en: 'Early evening at a Han River park', ja: '夕方の漢江公園散歩', zh: '傍晚漫步汉江公园' } },
      { icon: 'Shield', text: { ko: '톨비·주차비 전부 포함', en: 'Tolls · Parking — all included', ja: '通行料・駐車場 全込み', zh: '过路费·停车费全含' } },
    ],
    driverLanguages: ['en', 'ja', 'zh'],
    defaultPickup: {
      ko: '서울 시내 호텔 (명동·강남·홍대·종로 권역)',
      en: 'Seoul metro hotels (Myeongdong, Gangnam, Hongdae, Jongno)',
      ja: 'ソウル都心ホテル（明洞・江南・弘大・鍾路）',
      zh: '首尔市区酒店（明洞·江南·弘大·钟路）',
    },
    stops: [
      {
        time: '09:30',
        name: { ko: '경복궁', en: 'Gyeongbokgung Palace', ja: '景福宮', zh: '景福宫' },
        lat: 37.57861, lng: 126.97722,
        stay_min: 90,
        photo: '/JnR5Ie_경복궁(1).webp',
        description: {
          ko: '조선 5대 궁궐 중 가장 큰 정궁. 수문장 교대식이 핵심. 한복을 입으면 입장 무료.',
          en: 'The grandest of Joseon\'s five palaces. Watch the changing of the guard and enter free if wearing hanbok.',
          ja: '朝鮮5大宮殿の最大規模。守門将交代式が見どころ。韓服着用で入場無料。',
          zh: '朝鲜5大宫殿中规模最大。可观看守门将交代仪式，着韩服可免费入场。',
        },
        entry_fee_krw: 3000,
        tip: {
          ko: '수문장 교대식 10:00, 14:00 (화요일 쉼). 한복 대여 ₩15,000부터 (Add-on 가능).',
          en: 'Guard ceremonies at 10:00 and 14:00 (not on Tuesdays). Hanbok rental from ₩15,000 (available as add-on).',
          ja: '守門将交代式は10:00と14:00（火曜休み）。韓服レンタル₩15,000～（オプション追加可）。',
          zh: '守门将交代仪式 10:00、14:00（周二休息）。韩服租赁 ₩15,000 起（可作为附加选项）。',
        },
      },
      {
        time: '11:00',
        name: { ko: '북촌한옥마을', en: 'Bukchon Hanok Village', ja: '北村韓屋村', zh: '北村韩屋村' },
        lat: 37.58239, lng: 126.98586,
        stay_min: 60,
        photo: '/3Xgcka_북촌한옥마을(1).webp',
        description: {
          ko: '600년 역사의 한옥 거리. 가회동 31번지가 대표 포토 스팟이며 주민이 실거주하니 정숙 관람 필수.',
          en: 'A 600-year-old hanok district. Gahoe-dong 31 is the iconic photo spot — residents still live here, so quiet visiting is essential.',
          ja: '600年の歴史を持つ韓屋街。嘉会洞31番地が代表フォトスポット。住民が居住しているため静粛にご見学を。',
          zh: '600年历史的韩屋街道。嘉会洞31番地为标志性拍照点，居民实际居住，请保持安静。',
        },
        entry_fee_krw: 0,
        tip: {
          ko: '11~13시 사이 가장 한적. 평일 방문 권장.',
          en: 'Quietest between 11 AM-1 PM. Weekday visits recommended.',
          ja: '11時～13時が最も空いています。平日の訪問がおすすめ。',
          zh: '11时至13时人最少，建议工作日参观。',
        },
        transit_from_prev: { method: 'walk', minutes: 12, distance_km: 0.9 },
      },
      {
        time: '12:00',
        name: { ko: '인사동·익선동 점심', en: 'Insadong / Ikseondong Lunch', ja: '仁寺洞・益善洞ランチ', zh: '仁寺洞·益善洞午餐' },
        lat: 37.5709, lng: 126.9844,
        stay_min: 75,
        // 2026-08-21 사진 전수 감사: 기존 '/서울/서울 (1).jpg' 는 실제로 북촌한옥마을 사진
        // (Type1_북촌한옥마을_라이브스튜디오_dJ6Ara.jpg 와 md5 동일) → 인사동·익선동과 무관.
        // public/ 에 인사동/익선동 사진이 없어 추측 대체 대신 사진 없이 렌더.
        description: {
          ko: '전통 공예·갤러리·찻집의 골목. 익선동 한옥 카페골목과 함께 도보 이동, 한정식 또는 비빔밥 추천.',
          en: 'Traditional crafts, galleries, and tea houses. Walk to Ikseondong hanok cafe alley — try Korean set menu or bibimbap.',
          ja: '伝統工芸・ギャラリー・茶屋の路地。益善洞韓屋カフェ通りも徒歩圏内。韓定食やビビンバがおすすめ。',
          zh: '传统工艺·画廊·茶屋的小巷。可步行至益善洞韩屋咖啡街，推荐韩定食或拌饭。',
        },
        entry_fee_krw: 0,
        tip: {
          ko: '추천 식당 — 한식왕비집(한우갈비탕), 토속촌(삼계탕). 점심 1인 ₩15,000~25,000.',
          en: 'Recommended — Hansik Wangbi (hanwoo galbitang), Tosokchon (samgyetang). Lunch ₩15,000-25,000 per person.',
          ja: 'おすすめ — Hansik Wangbi（韓牛カルビ湯）、Tosokchon（参鶏湯）。ランチ1人₩15,000～25,000。',
          zh: '推荐餐厅 — Hansik Wangbi（韩牛排骨汤）、Tosokchon（参鸡汤）。午餐人均 ₩15,000-25,000。',
        },
        transit_from_prev: { method: 'walk', minutes: 8, distance_km: 0.6 },
      },
      {
        time: '13:30',
        name: { ko: '명동 쇼핑', en: 'Myeongdong Shopping', ja: '明洞ショッピング', zh: '明洞购物' },
        lat: 37.5636, lng: 126.9827,
        stay_min: 90,
        // 2026-12-12: 한국관광콘텐츠랩 1유형 C5a39r(명동거리·김형민·202607)을 받아 붙였다(운영자 허락 12/12).
        // 밤 거리 사진이라 13:30 정류장과 시간대가 다르다 — 운영자가 알고 허락했다. AI 사람 사진
        // '/tourists/people-seoul-myeongdong-night.webp' 는 12/11 에 뺐다. 2026-08-21 감사: '/서울/서울 (3).jpg' 는 경복궁 사진이었다.
        photo: '/Type1_명동거리_김형민_C5a39r.webp',
        description: {
          ko: '서울 최대 쇼핑 거리. K-뷰티(올리브영·시코르), 길거리 음식, 면세점 밀집.',
          en: 'Seoul\'s biggest shopping street. K-beauty (Olive Young, Sikkor), street food, and duty-free shops.',
          ja: 'ソウル最大のショッピングストリート。K-ビューティー（オリーブヤング・シコル）、屋台、免税店が集中。',
          zh: '首尔最大购物街。K-美妆（Olive Young、Sikkor）、街头小吃、免税店云集。',
        },
        entry_fee_krw: 0,
        tip: {
          ko: '오후 4시 이후 길거리 음식 매대가 본격 오픈. 부가세 환급은 즉시 환급 매장 확인.',
          en: 'Street food stalls open in earnest after 4 PM. Look for instant tax-refund stores.',
          ja: '16時以降に屋台が本格オープン。即時免税店の表示を確認。',
          zh: '下午4点后街头小吃摊位正式营业。请确认即时退税店标示。',
        },
        transit_from_prev: { method: 'car', minutes: 12, distance_km: 3.5 },
      },
      {
        time: '15:00',
        name: { ko: 'N서울타워 (남산)', en: 'N Seoul Tower (Namsan)', ja: 'Nソウルタワー（南山）', zh: 'N首尔塔（南山）' },
        lat: 37.55143, lng: 126.988,
        stay_min: 90,
        // 2026-08-21 사진 전수 감사: 기존 '/서울/서울 (7).jpg' 는 경복궁 근정전 야경
        // (Type1_경복궁 근정전_한국관광공사 김지호_4hPP1a(1).jpg 와 md5 동일) → 교체.
        // 대체 사진은 안내판에 "N SEOUL TOWER" 가 찍힌 남산 사랑의 자물쇠 실물 확인본.
        photo: '/서울/서울 (21).jpg',
        description: {
          ko: '서울 360도 전망대. 전용 차량은 정상까지 갈 수 없어, 케이블카나 순환버스로 갈아타고 올라갑니다. 사랑의 자물쇠와 도심 전망 촬영지.',
          en: '360° Seoul panorama. Your private vehicle cannot drive to the top, so you change to the cable car or shuttle bus. Famous for love locks and skyline photos.',
          ja: 'ソウル360°展望台。専用車は山頂まで入れないため、ケーブルカーか循環バスに乗り換えて上がります。愛のロックと街並みの撮影スポット。',
          zh: '首尔360°观景台。专车不能开到山顶，需换乘缆车或循环巴士上山。情侣锁和城市全景拍摄热点。',
        },
        entry_fee_krw: 16000,
        tip: {
          ko: '케이블카 왕복 ₩14,000 + 전망대 입장 ₩16,000. 차량은 정상 주차 불가, 도서관 환승 필요.',
          en: 'Cable car round-trip ₩14,000 + observatory ₩16,000. Vehicle parking only at base — transfer to shuttle.',
          ja: 'ケーブルカー往復₩14,000＋展望台入場₩16,000。車両は山頂駐車不可、図書館で乗り換え。',
          zh: '缆车往返 ₩14,000 + 观景台入场 ₩16,000。车辆仅可停山下，需换乘班车。',
        },
        transit_from_prev: { method: 'car', minutes: 10, distance_km: 2.0 },
      },
      {
        time: '16:45',
        name: { ko: '광장시장', en: 'Gwangjang Market', ja: '広蔵市場', zh: '广藏市场' },
        lat: 37.57, lng: 126.999,
        stay_min: 60,
        // 2026-08-21 사진 전수 감사: 기존 '/서울/서울 (10).jpg' 는 김장(김치 만들기) 사진
        // (Type1_김치 만들기_한국관광공사 김지호_Kg5oKa(1).jpg 와 md5 동일) → 광장시장 아님.
        photo: '/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg',
        description: {
          ko: '100년 전통 재래시장. 빈대떡, 마약김밥, 육회, 칼국수가 명물.',
          en: '100-year-old traditional market. Famed for bindae-tteok (mung bean pancake), mayak gimbap, raw beef tartare, kalguksu.',
          ja: '100年伝統の伝統市場。ビンデトック（緑豆チヂミ）、麻薬キンパ、ユッケ、カルグクスが名物。',
          zh: '百年传统市场。绿豆煎饼、麻药饭卷、生牛肉、刀削面是招牌。',
        },
        entry_fee_krw: 0,
        tip: {
          ko: '빈대떡 1장 ₩6,000, 마약김밥 1줄 ₩3,000. 17시 이후 더 활기참.',
          en: 'Bindae-tteok ₩6,000/piece, mayak gimbap ₩3,000/roll. Livelier after 5 PM.',
          ja: 'ビンデトック1枚₩6,000、麻薬キンパ1本₩3,000。17時以降がより賑わう。',
          zh: '绿豆煎饼 ₩6,000/张，麻药饭卷 ₩3,000/条。下午5点后更热闹。',
        },
        transit_from_prev: { method: 'car', minutes: 15, distance_km: 4.5 },
      },
      {
        time: '18:00',
        name: { ko: '한강공원 (반포)', en: 'Banpo Hangang Park', ja: '盤浦漢江公園', zh: '盘浦汉江公园' },
        lat: 37.5155, lng: 126.9959,
        stay_min: 60,
        photo: '/1uA0qa_반포대교(1).webp',
        description: {
          ko: '반포대교가 보이는 한강 산책. 저녁 6시쯤 도착해 한 시간 머뭅니다. 겨울에는 이미 어둡고, 여름에는 아직 밝습니다.',
          en: 'A riverside walk with a view of Banpo Bridge. We arrive around 6 PM and stay an hour: already dark in winter, still light in summer.',
          ja: '盤浦大橋を望む漢江の散歩。18時頃に着いて1時間過ごします。冬はもう暗く、夏はまだ明るい時間です。',
          zh: '在可以看到盘浦大桥的汉江边散步。约18:00到达，停留一小时。冬季天已黑，夏季天还亮。',
        },
        entry_fee_krw: 0,
        tip: {
          ko: '무지개분수 저녁 공연(4~10월)은 이 투어가 떠난 뒤에 시작합니다. 분수를 보시려면 서울 나이트투어가 맞습니다. 도시락이나 치맥 추천.',
          en: 'Evening Rainbow Fountain shows (April to October) start after this tour leaves. For the fountain, choose the Seoul Night Tour. A picnic or chimaek goes well here.',
          ja: '虹の噴水の夜の公演（4〜10月）は、このツアーの出発後に始まります。噴水をご覧になりたい方はソウルナイトツアーをどうぞ。お弁当やチメクがおすすめです。',
          zh: '彩虹喷泉的晚间表演（4–10月）在本行程离开后才开始。想看喷泉，请选择首尔夜游。建议自备便当或炸鸡啤酒。',
        },
        transit_from_prev: { method: 'car', minutes: 25, distance_km: 9.0 },
      },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 2. 서울 나이트투어
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-seoul-night',
    slug: 'seoul-night-tour',
    region: 'Seoul',
    isNightTour: true,
    title: {
      ko: '서울 나이트투어',
      en: 'Seoul Night Tour',
      ja: 'ソウル ナイトツアー',
      zh: '首尔夜游',
    },
    // 2026-12-23 새 일정: 반포를 맨 먼저. 봄·여름에는 강에서 해가 지는 것을 보고, 겨울에는 세빛섬 카페(밤 9시 닫음)가 열려 있는 동안
    //   몸을 녹인다. 저녁은 이태원(고기구이, 할랄·채식 식당이 걸어갈 거리), 야경은 그 언덕의 부군당역사공원.
    //   북악 팔각정은 주차장 공사(2026-06-08부터, 다시 여는 날 안내 없음)로 뺐다. 이동 시간 = 카카오맵 금요일 저녁 예측(2027-01-08).
    summary: {
      ko: '명동 집합 → 반포 한강(4~8월 노을, 4~10월 분수)과 잠수교 → 이태원에서 한국식 고기구이 저녁 → 언덕 위 서울 야경 → 명동 도착 · 같이 타는 투어',
      en: 'Shared tour: Myeongdong meet · Banpo riverside (sunset Apr–Aug, fountain Apr–Oct) and Jamsu Bridge · Korean BBQ dinner in Itaewon · hilltop city lights · Myeongdong drop-off',
      ja: '乗り合いツアー：明洞集合・盤浦の漢江（夕日は4〜8月、噴水は4〜10月）と潜水橋・梨泰院で韓国式焼肉の夕食・丘の上の夜景・明洞ドロップオフ',
      zh: '拼车游：明洞集合·盘浦汉江（4–8月日落，4–10月喷泉）与潜水桥·梨泰院韩式烤肉晚餐·山坡上的首尔夜景·明洞下车',
    },
    description: {
      ko: '오후 6시 명동역 3번 출구 작은 공원에서 모임 → 반포한강공원과 잠수교 걷기 (1시간 15분, 4~8월 맑은 날에는 강에서 노을을 보고, 달빛무지개분수는 4~10월만 가동) → 이태원에서 저녁 (1시간 20분, 한국식 고기구이를 함께 먹고 밥값은 각자) → 걸어서 언덕 위 이태원부군당역사공원에서 N서울타워와 서울 야경 (25분) → 밤 10시 30분쯤 명동 도착. 약 4시간 30분 코스이고, 다른 손님과 함께 타는 투어입니다.',
      en: 'Meet 6 PM at the small park by Myeongdong Station Exit 3 → Banpo Hangang Park and a walk on Jamsu Bridge (1 h 15 min; on clear days from April to August you see the sunset over the river, and the Rainbow Fountain runs April–October only) → dinner in Itaewon (1 h 20 min; Korean BBQ together, and you pay for your own food) → a short walk uphill to Itaewon Bugundang History Park for N Seoul Tower and the city lights (25 min) → back in Myeongdong around 10:30 PM. About 4.5 hours, shared with other guests.',
      ja: '18時に明洞駅3番出口の小さな公園に集合 → 盤浦漢江公園と潜水橋の散歩（1時間15分。4〜8月の晴れた日は川辺で夕日を見られ、月光虹噴水は4〜10月のみ）→ 梨泰院で夕食（1時間20分、韓国式焼肉をみんなで。食事代は各自）→ 歩いて丘の上の梨泰院府君堂歴史公園へ、Nソウルタワーとソウルの夜景（25分）→ 22時30分ごろ明洞着。約4時間30分、ほかのお客様と一緒のツアーです。',
      zh: '18:00在明洞站3号出口的小公园集合 → 盘浦汉江公园和潜水桥漫步（1小时15分钟；4–8月晴天可在江边看日落，月光彩虹喷泉仅4–10月运行）→ 梨泰院晚餐（1小时20分钟，一起吃韩式烤肉，餐费自付）→ 步行上坡到梨泰院府君堂历史公园，看N首尔塔和首尔夜景（25分钟）→ 约22:30回到明洞。全程约4.5小时，与其他客人同乘。',
    },
    priceFrom: 49,
    priceUnit: 'per_person',
    currency: 'USD',
    durationDays: 1,
    durationHours: 4.5,
    vehicleType: 'Staria',
    maxPax: 7,
    minPax: 3, // 운영자 2026-12-23 통화: 다른 손님과 같이 타기, 최소 3명. 글은 src/lib/sharedTour.ts
    thumbnail: '/J7FqPa_서울 밤도깨비 야시장(1).webp',
    images: [
      '/J7FqPa_서울 밤도깨비 야시장(1).webp',
      '/1uA0qa_반포대교(1).webp',
      // 2026-08-22 후속 감사 제거: '/서울/해방촌-남산야경.jpg' 는 좌하단에 "AI로 생성한 콘텐츠"
      // 워터마크가 픽셀로 박힌 AI 생성 이미지다(998x666 로 주변 KTO 원본과 규격도 다름).
      // 실제 투어 정류지·갤러리 사진으로 쓸 수 없다 → 테스트의 AI_GENERATED_PHOTOS 로 잠금.
      '/Type1_명동거리_김형민_C5a39r.webp',
    ],
    tags: ['Popular', 'Night Tour'],
    highlights: [
      { icon: 'Sparkles', text: { ko: '반포 한강과 잠수교 걷기 (1시간 15분, 4~8월 맑은 날에는 노을, 분수는 4~10월만 가동)', en: 'Banpo riverside and a walk on Jamsu Bridge (1 h 15 min; sunset on clear days April–August, the fountain runs April–October only)', ja: '盤浦の漢江と潜水橋の散歩（1時間15分、4〜8月の晴れた日は夕日、噴水は4〜10月のみ）', zh: '盘浦汉江与潜水桥漫步（1小时15分钟，4–8月晴天可看日落，喷泉仅4–10月开放）' } },
      { icon: 'Utensils', text: { ko: '이태원에서 다 같이 한국식 고기구이 저녁 (1시간 20분, 밥값은 각자 냅니다)', en: 'Korean BBQ dinner together in Itaewon (1 h 20 min; you pay for your own food)', ja: '梨泰院でみんなで韓国式焼肉の夕食（1時間20分、食事代は各自）', zh: '在梨泰院一起吃韩式烤肉晚餐（1小时20分钟，餐费自付）' } },
      { icon: 'Mountain', text: { ko: '이태원 언덕 공원에서 보는 N서울타워와 서울 야경 (25분)', en: 'N Seoul Tower and city lights from a hilltop park in Itaewon (25 min)', ja: '梨泰院の丘の公園から見るNソウルタワーとソウルの夜景（25分）', zh: '从梨泰院山坡公园看N首尔塔和首尔夜景（25分钟）' } },
      { icon: 'Shield', text: { ko: '톨비·주차비 전부 포함', en: 'Tolls · Parking — all included', ja: '通行料・駐車場 全込み', zh: '过路费·停车费全含' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 3. 단양 1일 투어
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-danyang',
    slug: 'danyang-day-tour',
    region: 'Danyang',
    title: {
      ko: '단양 자연 투어 (1일)',
      en: 'Danyang Nature Day Tour',
      ja: '丹陽 自然ツアー（1日）',
      zh: '丹阳自然一日游',
    },
    summary: {
      ko: '도담삼봉·만천하스카이워크·고수동굴·단양강 잔도 — 서울 당일치기',
      en: 'Dodamsambong · Mancheonha Skywalk · Gosu Cave · Danyang River Trail — day trip from Seoul',
      ja: '島潭三峯・万川下スカイウォーク・高首洞窟・丹陽江桟道 — ソウルから日帰り',
      zh: '岛潭三峰·万天河天空走廊·高首洞窟·丹阳江栈道 — 首尔当天往返',
    },
    description: {
      ko: '남한강의 절경 속 단양의 대표 명소를 하루에 모두 담습니다. 삼봉이 우뚝 솟은 도담삼봉, 스릴 만점 만천하스카이워크, 신비로운 고수동굴, 남한강을 따라 걷는 단양강 잔도까지. 서울에서 왕복 전용 차량으로 당일 코스.',
      en: "Take in all of Danyang's highlights in one day. The iconic Dodamsambong rock formation, thrilling Mancheonha Skywalk, mystical Gosu Cave, and the scenic Danyang River cliff trail. Round trip from Seoul in a private vehicle.",
      ja: '南漢江の絶景の中、丹陽の代表スポットを1日で巡ります。島潭三峯の雄大な岩山、スリル満点の万天下スカイウォーク、神秘的な高首洞窟、南漢江に沿って歩く丹陽江桟道まで。ソウルから専用車で日帰りコース。',
      zh: '一天游览丹阳所有代表性景点。标志性的岛潭三峰、刺激的万天河天空走廊、神秘的高首洞窟，以及沿南汉江步行的丹阳江栈道。乘坐专属车辆从首尔当天往返。',
    },
    priceFrom: 250,
    currency: 'USD',
    durationDays: 1,
    durationHours: 11,
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg',
    images: [
      '/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg',
      '/Type1_만천하스카이워크_한국관광공사 김지호_dAeuea(1).jpg',
      '/Type1_고수동굴_우창민_OKkx36(1).jpg',
      '/Type1_고수동굴_우창민_bq6ita(1).jpg',
      '/Type1_고수동굴_우창민_fe88vW(1).jpg',
      '/Type1_고수동굴_우창민_VD5JRr(1).jpg',
      '/Type1_단양강 잔도_한국관광공사 김지호_6yEHMa(1).jpg',
    ],
    tags: ['Nature', 'Popular'],
    highlights: [
      { icon: 'Mountain', text: { ko: '도담삼봉 — 단양 8경 1위', en: 'Dodamsambong — Danyang No.1 Scenic Spot', ja: '島潭三峯 — 丹陽八景1位', zh: '岛潭三峰 — 丹阳八景第一' } },
      { icon: 'Wind', text: { ko: '만천하스카이워크 (스릴 보장)', en: 'Mancheonha Skywalk (vertigo guaranteed)', ja: '万天下スカイウォーク（スリル保証）', zh: '万天河天空走廊（刺激保证）' } },
      { icon: 'Layers', text: { ko: '고수동굴 탐험', en: 'Gosu Cave exploration', ja: '高首洞窟探検', zh: '高首洞窟探险' } },
      { icon: 'Shield', text: { ko: '서울↔단양 왕복 · 톨비 포함', en: 'Seoul↔Danyang round trip · Tolls incl.', ja: 'ソウル↔丹陽往復 · 通行料込み', zh: '首尔↔丹阳往返 · 含过路费' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 4. 인천 강화도 투어
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-ganghwa',
    slug: 'incheon-ganghwa-tour',
    region: 'Ganghwa',
    title: {
      ko: '인천·강화도 투어 (1일)',
      en: 'Incheon & Ganghwa Island Tour',
      ja: '仁川・江華島ツアー（1日）',
      zh: '仁川·江华岛一日游',
    },
    summary: {
      ko: '전등사·강화 인삼한정식·광성보·동막해변 — 강화도 역사와 바다를 잇는 당일 코스',
      en: 'Jeondeungsa Temple · Ganghwa ginseng lunch · Gwangseongbo Fortress · Dongmak Beach — a day of history and coast',
      ja: '伝燈寺・江華人参ランチ・広城堡・東幕海辺 — 歴史と海を巡る江華島日帰りコース',
      zh: '传灯寺·江华人参午餐·广城堡·东幕海边 — 串联历史与海岸的江华岛一日路线',
    },
    description: {
      ko: '전등사에서 강화도의 역사를 만나고 강화 인삼한정식으로 점심을 즐긴 뒤, 해안 요새 광성보와 동막해변을 차례로 둘러보는 하루 일정입니다.',
      en: 'Begin with the history of Jeondeungsa Temple, stop for a Ganghwa ginseng lunch, then continue to coastal Gwangseongbo Fortress and Dongmak Beach.',
      ja: '伝燈寺で江華島の歴史に触れ、江華人参ランチを楽しんだ後、海辺の広城堡と東幕海辺を順に巡る1日コースです。',
      zh: '先在传灯寺了解江华岛历史，享用江华人参午餐后，再依次前往海岸要塞广城堡和东幕海边。',
    },
    priceFrom: 220,
    currency: 'USD',
    durationDays: 1,
    durationHours: 9,
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/region-ganghwa.webp',
    images: [
      '/region-ganghwa.webp',
      '/Type1_강화 전등사_천준교_u0LgNA.webp',
      '/Type1_광성보_이범수_2ddhWJ.webp',
      '/Type1_동막해수욕장_한국관광공사 김지호_2DTwNa.webp',
    ],
    tags: ['History', 'Nature'],
    highlights: [
      { icon: 'Church', text: { ko: '전등사 — 한국 최고 사찰 중 하나', en: 'Jeondeungsa — one of Korea\'s oldest temples', ja: '伝灯寺 — 韓国最古の寺院のひとつ', zh: '传灯寺 — 韩国最古老寺院之一' } },
      { icon: 'Landmark', text: { ko: '광성보 해안 요새', en: 'Gwangseongbo coastal fortress', ja: '広城堡の海辺の要塞', zh: '广城堡海岸要塞' } },
      { icon: 'Waves', text: { ko: '동막해변 바다 산책', en: 'Dongmak Beach coastal walk', ja: '東幕海辺の海沿い散策', zh: '东幕海边海岸漫步' } },
      { icon: 'Shield', text: { ko: '서울↔강화도 왕복 · 톨비 포함', en: 'Seoul↔Ganghwa round trip · Tolls incl.', ja: 'ソウル↔江華島往復 · 通行料込み', zh: '首尔↔江华岛往返 · 含过路费' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 5. DMZ 파주 투어
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-dmz',
    slug: 'dmz-paju-tour',
    region: 'DMZ',
    title: {
      ko: 'DMZ 파주 투어 (1일)',
      en: 'DMZ & Paju Day Tour',
      ja: 'DMZ・坡州 ツアー（1日）',
      zh: 'DMZ非军事区·坡州一日游',
    },
    summary: {
      ko: '임진각·제3땅굴·도라산 전망대·도라산역·통일촌 — 파주 DMZ 역사 현장',
      en: 'Imjingak · 3rd Tunnel · Dorasan Observatory · Dorasan Station · Unification Village — Paju DMZ history',
      ja: '臨津閣・第3トンネル・都羅山展望台・都羅山駅・統一村 — 坡州DMZの歴史を巡るコース',
      zh: '临津阁·第三隧道·都罗山观景台·都罗山站·统一村 — 坡州DMZ历史路线',
    },
    description: {
      ko: '임진각 평화공원에서 출발해 제3땅굴과 도라산 전망대, 도라산역을 둘러보고 통일촌에서 점심을 갖는 파주 DMZ 하루 일정입니다.',
      en: 'Start at Imjingak Peace Park, then visit the 3rd Tunnel, Dorasan Observatory and Dorasan Station before lunch in Unification Village.',
      ja: '臨津閣平和公園から出発し、第3トンネル、都羅山展望台、都羅山駅を巡った後、統一村で昼食をとる坡州DMZの1日コースです。',
      zh: '从临津阁和平公园出发，依次参观第三隧道、都罗山观景台和都罗山站，最后在统一村享用午餐。',
    },
    priceFrom: 230,
    currency: 'USD',
    durationDays: 1,
    durationHours: 9,
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/파주_dmz/파주 (6).jpg',
    images: [
      '/파주_dmz/파주 (6).jpg',
      '/파주_dmz/파주 (3).jpg',
      '/파주_dmz/파주 (4).jpg',
      '/파주_dmz/파주 (5).jpg',
      '/파주_dmz/파주 (7).jpg',
      '/Type1_도라전망대_이지윤_8F3ptR.webp',
      '/Type1_도라산역_한국관광공사 이범수_bWJbia.webp',
      '/Type1_통일촌농산물직판장_한국관광공사 김지호_h23SUa.webp',
    ],
    tags: ['History', 'Popular', 'AI-Curated'],
    highlights: [
      // 손님이 못 들어가는 날을 예약 전에 알린다. 글과 달력이 같은 표를 본다(api/_shared/closed-days.js).
      { icon: 'CalendarX', text: closedDayNote('charter_dmz') as I18nString },
      { icon: 'Flag', text: { ko: '임진각 평화공원', en: 'Imjingak Peace Park', ja: '臨津閣平和公園', zh: '临津阁和平公园' } },
      { icon: 'ArrowDown', text: { ko: '제3땅굴 내부 투어', en: '3rd Infiltration Tunnel interior tour', ja: '第3トンネル内部ツアー', zh: '第三地道内部参观' } },
      { icon: 'Train', text: { ko: '도라산 전망대·도라산역', en: 'Dorasan Observatory & Station', ja: '都羅山展望台・都羅山駅', zh: '都罗山观景台·都罗山站' } },
      { icon: 'Shield', text: { ko: '서울↔파주 왕복 · 톨비 포함', en: 'Seoul↔Paju round trip · Tolls incl.', ja: 'ソウル↔坡州往復 · 通行料込み', zh: '首尔↔坡州往返 · 含过路费' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 6. 남이섬 · 춘천 투어
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-nami-chuncheon',
    slug: 'nami-island-chuncheon',
    region: 'Chuncheon',
    title: {
      ko: '남이섬·춘천 투어 (1일)',
      en: 'Nami Island & Chuncheon Tour',
      ja: 'ナミ島・春川 ツアー（1日）',
      zh: '南怡岛·春川一日游',
    },
    summary: {
      ko: '드라마 촬영지 남이섬·쁘띠프랑스·춘천 닭갈비 — 드라마 팬 필수 코스',
      en: 'Drama-famous Nami Island · Petite France · Chuncheon Dakgalbi — K-drama bucket list',
      ja: 'ドラマ聖地ナミ島・プチフランス・春川タッカルビ — K-ドラマファン必訪',
      zh: '韩剧圣地南怡岛·小法兰西·春川辣炒鸡 — 韩剧迷必去打卡',
    },
    description: {
      ko: '겨울연가로 유명해진 낭만의 남이섬과 닭갈비·막국수로 유명한 춘천을 함께 즐기는 코스. 배편으로 남이섬에 입도해 메타세쿼이아 길을 산책하고, 쁘띠프랑스에서 드라마 촬영지를 둘러본 뒤 정통 춘천 닭갈비로 마무리.',
      en: "Combine the romance of Nami Island — made famous by the K-drama Winter Sonata — with Chuncheon's iconic Dakgalbi (spicy chicken). Ferry to Nami, walk the metasequoia-lined paths, stroll through Petite France, then finish with authentic Chuncheon Dakgalbi.",
      ja: '冬のソナタで有名になったロマンチックなナミ島と、タッカルビ・マッコクスで有名な春川を合わせて楽しむコース。船でナミ島に渡りメタセコイア並木を散歩、プチフランスでドラマのロケ地を巡り、本場の春川タッカルビでしめくくり。',
      zh: '将因韩剧《冬季恋歌》而闻名的浪漫南怡岛与以辣炒鸡出名的春川完美结合。乘船登上南怡岛，漫步水杉小路，再逛小法兰西的韩剧取景地，最后品尝正宗春川辣炒鸡。',
    },
    priceFrom: 220,
    currency: 'USD',
    durationDays: 1,
    durationHours: 10,
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_남이섬_라이브스튜디오 김학리_nAXeHa(2).jpg',
    images: [
      '/Type1_남이섬_라이브스튜디오 김학리_nAXeHa(2).jpg',
      '/Type1_남이섬_한국관광공사 김지호_AAzG2v.webp',
      '/Type1_쁘띠프랑스_김봉완_loCGef.webp',
      '/Type1_닭갈비_스튜디오 4cats_1kgkR7.webp',
    ],
    tags: ['Popular', 'AI-Curated'],
    highlights: [
      { icon: 'Boat', text: { ko: '남이섬 배편 포함 입도', en: 'Nami Island ferry tickets included', ja: 'ナミ島フェリー乗船券込み', zh: '含南怡岛渡轮票' } },
      { icon: 'Trees', text: { ko: '메타세쿼이아 길 산책', en: 'Metasequoia-lined path walk', ja: 'メタセコイア並木の散歩', zh: '水杉小路漫步' } },
      { icon: 'Utensils', text: { ko: '춘천 정통 닭갈비 맛집 (선택)', en: 'Authentic Chuncheon Dakgalbi (optional)', ja: '本場春川タッカルビ（任意）', zh: '正宗春川辣炒鸡（可选）' } },
      { icon: 'Shield', text: { ko: '서울↔춘천 왕복 · 톨비 포함', en: 'Seoul↔Chuncheon round trip · Tolls incl.', ja: 'ソウル↔春川往復 · 通行料込み', zh: '首尔↔春川往返 · 含过路费' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 7. 경주 1일 투어
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-gyeongju',
    slug: 'gyeongju-day-tour',
    region: 'Gyeongju',
    title: {
      ko: '경주 역사 투어 (1일)',
      en: 'Gyeongju History Day Tour',
      ja: '慶州 歴史ツアー（1日）',
      zh: '庆州历史一日游',
    },
    summary: {
      ko: '불국사·석굴암·경주 한정식·대릉원·동궁과 월지 — 신라 역사 당일 코스',
      en: 'Bulguksa · Seokguram · Gyeongju Hanjeongsik lunch · Daereungwon · Donggung Palace & Wolji Pond — a day of Silla history',
      ja: '仏国寺・石窟庵・慶州韓定食・大陵苑・東宮と月池 — 新羅の歴史を巡る1日コース',
      zh: '佛国寺·石窟庵·庆州韩定食·大陵苑·东宫与月池 — 新罗历史一日路线',
    },
    description: {
      ko: '불국사와 석굴암에서 신라 불교 유산을 살펴보고 경주 한정식으로 점심을 즐긴 뒤, 대릉원·천마총과 동궁과 월지를 차례로 방문합니다.',
      en: 'Explore Silla Buddhist heritage at Bulguksa and Seokguram, stop for Gyeongju Hanjeongsik, then visit Daereungwon and Cheonmachong followed by Donggung Palace and Wolji Pond.',
      ja: '仏国寺と石窟庵で新羅の仏教遺産に触れ、慶州韓定食の昼食後、大陵苑・天馬塚と東宮と月池を順に訪れます。',
      zh: '在佛国寺和石窟庵了解新罗佛教遗产，享用庆州韩定食午餐后，再依次参观大陵苑·天马冢和东宫与月池。',
    },
    priceFrom: 260,
    currency: 'USD',
    durationDays: 1,
    durationHours: 11,
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_불국사_두드림_z0WAPa.jpg',
    images: [
      '/Type1_불국사_두드림_z0WAPa.jpg',
      '/Type1_첨성대_한국관광공사 김지호_r4H57a.jpg',
      '/Type1_대릉원(천마총)_한국관광공사, 엠엠피 김진규_651iea(1).jpg',
      '/Type1_황리단길_한국관광공사 김지호_p6JHdG.jpg',
      '/Type1_첨성대_한국관광공사 이범수_jHzDia.jpg',
      '/Type1_과거와 현재의 공존_표길영_spB4IZ(1).jpg',
      '/Type1_대릉원의 가을_이명진_NoD0fa(1).jpg',
    ],
    tags: ['History', 'Popular'],
    highlights: [
      { icon: 'Church', text: { ko: '불국사·석굴암 — 유네스코 세계유산', en: 'Bulguksa & Seokguram — UNESCO World Heritage', ja: '仏国寺・石窟庵 — ユネスコ世界遺産', zh: '佛国寺·石窟庵 — 联合国教科文组织世界遗产' } },
      { icon: 'Landmark', text: { ko: '대릉원·천마총', en: 'Daereungwon & Cheonmachong', ja: '大陵苑・天馬塚', zh: '大陵苑·天马冢' } },
      { icon: 'Star', text: { ko: '동궁과 월지', en: 'Donggung Palace & Wolji Pond', ja: '東宮と月池', zh: '东宫与月池' } },
      { icon: 'Shield', text: { ko: '서울↔경주 왕복 · 톨비 포함', en: 'Seoul↔Gyeongju round trip · Tolls incl.', ja: 'ソウル↔慶州往復 · 通行料込み', zh: '首尔↔庆州往返 · 含过路费' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 8. 부산 1일 투어 (당일)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-busan-day',
    slug: 'busan-day-tour',
    region: 'Busan',
    title: {
      ko: '부산 시티투어 (1일)',
      en: 'Busan City Day Tour',
      ja: '釜山 シティツアー（1日）',
      zh: '釜山城市一日游',
    },
    summary: {
      ko: '감천문화마을·자갈치시장·용두산공원·광안리·해운대 — 부산 하이라이트',
      en: 'Gamcheon · Jagalchi Market · Yongdusan Park · Gwangalli · Haeundae — Busan highlights',
      ja: '甘川文化村・チャガルチ市場・龍頭山公園・広安里・海雲台 — 釜山ハイライト',
      zh: '甘川文化村·札嘎其市场·龙头山公园·广安里·海云台 — 釜山精华',
    },
    description: {
      ko: '감천문화마을을 시작으로 자갈치시장에서 점심을 즐기고 용두산공원·부산타워를 둘러본 뒤, 광안리와 해운대 해변으로 이어지는 부산 하루 일정입니다.',
      en: 'Start at Gamcheon Culture Village, have lunch at Jagalchi Market, continue to Yongdusan Park and Busan Tower, then finish with Gwangalli and Haeundae beaches.',
      ja: '甘川文化村から始まり、チャガルチ市場で昼食を楽しみ、龍頭山公園・釜山タワーを巡った後、広安里と海雲台のビーチへ向かう1日コースです。',
      zh: '从甘川文化村出发，在札嘎其市场享用午餐，参观龙头山公园·釜山塔后，再前往广安里和海云台海滩。',
    },
    priceFrom: 327, // from spec.daily_tour_prices.busan-day.priceUSD — SSOT 일치 (B9-38: $415→$327, ₩572K→₩450K 시장 평균)
    currency: 'USD',
    durationDays: 1,
    durationHours: 10, // spec.daily_tour_prices.busan-day.hours 일치 (B9-38: 12→10, 시장 평균 KKday/Klook/KoreaTravelEasy 9-10h)
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_광안대교, 도시를 품다_최영근_XA2xTa(1).jpg',
    images: [
      '/Type1_광안대교, 도시를 품다_최영근_XA2xTa(1).jpg',
      '/Type1_부산 감천문화마을_신민정_4nYtmh.webp',
      '/Type1_자갈치시장_IR 스튜디오_LNrJOa.jpg',
      // 2026-08-21 사진 전수 감사 제거 2건:
      //  - '/부산/부산 (1).jpg' = 서울 광장시장 사진(도시 불일치)
      //  - '/부산/부산 (7).jpg' = 위 Type1_자갈치시장 과 md5 동일한 복제본(갤러리에 같은 사진 2번)
      // 2026-08-22 후속 감사: '/부산/부산 (5).jpg' 는 아래 광안리 stop 사진과 md5 동일
      // (5D1CB386C0858A694080BBBFF8B789ED). 경로만 달라 브라우저가 같은 850KB 를 두 번 받았다
      // → 같은 파일의 내용 있는 이름으로 통일해 URL 1개로.
      '/Type1_부산 광안대교_한국관광공사 이범수_BTr8Za(1).jpg',
      '/Type1_해운대해수욕장_송현우_HVJ220.webp',
    ],
    tags: ['Popular', 'Best Value'],
    highlights: [
      { icon: 'Camera', text: { ko: '감천문화마을 포토스팟', en: 'Gamcheon Culture Village photo spots', ja: '甘川文化村フォトスポット', zh: '甘川文化村拍照打卡' } },
      { icon: 'Fish', text: { ko: '자갈치시장 해산물 (선택)', en: 'Jagalchi Market fresh seafood (optional)', ja: 'チャガルチ市場の鮮魚（任意）', zh: '札嘎其市场新鲜海鲜（可选）' } },
      { icon: 'Waves', text: { ko: '광안리·해운대 해변', en: 'Gwangalli & Haeundae beaches', ja: '広安里・海雲台ビーチ', zh: '广安里·海云台海滩' } },
      // 출발지 명확화 — 사용자 가격 의문 해소 (서울↔부산 왕복 라벨이 부정확했음)
      { icon: 'Shield', text: { ko: '부산 권역 1일 · 출발지 협의 · 톨비 포함', en: 'Busan region 1-day · Pickup location TBA · Tolls incl.', ja: '釜山エリア1日 · 出発地別途相談 · 通行料込み', zh: '釜山地区一日 · 出发地另议 · 含过路费' } },
    ],
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 9. 서울·경주·부산 멀티시티 3일 2박
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-multicity-3d',
    slug: 'korea-multicity-3d2n',
    region: 'Multi-City',
    title: {
      ko: '한국 멀티시티 3일 2박 (서울·경주·부산)',
      en: 'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)',
      ja: '韓国マルチシティ 3日2泊（ソウル・慶州・釜山）',
      zh: '韩国多城市三天两夜（首尔·庆州·釜山）',
    },
    summary: {
      ko: '서울 명소 → 경주 천년고도 → 부산 해변 — 한국 핵심 3도시 완전정복',
      en: 'Seoul highlights → Gyeongju ancient capital → Busan beaches — Korea\'s 3 must-see cities',
      ja: 'ソウル名所 → 慶州千年古都 → 釜山ビーチ — 韓国3大都市完全制覇',
      zh: '首尔名胜→庆州千年古都→釜山海滩 — 韩国三大必游城市完全攻略',
    },
    description: {
      ko: '한국 여행의 정수를 3일에 담은 최고 인기 코스. 1일차 서울 경복궁·북촌, 2일차 안동 하회마을과 경주 불국사·석굴암, 3일차 부산 해운대·감천문화마을·자갈치시장까지. 스프린터 전용 차량으로 이동하며 호텔 2박 포함.',
      en: "Korea's ultimate 3-day itinerary. Day 1: Seoul's Gyeongbokgung & Bukchon. Day 2: Andong Hahoe Village, then Gyeongju's Bulguksa and Seokguram. Day 3: Busan's Haeundae, Gamcheon, and Jagalchi. Private Sprinter van throughout, 2 nights hotel included.",
      ja: '韓国旅行の精髄を3日に詰め込んだ最人気コース。1日目ソウル景福宮・北村、2日目安東河回村と慶州仏国寺・石窟庵、3日目釜山海雲台・甘川文化村・チャガルチ市場まで。スプリンター専用車両で移動、ホテル2泊込み。',
      zh: '韩国旅游精华三日行程。第1天：首尔景福宫·北村。第2天：安东河回村、庆州佛国寺·石窟庵。第3天：釜山海云台·甘川文化村·札嘎其市场。全程专属Sprinter面包车，含2晚酒店。',
    },
    priceFrom: 580,
    currency: 'USD',
    durationDays: 3,
    vehicleType: 'Sprinter',
    maxPax: 10,
    thumbnail: '/hero-gyeongju.webp',
    images: [
      '/hero-gyeongju.webp',
      '/JnR5Ie_경복궁(1).webp',
      '/Type1_불국사_두드림_z0WAPa.jpg',
      '/Type1_광안대교, 도시를 품다_최영근_XA2xTa(1).jpg',
      '/Type1_황리단길_한국관광공사 김지호_p6JHdG.jpg',
    ],
    tags: ['Popular', 'Multi-City', 'AI-Curated'],
    highlights: [
      { icon: 'MapPin', text: { ko: '서울·경주·부산 3도시', en: 'Seoul · Gyeongju · Busan — 3 cities', ja: 'ソウル・慶州・釜山 3都市', zh: '首尔·庆州·釜山三城市' } },
      { icon: 'Hotel', text: { ko: '호텔 2박 포함', en: '2 nights hotel included', ja: 'ホテル2泊込み', zh: '含2晚酒店' } },
      { icon: 'Car', text: { ko: '스프린터 전용 차량 (10인 이하)', en: 'Private Sprinter van (up to 10 pax)', ja: 'スプリンター専用車両（10名以下）', zh: '专属Sprinter面包车（最多10人）' } },
      { icon: 'Shield', text: { ko: '톨비·주차비 전부 포함', en: 'Tolls · Parking — all included', ja: '通行料・駐車場 全込み', zh: '过路费·停车费全含' } },
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// 투어별 메타 오버라이드 (추가 driverLanguages)
// 본문 객체에 일일이 박지 않고 한 곳에서 관리. v2 amendment 2026-04-25.
//
// ⚠️ 평점(rating/reviewCount/reviewSource)은 의도적으로 제거됨 (#898 후속, 법적 위험).
// 이전 값(4.7~4.9 + 후기 수)은 실제 집계 근거 없는 허구 수치였음 → 소비자 보호/허위광고 리스크.
// 검증 가능한 실제 평점은 useTourRating의 internal 집계만 사용한다. 외부 Places runtime 호출 금지.
// 또는 ReviewList(Firestore 실후기)로만 노출. 가짜 집계 숫자 재유입 금지.
// (회귀 방지: tests/unit/no-fake-tour-ratings.test.ts)
// ─────────────────────────────────────────────────────────────────────────────
const TOUR_META: Record<string, Partial<Tour>> = {
  'tour-seoul-night':    { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-danyang':        { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-ganghwa':        { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-dmz':            { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-nami-chuncheon': { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-gyeongju':       { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-busan-day':      { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-multicity-3d':   { driverLanguages: ['en', 'ja', 'zh'] },
};

// ─────────────────────────────────────────────────────────────────────────────
// 투어별 stops 데이터 — 본문에 박지 않고 ID로 매핑 (서울 시티는 본문 우선).
// 영업가이드 + Korea Tourism Org 자료 기반 초안. 사용자 검수 후 운영 정책에 맞춰 갱신.
// ─────────────────────────────────────────────────────────────────────────────
const TOUR_STOPS_BY_ID: Record<string, TourStop[]> = {
  'tour-seoul-night': [
    {
      time: '18:00',
      name: { ko: '명동역 3번출구 작은 공원 (집합)', en: 'Myeongdong Station Exit 3 Small Park (Meeting Point)', ja: '明洞駅3番出口の小さな公園（集合）', zh: '明洞站3号出口的小公园（集合）' },
      lat: 37.5608, lng: 126.9867,
      stay_min: 10,
      description: {
        ko: '저녁 6시 정각 명동역 3번 출구 옆 작은 공원에서 기사와 만나 스타리아로 출발합니다.',
        en: 'Meet your driver at 6 PM sharp at the small park beside Myeongdong Station Exit 3, then set off in a Staria van.',
        ja: '18時ちょうどに明洞駅3番出口横の小さな公園でドライバーと合流し、スタリアで出発します。',
        zh: '18:00在明洞站3号出口旁的小公园与司机会合，乘坐Staria出发。',
      },
      entry_fee_krw: 0,
      tip: { ko: '시간 엄수 — 차량 정차 가능 시간 짧음. 명동성당 쪽(5·8번 출구)이 아니라 3번 출구입니다.', en: 'Be on time — limited vehicle wait window. Use Exit 3, not Exits 5 or 8 on the Myeongdong Cathedral side.', ja: '車の停車時間が短いため時間厳守。明洞聖堂側の5・8番出口ではなく3番出口です。', zh: '请准时—车辆停靠时间有限。请走3号出口，不是明洞圣堂一侧的5、8号出口。' },
    },
    {
      time: '18:40', name: { ko: '반포한강공원과 잠수교', en: 'Banpo Hangang Park & Jamsu Bridge', ja: '盤浦漢江公園と潜水橋', zh: '盘浦汉江公园与潜水桥' },
      lat: 37.51554, lng: 126.99594,
      stay_min: 75, photo: '/1uA0qa_반포대교(1).webp',
      description: { ko: '차가 다니지 않는 잠수교를 걸으며 한강을 봅니다. 4~8월 맑은 날에는 강 너머로 해가 지고, 4~10월에는 저녁 7시 30분 반포대교 달빛무지개분수를 봅니다. 분수가 쉬는 11~3월에는 세빛섬 카페에서 몸을 녹입니다.', en: 'Walk on car-free Jamsu Bridge along the Han River. On clear days from April to August the sun sets over the water, and from April to October you can see the 7:30 PM Banpo Bridge Rainbow Fountain show. From November to March, when the fountain is off, we warm up at a café on Some Sevit.', ja: '車が通らない潜水橋を歩きながら漢江を眺めます。4〜8月の晴れた日は川の向こうに夕日が沈み、4〜10月は19時30分の盤浦大橋の月光虹噴水を楽しめます。噴水が休みの11〜3月はセビッソムのカフェで温まります。', zh: '在不通车的潜水桥上漫步，欣赏汉江。4–8月晴天可看江上日落，4–10月可看19:30的盘浦大桥月光彩虹喷泉。11–3月喷泉停运，改在汉江上的Some Sevit咖啡馆取暖。' },
      entry_fee_krw: 0,
      tip: { ko: '분수는 비나 센 바람에 쉽니다. 저녁은 8시 10분쯤이라 카페에서 간단히 드셔도 좋습니다. 카페 음료는 각자 내고, 카페가 쉬는 날은 강변을 짧게 걷고 저녁을 조금 일찍 먹습니다. 2027년 5~8월 중 포장공사로 다리를 못 걷는 동안에는 강변을 걷습니다.', en: 'The fountain stops in rain or strong wind. Dinner is around 8:10 PM, so a snack at the café is a good idea. Café orders are not included; on days the café is closed, we keep the walk short and have dinner a little earlier. While the bridge is closed for paving during May–August 2027, we walk along the riverside.', ja: '噴水は雨や強風で休みます。夕食は20時10分ごろなので、カフェで軽く召し上がるのもおすすめです。カフェの代金は各自。カフェが休みの日は散歩を短めにして、夕食を少し早めます。2027年5〜8月の舗装工事で橋を歩けない間は、川沿いを歩きます。', zh: '喷泉遇雨或大风停演。晚餐约在20:10，可先在咖啡馆吃点东西。咖啡馆消费自付；咖啡馆休息时，缩短散步，晚餐稍微提前。2027年5–8月铺路施工、桥面封闭期间，改为沿江漫步。' },
      transit_from_prev: { method: 'car', minutes: 30, distance_km: 8.0 },
    },
    {
      time: '20:10', name: { ko: '이태원에서 한국식 고기구이 저녁', en: 'Korean BBQ Dinner in Itaewon', ja: '梨泰院で韓国式焼肉の夕食', zh: '梨泰院韩式烤肉晚餐' },
      lat: 37.5351, lng: 126.9941,
      // public/ 에 이태원 식당 사진이 없어 사진 없이 렌더.
      stay_min: 80,
      description: { ko: '한 상에 둘러앉아 삼겹살 같은 고기를 구워 먹습니다. 이태원역 주변이라 다른 음식을 고르기도 쉽습니다.', en: 'We sit down together and grill pork belly and other cuts at the table. It is right by Itaewon Station, so it is easy to choose something else if you prefer.', ja: 'みんなで席を囲み、サムギョプサルなどを焼いて食べます。梨泰院駅の近くなので、ほかの料理を選ぶこともできます。', zh: '大家围坐一桌，烤五花肉等肉类。就在梨泰院站附近，也可以选择其他餐食。' },
      entry_fee_krw: 0,
      tip: { ko: '밥값은 투어 값에 들어 있지 않고 각자 냅니다. 고기구이는 보통 1인 3만~4만 5천 원입니다. 돼지고기를 안 드시면 소고기를 고르거나, 걸어갈 거리에 있는 할랄·채식 식당에서 드신 뒤 다시 만납니다. 설날과 추석에는 저녁 장소가 바뀔 수 있습니다.', en: 'Food is not included; you pay for what you order. Korean BBQ usually costs about ₩30,000–45,000 per person. If you do not eat pork, choose beef, or eat at a halal or vegetarian restaurant within walking distance and meet us again afterwards. On Seollal and Chuseok, dinner may move elsewhere.', ja: '食事代はツアー料金に含まれず、各自のお支払いです。焼肉は通常1名様3万〜4万5千ウォンほど。豚肉を召し上がらない方は牛肉を選ぶか、歩いて行けるハラールやベジタリアンのお店で食事のあと合流できます。ソルラルと秋夕は夕食の場所が変わることがあります。', zh: '餐费不含在团费内，请自行支付。烤肉通常每人约3万–4.5万韩元。不吃猪肉的客人可选牛肉，或到步行可达的清真、素食餐厅用餐后再会合。春节和中秋晚餐地点可能更换。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 5.3 },
    },
    {
      time: '21:40', name: { ko: '이태원부군당역사공원 야경', en: 'City Lights from Itaewon Bugundang History Park', ja: '梨泰院府君堂歴史公園の夜景', zh: '梨泰院府君堂历史公园夜景' },
      lat: 37.5358, lng: 126.9898,
      // public/ 에 이 공원 사진이 없어 사진 없이 렌더.
      stay_min: 25,
      description: { ko: '이태원 언덕 위 작은 공원에서 N서울타워와 용산 일대의 불빛을 봅니다. 남산보다 한적한 야경 자리이고, 이 시각에는 어느 계절에나 해가 진 뒤입니다.', en: 'From a small park on the Itaewon hillside you look out at N Seoul Tower and the lights of Yongsan. It is a quieter night-view spot than Namsan, and at this hour it is after dark in every season.', ja: '梨泰院の丘の上の小さな公園から、Nソウルタワーと龍山一帯の灯りを眺めます。南山より静かな夜景スポットで、この時間はどの季節も日没後です。', zh: '在梨泰院山坡上的小公园，眺望N首尔塔和龙山一带的灯火。这里比南山安静，此时无论哪个季节天都已黑。' },
      entry_fee_krw: 0,
      tip: { ko: '입장료는 없습니다. 골목길을 10분쯤 걸어 올라가니 편한 신발을 신어 주세요. 주택가라 조용히 해 주시고, 화장실은 저녁 식당에서 미리 다녀오세요. 걷기 어려우시면 미리 알려 주세요.', en: 'Free entry. It is about a 10-minute walk uphill through side streets, so wear comfortable shoes. Homes are close by, so please keep your voice down, and use the restroom at dinner first. Tell us in advance if walking is difficult for you.', ja: '入場無料。路地を10分ほど歩いて上るので、歩きやすい靴でお越しください。住宅街のためお静かに願います。お手洗いは夕食のお店で先にお済ませください。歩くのが難しい方は事前にお知らせください。', zh: '免费入场。需沿小巷上坡步行约10分钟，请穿舒适的鞋。周围是住宅区，请保持安静，并先在餐厅使用洗手间。如行走不便，请提前告诉我们。' },
      transit_from_prev: { method: 'walk', minutes: 10 },
    },
    {
      time: '22:30', name: { ko: '명동 드랍오프', en: 'Drop-off at Myeongdong', ja: '明洞ドロップオフ', zh: '明洞下车' },
      lat: 37.5636, lng: 126.9827,
      stay_min: 0,
      description: { ko: '명동역 3번 출구 인근 안전 지점에 도착 후 투어 종료. 호텔이 명동권이면 호텔 앞 추가 드랍 가능 (사전 협의).', en: 'Tour ends near Myeongdong Station Exit 3. Hotel drop-off available within Myeongdong area (request in advance).', ja: '明洞駅3番出口付近で解散。明洞圏のホテルは事前依頼で前まで送迎可。', zh: '在明洞站3号出口附近结束行程。明洞区酒店可提前申请送至门口。' },
      entry_fee_krw: 0,
      tip: { ko: '교통 상황에 따라 도착이 조금 늦어질 수 있습니다.', en: 'Arrival can be a little later depending on traffic.', ja: '交通状況により到着が少し遅れることがあります。', zh: '视交通情况，到达时间可能稍晚。' },
      transit_from_prev: { method: 'car', minutes: 20, distance_km: 3.7, note: { ko: '차까지 걸어 내려가는 10분 포함', en: 'including the 10-minute walk down to the van', ja: '車まで歩いて下りる10分を含む', zh: '含步行下坡到车辆的10分钟' } },
    },
  ],

  'tour-danyang': [
    { time: '09:30', name: { ko: '도담삼봉', en: 'Dodamsambong', ja: '島潭三峯', zh: '岛潭三峰' }, stay_min: 60, photo: '/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg',
    lat: 37.00028, lng: 128.34389,
      description: { ko: '남한강 위 세 봉우리. 단양의 상징적 풍경, 정도전 일화 유명.', en: 'Three rocky peaks rising from Namhangang River, the icon of Danyang.', ja: '南漢江に三つの岩峰がそびえる丹陽の象徴。', zh: '南汉江上三座岩峰，丹阳的标志景观。' },
      entry_fee_krw: 0, tip: { ko: '유람선 ₩13,000으로 가까이 감상 가능.', en: 'Sightseeing boat ₩13,000 for closer view.', ja: '遊覧船₩13,000で近くから観賞可能。', zh: '可乘游船₩13,000近距离观赏。' } },
    { time: '10:45', name: { ko: '단양강 잔도', en: 'Danyanggang Cliff Trail', ja: '丹陽江桟道', zh: '丹阳江栈道' }, stay_min: 90, photo: '/Type1_단양강 잔도_한국관광공사 김지호_6yEHMa(1).jpg',
    lat: 36.9781, lng: 128.33955,
      description: { ko: '절벽 위 1.2km 데크길. 남한강 절경을 따라 걸으며 사진 명소.', en: '1.2km cliff-side deck along the Namhangang River — a scenic photo trail.', ja: '崖沿いに1.2kmのデッキ歩道。南漢江の絶景。', zh: '崖边1.2km栈道，沿南汉江绝景拍照。' },
      entry_fee_krw: 0, transit_from_prev: { method: 'car', minutes: 10, distance_km: 7 } },
    { time: '12:30', name: { ko: '점심 — 마늘정식', en: 'Garlic-Set Lunch', ja: 'ニンニク定食ランチ', zh: '大蒜套餐午餐' }, stay_min: 60,
    lat: 36.9808, lng: 128.3509,
      description: { ko: '단양 명물 마늘 요리 한정식 (성원마늘약선요리, 장다리식당 등).', en: 'Danyang specialty garlic-themed Korean set menu.', ja: '丹陽名物のニンニク韓定食。', zh: '丹阳特色大蒜韩定食。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩20,000~30,000. 마늘닭, 마늘갈비 추천.', en: '₩20-30k per person. Try garlic chicken or garlic ribs.', ja: '1人₩20,000~30,000。ニンニクチキン·カルビ推奨。', zh: '人均₩20-30k。推荐蒜鸡、蒜排。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 5 } },
    { time: '14:00', name: { ko: '만천하스카이워크', en: 'Mancheonha Skywalk', ja: '万天下スカイウォーク', zh: '万天河天空走廊' }, stay_min: 75, photo: '/Type1_만천하스카이워크_한국관광공사 김지호_dAeuea(1).jpg',
    lat: 36.9776, lng: 128.3372,
      description: { ko: '지상 80m 강화유리 전망대. 단양강 360° 풍경, 짚라인 옵션.', en: '80m-high glass-floor observatory with 360° view; zipline optional.', ja: '地上80mのガラス展望台。360°ビュー、ジップラインも。', zh: '80米高玻璃观景台，360°景观，可选高空滑索。' },
      entry_fee_krw: 4000, tip: { ko: '짚라인 ₩42,000 별도. 고소공포증 주의.', en: 'Zipline ₩42,000 extra. Not for fear of heights.', ja: 'ジップライン₩42,000別途。高所恐怖症は注意。', zh: '高空滑索₩42,000另付。恐高慎入。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 9 } },
    { time: '15:45', name: { ko: '고수동굴', en: 'Gosu Cave', ja: '高首洞窟', zh: '高首洞窟' }, stay_min: 75, photo: '/Type1_고수동굴_우창민_OKkx36(1).jpg',
    lat: 36.98833, lng: 128.38139,
      description: { ko: '천연기념물 석회동굴. 1.7km 코스, 종유석·석순 장관.', en: 'Natural monument limestone cave. 1.7km course of stalactites/stalagmites.', ja: '天然記念物の石灰洞窟。1.7kmコース、鍾乳石が見事。', zh: '国家级石灰岩洞窟，1.7km路线，钟乳石壮观。' },
      entry_fee_krw: 11000, tip: { ko: '동굴 내 일정 온도 15°C. 미끄러우니 운동화.', en: 'Cave is 15°C year-round; wear sneakers (slippery).', ja: '洞内15°C一定。滑るのでスニーカー必須。', zh: '洞内常年15°C，路面湿滑请穿运动鞋。' },
      transit_from_prev: { method: 'car', minutes: 18, distance_km: 11 } },
  ],

  'tour-ganghwa': [
    { time: '10:30', name: { ko: '전등사', en: 'Jeondeungsa Temple', ja: '伝燈寺', zh: '传灯寺' }, stay_min: 75,
    lat: 37.63194, lng: 126.48444,
      description: { ko: '천년 고찰. 산성 안의 사찰로 단군 유적과 이어진다.', en: 'Millennium-old temple within Samrangseong Fortress, tied to Dangun lore.', ja: '1000年の古刹。三郎城内、檀君伝説と関連。', zh: '千年古刹，位于三郎城内，与檀君传说相连。' },
      entry_fee_krw: 4000, tip: { ko: '사찰 입장 시 모자 벗기. 사진 촬영 일부 제한.', en: 'Remove hats inside; photography limited in some halls.', ja: '入場時帽子を脱ぐ。一部撮影制限。', zh: '入殿请脱帽，部分殿堂禁拍照。' } },
    { time: '12:15', name: { ko: '점심 — 강화 인삼한정식', en: 'Lunch — Ganghwa Ginseng Set', ja: 'ランチ — 江華人参定食', zh: '午餐 — 江华人参定食' }, stay_min: 75,
    lat: 37.6483, lng: 126.5075,
      description: { ko: '강화 인삼 명물. 인삼 닭백숙·전·튀김 코스.', en: "Ganghwa's signature ginseng course — chicken stew, pancake, fried set.", ja: '江華人参の定食。鶏湯、チヂミ、揚物コース。', zh: '江华人参定食。人参鸡汤、煎饼、炸物。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩25,000~35,000. 동원아트홀 인근 권장.', en: '₩25-35k pp. Restaurants near Dongwon Art Hall recommended.', ja: '1人₩25,000~35,000。Dongwon Art Hall周辺推奨。', zh: '人均₩25-35k。推荐Dongwon艺术厅附近。' },
      transit_from_prev: { method: 'car', minutes: 12, distance_km: 8 } },
    { time: '14:00', name: { ko: '광성보', en: 'Gwangseongbo Fortress', ja: '広城堡', zh: '广城堡' }, stay_min: 60,
    lat: 37.66393, lng: 126.52784,
      description: { ko: '신미양요 격전지 해안 요새. 바다와 어우러진 사적지.', en: 'Coastal fortress of the 1871 US-Korea Battle. Sea-side historic site.', ja: '辛未洋擾の戦跡。海辺の史跡。', zh: '辛未洋扰激战地，海边古迹。' },
      entry_fee_krw: 1100, tip: { ko: '느린 산책 코스. 운동화 권장.', en: 'Easy walking course; sneakers recommended.', ja: 'ゆっくり散策コース。運動靴推奨。', zh: '慢步路线，建议运动鞋。' },
      transit_from_prev: { method: 'car', minutes: 18, distance_km: 12 } },
    { time: '15:30', name: { ko: '동막해변', en: 'Dongmak Beach', ja: '東幕海辺', zh: '东幕海边' }, stay_min: 60,
    lat: 37.59213, lng: 126.459,
      description: { ko: '서해 갯벌 해변. 조개 캐기·갯벌 체험 가능.', en: 'West Sea mudflat beach; clam digging available.', ja: '西海の干潟ビーチ。潮干狩り体験可能。', zh: '西海滩涂海滩，可挖蛤。' },
      entry_fee_krw: 0, tip: { ko: '물때표 미리 확인. 갯벌 들어갈 시 장화 대여.', en: 'Check tide chart; rent boots before entering mudflats.', ja: '潮見表確認。長靴レンタル可能。', zh: '请查潮汐时间，下滩前租雨鞋。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 10 } },
  ],

  'tour-dmz': [
    { time: '08:30', name: { ko: '임진각 평화공원', en: 'Imjingak Peace Park', ja: '臨津閣平和公園', zh: '临津阁和平公园' }, stay_min: 60,
    lat: 37.8923, lng: 126.744,
      description: { ko: '분단의 상징 공원. 자유의 다리, 평화의 종, 망배단.', en: 'Park symbolizing division — Freedom Bridge, Peace Bell, Mangbaedan.', ja: '分断の象徴公園。自由の橋、平和の鐘、望拜壇。', zh: '分裂象征公园。自由之桥、和平之钟、望拜坛。' },
      entry_fee_krw: 0, tip: { ko: '주차장 입구에서 통합 신청서 작성. 여권 원본이 꼭 있어야 합니다(사진이나 복사본은 안 됩니다). 입장권은 임진각 매표소에서 팔며 일찍 매진될 수 있습니다.', en: 'Combo permit form at the entrance. Bring your original passport; photos and copies are not accepted. Tickets are sold at the Imjingak ticket office and can sell out early.', ja: '入口で総合申請書を記入。パスポートの原本が必要です（写真やコピーは不可）。入場券は臨津閣のチケット売り場で販売され、早く売り切れることがあります。', zh: '在入口处填写综合申请表。必须携带护照原件，照片或复印件无效。门票在临津阁售票处出售，可能提前售罄。' } },
    { time: '10:00', name: { ko: '제3땅굴', en: '3rd Tunnel', ja: '第3トンネル', zh: '第三隧道' }, stay_min: 75,
    lat: 37.9166, lng: 126.6991,
      description: { ko: '북한이 판 침투 땅굴. 73m 아래 모노레일 또는 도보 진입.', en: 'North Korean infiltration tunnel; descend 73m by monorail or walking.', ja: '北朝鮮の侵入トンネル。73m下までモノレールまたは徒歩。', zh: '朝鲜挖的渗透隧道，可乘单轨或步行下73m。' },
      entry_fee_krw: 7700, tip: { ko: '입장료는 도라산·통일촌 통합권. 헬멧·카메라 보관 필수.', en: 'Combo ticket with Dorasan & Unification Village. Helmet required, no cameras inside.', ja: '都羅山·統一村との通票。ヘルメット必須、カメラ預け。', zh: '与都罗山·统一村通票。需戴头盔、相机寄存。' },
      transit_from_prev: { method: 'car', minutes: 12, distance_km: 7 } },
    { time: '11:45', name: { ko: '도라산 전망대', en: 'Dorasan Observatory', ja: '都羅山展望台', zh: '都罗山观景台' }, stay_min: 45,
    lat: 37.9101, lng: 126.7055,
      description: { ko: '북한 개성공단·송악산 조망. 망원경으로 북측 마을 관찰.', en: 'View Kaesong Industrial Region and Mt. Songak; binoculars to observe NK villages.', ja: '北朝鮮·開城工業団地と松岳山を望む。望遠鏡で北側の村を観察。', zh: '远眺朝鲜开城工业区和松岳山，望远镜观察北方村庄。' },
      entry_fee_krw: 0, tip: { ko: '날씨 맑은 날 가시거리 좋음. 망원경 ₩500.', en: 'Clear days = better visibility. Binoculars ₩500 each.', ja: '晴天なら視界良好。望遠鏡₩500。', zh: '晴天视野最佳。望远镜₩500。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 5 } },
    { time: '12:45', name: { ko: '도라산역', en: 'Dorasan Station', ja: '都羅山駅', zh: '都罗山站' }, stay_min: 30,
    lat: 37.89864, lng: 126.70987,
      description: { ko: '남북 연결 철도역. "Pyongyang →" 방향판 포토 스팟.', en: 'Inter-Korean railway station with iconic "To Pyongyang" sign photo spot.', ja: '南北連結鉄道駅。"平壌→"の方向板フォトスポット。', zh: '南北连接铁路站，"开往平壤"路牌拍照点。' },
      entry_fee_krw: 0, tip: { ko: '입장권 패스 포함. 통일 우표 기념품샵.', en: 'Included in combo pass. Unification stamps souvenir shop.', ja: '通票に含まれる。統一切手土産。', zh: '含在通票内。统一邮票纪念品店。' },
      transit_from_prev: { method: 'car', minutes: 5, distance_km: 3 } },
    { time: '13:30', name: { ko: '통일촌 점심', en: 'Unification Village Lunch', ja: '統一村ランチ', zh: '统一村午餐' }, stay_min: 75,
    lat: 37.9071, lng: 126.7314,
      description: { ko: '민통선 안 마을 식당. 마을 콩으로 만든 청국장·두부 정식.', en: 'Restaurant in Civilian Control Zone village; cheonggukjang and tofu sets.', ja: '民統線内の村レストラン。村産大豆の清麹醤·豆腐定食。', zh: '民统线内村庄餐馆。村产大豆制成的清麹酱·豆腐定食。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩15,000~20,000. 마을 콩나물·된장 구매 가능.', en: '₩15-20k pp. Village soybean sprouts and miso for sale.', ja: '1人₩15,000~20,000。村のもやしや味噌販売。', zh: '人均₩15-20k。村产豆芽、大酱可购。' },
      transit_from_prev: { method: 'car', minutes: 6, distance_km: 4 } },
  ],

  'tour-nami-chuncheon': [
    { time: '09:30', name: { ko: '남이섬', en: 'Nami Island', ja: '南怡島', zh: '南怡岛' }, stay_min: 180,
    lat: 37.7917, lng: 127.5251,
      description: { ko: '겨울연가 촬영지로 유명한 반달형 섬. 메타세쿼이아 길과 자전거 추천.', en: 'Half-moon island famous from Winter Sonata. Metasequoia path, rental bikes.', ja: '「冬のソナタ」ロケ地で有名な半月島。メタセコイア並木、自転車。', zh: '《冬季恋歌》取景地半月岛。水杉小道、可租自行车。' },
      entry_fee_krw: 16000, tip: { ko: '도선료 ₩16,000 (왕복). 짚와이어 ₩44,000 옵션.', en: 'Ferry ₩16,000 round-trip. Zipwire option ₩44,000.', ja: 'フェリー往復₩16,000。ジップワイヤ₩44,000。', zh: '渡轮往返₩16,000。可选高空索道₩44,000。' } },
    { time: '13:00', name: { ko: '점심 — 가평 잣국수', en: 'Lunch — Gapyeong Pine Nut Noodles', ja: 'ランチ — 加平松の実麺', zh: '午餐 — 加平松子面' }, stay_min: 60,
    lat: 37.7767, lng: 127.4623,
      description: { ko: '가평 명물 잣 들어간 시원한 국수.', en: "Gapyeong's famous chilled noodles with pine nuts.", ja: '加平名物の冷たい松の実麺。', zh: '加平特色冷面，配松子。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩12,000~15,000. 호명별곡, 산뜻한 잣국수 추천.', en: '₩12-15k pp. Try Homyeong-byeolgok or local jat-guksu spots.', ja: '1人₩12,000~15,000。Homyeong-byeolgok等推奨。', zh: '人均₩12-15k。推荐Homyeong-byeolgok等。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 8 } },
    { time: '14:30', name: { ko: '쁘띠프랑스', en: 'Petite France', ja: 'プチフランス', zh: '小法兰西' }, stay_min: 90,
    lat: 37.71508, lng: 127.49053,
      description: { ko: '프랑스 마을 테마파크. 베토벤 바이러스 등 K-드라마 촬영지.', en: 'French-themed village park. K-drama filming locations like Beethoven Virus.', ja: 'フランステーマパーク。Kドラマロケ地。', zh: '法国主题村庄主题公园。多部韩剧取景。' },
      entry_fee_krw: 12000, tip: { ko: '인형극·마리오네트 공연 시간표 미리 확인.', en: 'Check puppet show schedule beforehand.', ja: '人形劇のスケジュール確認推奨。', zh: '请提前确认木偶戏时间表。' },
      transit_from_prev: { method: 'car', minutes: 25, distance_km: 18 } },
    { time: '16:30', name: { ko: '춘천 닭갈비 골목', en: 'Chuncheon Dakgalbi Alley', ja: '春川タッカルビ通り', zh: '春川炒鸡排街' }, stay_min: 90,
    lat: 37.8793, lng: 127.7272,
      description: { ko: '춘천 명동 닭갈비 거리. 매콤한 닭갈비와 막국수 결합 메뉴.', en: 'Chuncheon Myeongdong dakgalbi alley — spicy chicken stir-fry with makguksu.', ja: '春川明洞タッカルビ通り。タッカルビとマッククス。', zh: '春川明洞炒鸡排街。辣味鸡排配荞麦冷面。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩14,000~18,000. 춘천 닭갈비1번지·우성닭갈비 추천.', en: '₩14-18k pp. Chuncheon Dakgalbi 1st St., Useong recommended.', ja: '1人₩14,000~18,000。Chuncheon Dakgalbi 1st St.、Useong推奨。', zh: '人均₩14-18k。推荐春川炒鸡排1号街、又圣等。' },
      transit_from_prev: { method: 'car', minutes: 30, distance_km: 22 } },
  ],

  'tour-gyeongju': [
    { time: '10:00', name: { ko: '불국사', en: 'Bulguksa Temple', ja: '仏国寺', zh: '佛国寺' }, stay_min: 90,
    lat: 35.79028, lng: 129.33194,
      description: { ko: 'UNESCO 세계유산. 다보탑·석가탑·청운교 등 신라 불교 미술의 정수.', en: 'UNESCO World Heritage. Dabotap & Seokgatap pagodas, the pinnacle of Silla Buddhist art.', ja: 'ユネスコ世界遺産。多宝塔·釈迦塔など新羅仏教美術の精華。', zh: '联合国教科文组织世界遗产。多宝塔·释迦塔等新罗佛教艺术精华。' },
      entry_fee_krw: 0, tip: { ko: '오전 도착 권장 (햇빛 좋고 한적).', en: 'Arrive in morning (best light, fewer crowds).', ja: '午前推奨。', zh: '建议早晨到访。' } },
    { time: '12:00', name: { ko: '석굴암', en: 'Seokguram Grotto', ja: '石窟庵', zh: '石窟庵' }, stay_min: 60,
    lat: 35.79506, lng: 129.34964,
      description: { ko: '8세기 석굴 사원. 본존불상이 동해 일출 방향. 자연 채광이 신비로움.', en: '8th-century stone-cave temple. Buddha statue faces East Sea sunrise.', ja: '8世紀の石窟寺院。本尊仏は東海の日の出方向。', zh: '8世纪石窟寺院。本尊佛朝向东海日出方向。' },
      entry_fee_krw: 0, tip: { ko: '석굴 내부 사진 촬영 금지. 한 줄로 천천히 입장.', en: 'No photography inside; single-file entry.', ja: '内部撮影禁止。一列で入場。', zh: '洞内禁止拍照，单列入场。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 4 } },
    { time: '13:30', name: { ko: '점심 — 경주 한정식', en: 'Lunch — Gyeongju Hanjeongsik', ja: 'ランチ — 慶州韓定食', zh: '午餐 — 庆州韩定食' }, stay_min: 75,
    lat: 35.8123, lng: 129.3063,
      description: { ko: '신라 궁중요리 컨셉의 한정식. 보리굴비·황남빵 디저트.', en: 'Hanjeongsik in Silla royal cuisine style. Boriguibi and Hwangnam-bbang dessert.', ja: '新羅宮中料理風の韓定食。麦塩漬け·黄南パン。', zh: '新罗宫廷料理风格韩定食。麦盐渍鱼·黄南面包。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩30,000~50,000. 명승가, 큰가야 한정식 추천.', en: '₩30-50k pp. Myeongseunga or Keun Gaya recommended.', ja: '1人₩30,000~50,000。Myeongseunga, Keun Gaya推奨。', zh: '人均₩30-50k。推荐明胜家、Keun Gaya等。' },
      transit_from_prev: { method: 'car', minutes: 18, distance_km: 9 } },
    { time: '15:00', name: { ko: '대릉원·천마총', en: 'Daereungwon & Cheonmachong', ja: '大陵苑·天馬塚', zh: '大陵苑·天马冢' }, stay_min: 90,
    lat: 35.83895, lng: 129.21193,
      description: { ko: '신라 왕족 고분군. 천마총 내부 관람 가능, 황남대총 외관.', en: 'Royal Silla burial mounds. Enter Cheonmachong; view Hwangnam-daechong.', ja: '新羅王族墳墓群。天馬塚内部見学可能。', zh: '新罗王族墓群。可入天马冢，观皇南大冢外观。' },
      entry_fee_krw: 3000, tip: { ko: '주변 첨성대·계림 함께 도보 산책 (30분).', en: 'Walk to Cheomseongdae and Gyerim Forest nearby (30 min).', ja: '徒歩で瞻星台·鶏林も(30分)。', zh: '可步行至瞻星台·鸡林（30分）。' },
      transit_from_prev: { method: 'car', minutes: 12, distance_km: 6 } },
    { time: '17:00', name: { ko: '동궁과 월지 (안압지)', en: 'Donggung Palace & Wolji Pond', ja: '東宮と月池（雁鴨池）', zh: '东宫与月池（雁鸭池）' }, stay_min: 75,
    lat: 35.83481, lng: 129.22656,
      description: { ko: '신라 별궁터. 기와지붕이 연못에 비칩니다. 이 일정(오후 5시~6시 15분)으로는 해가 일찍 지는 11~1월에 불 켜진 모습까지 볼 수 있습니다.', en: 'Silla detached palace site, its rooflines mirrored in the pond. On this schedule (5:00 to 6:15 PM) you see it lit up after sunset from November to January.', ja: '新羅別宮跡。瓦屋根が池に映ります。この日程（17:00〜18:15）では、日が早く沈む11〜1月はライトアップまで見られます。', zh: '新罗别宫遗址，屋檐倒映池中。按本行程（17:00至18:15），日落较早的11月至1月可看到亮灯后的景色。' },
      entry_fee_krw: 3000, tip: { ko: '10월과 2월은 날짜에 따라 해 질 무렵에 떠나고, 3~9월에는 해가 지기 전에 떠납니다. 그때 야경을 보시려면 저녁에 따로 다시 오시면 좋습니다.', en: 'In October and February we leave around sunset, depending on the date; from March to September we leave before dark. In those months, come back later in the evening for the night view.', ja: '10月と2月は日付により日没前後に、3〜9月は暗くなる前に出発します。その時期の夜景は、夜にもう一度どうぞ。', zh: '10月和2月视日期在日落前后离开，3月至9月会在天黑前离开。这些月份想看夜景，可晚上再来。' },
      transit_from_prev: { method: 'car', minutes: 6, distance_km: 3 } },
  ],

  'tour-busan-day': [
    // 2026-12-12: 한국관광콘텐츠랩 1유형 4nYtmh(부산 감천문화마을·신민정·202607)를 받아 붙였다(운영자 허락 12/12).
    // AI 사람 사진('/tourists/people-busan-gamcheon.webp')은 12/11 에 뺐다. 2026-08-21 감사: '/부산/부산 (1).jpg' 는 광장시장 사진이었다.
    { time: '09:30', name: { ko: '감천문화마을', en: 'Gamcheon Culture Village', ja: '甘川文化村', zh: '甘川文化村' }, stay_min: 90, photo: '/Type1_부산 감천문화마을_신민정_4nYtmh.webp',
    lat: 35.09634, lng: 129.00879,
      description: { ko: '산비탈 알록달록 마을. 어린왕자 포토 스팟·골목 스탬프투어.', en: 'Colorful hillside village; Little Prince photo spot, alley stamp tour.', ja: '山肌のカラフルな村。星の王子さまフォトスポット·路地スタンプ。', zh: '山坡彩色村庄。小王子拍照点·小巷盖章游。' },
      entry_fee_krw: 0, tip: { ko: '관광안내소 ₩2,000 지도 구매 → 스탬프 8개 모으면 기념품.', en: 'Buy ₩2,000 map at info center; 8 stamps earn a souvenir.', ja: '案内所で₩2,000の地図購入→スタンプ8個で記念品。', zh: '游客中心购₩2,000地图，集8章可得纪念品。' } },
    { time: '11:30', name: { ko: '자갈치시장 + 점심', en: 'Jagalchi Market + Lunch', ja: 'チャガルチ市場+ランチ', zh: '札嘎其市场+午餐' }, stay_min: 90,
    lat: 35.0967, lng: 129.03,
      description: { ko: '한국 최대 수산시장. 회·해산물 즉석 식사. 부산 명물.', en: "Korea's largest fish market. On-the-spot raw fish and seafood platters.", ja: '韓国最大の水産市場。刺身·海鮮その場で。', zh: '韩国最大水产市场。生鱼片·海鲜现场品尝。' },
      entry_fee_krw: 0, tip: { ko: '2층 식당가 추천. 1인 ₩30,000부터.', en: '2nd-floor restaurants recommended. From ₩30,000 per person.', ja: '2階の食堂街推奨。1人₩30,000から。', zh: '推荐2楼餐厅街。人均₩30,000起。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 6 } },
    { time: '13:30', name: { ko: '용두산공원·부산타워', en: 'Yongdusan Park & Busan Tower', ja: '龍頭山公園·釜山タワー', zh: '龙头山公园·釜山塔' }, stay_min: 75,
    lat: 35.10056, lng: 129.03278,
      description: { ko: '부산 도심 정원과 120m 전망탑. 부산항 360° 조망.', en: 'Downtown garden and 120m observation tower with 360° harbor view.', ja: '釜山市内庭園と120m展望塔。港の360°ビュー。', zh: '釜山市区花园和120m观景塔。港口360°景观。' },
      entry_fee_krw: 12000, tip: { ko: '광복로 쇼핑거리 도보 5분.', en: '5-min walk to Gwangbok-ro shopping street.', ja: '光復路ショッピング街まで徒歩5分。', zh: '步行5分至光复路购物街。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 3 } },
    // 2026-08-21 사진 전수 감사: 기존 '/부산/부산 (3).jpg' 는 부평깡통야시장 간판 사진
    // (Type1_깡통야시장_한국관광공사 김지호_sS5JIa(1).jpg 와 md5 동일) → 해변 아님.
    { time: '15:15', name: { ko: '광안리 해변', en: 'Gwangalli Beach', ja: '広安里ビーチ', zh: '广安里海滩' }, stay_min: 60, photo: '/Type1_부산 광안대교_한국관광공사 이범수_BTr8Za(1).jpg',
    lat: 35.1543, lng: 129.1205,
      description: { ko: '광안대교 전망 해변. SUP·요트 액티비티, 해변 카페 인기.', en: 'Beach with Gwangan Bridge view; SUP/yacht activities, café row.', ja: '広安大橋ビュービーチ。SUP·ヨット·カフェ。', zh: '可观广安大桥的海滩。SUP·游艇·咖啡馆。' },
      entry_fee_krw: 0, tip: { ko: '이 일정은 낮에 들릅니다. 다리 야경은 투어가 끝난 뒤 다시 오시면 좋습니다.', en: 'We stop here in the afternoon. For the bridge lit up at night, come back after the tour.', ja: 'この日程では昼間に立ち寄ります。橋の夜景はツアー後にもう一度どうぞ。', zh: '本行程在白天到访。想看大桥夜景，可在行程结束后再来。' },
      transit_from_prev: { method: 'car', minutes: 18, distance_km: 9 } },
    // 2026-12-12: 한국관광콘텐츠랩 1유형 HVJ220(해운대해수욕장·송현우·202607)을 받아 붙였다(운영자 허락 12/12). AI 사람 사진
    // ('/tourists/people-busan-haeundae.webp')은 12/11 에 뺐다. 2026-08-21 감사: '/부산/부산 (7).jpg' 는 자갈치 사진이었다.
    { time: '16:45', name: { ko: '해운대', en: 'Haeundae Beach', ja: '海雲台', zh: '海云台' }, stay_min: 75, photo: '/Type1_해운대해수욕장_송현우_HVJ220.webp',
    lat: 35.1608, lng: 129.1639,
      description: { ko: '한국 대표 해변. 겨울에도 백사장 산책, 동백섬 누리마루 APEC하우스.', en: "Korea's top beach. Winter beach walks, Dongbaekseom & Nurimaru APEC House.", ja: '韓国代表ビーチ。冬の散歩、東柏島·ヌリマルAPECハウス。', zh: '韩国代表海滩。冬日散步、东柏岛·韩流亚太APEC会馆。' },
      entry_fee_krw: 0, tip: { ko: '동백섬 산책로 (40분 round) 강추.', en: 'Dongbaekseom walking loop (40 min) highly recommended.', ja: '東柏島周遊コース(40分)推奨。', zh: '强烈推荐东柏岛环路(40分)。' },
      transit_from_prev: { method: 'car', minutes: 12, distance_km: 5 } },
  ],

  'tour-multicity-3d': [
    { time: 'D1 09:30', name: { ko: '서울 — 경복궁', en: 'Day 1 — Gyeongbokgung', ja: 'D1 — 景福宮', zh: 'D1 — 景福宫' }, stay_min: 90,
    lat: 37.57861, lng: 126.97722,
      description: { ko: '조선 정궁. 수문장 교대식 10:00. 한복을 입으면 입장 무료. 화요일은 쉽니다.', en: 'Joseon main palace. Guard ceremony 10:00. Free entry in hanbok. Closed on Tuesdays.', ja: '朝鮮正宮。10:00守門将交代式。韓服着用で入場無料。火曜休み。', zh: '朝鲜正宫。10:00换岗仪式。穿韩服可免费入场。周二休息。' },
      entry_fee_krw: 3000 },
    { time: 'D1 12:00', name: { ko: '서울 — 북촌·인사동', en: 'Day 1 — Bukchon & Insadong', ja: 'D1 — 北村·仁寺洞', zh: 'D1 — 北村·仁寺洞' }, stay_min: 150,
    lat: 37.5824, lng: 126.9859,
      description: { ko: '한옥 골목과 전통 공예 거리. 점심 + 도보 산책.', en: 'Hanok alleys and traditional crafts street. Lunch + walking tour.', ja: '韓屋路地と伝統工芸街。ランチ+散歩。', zh: '韩屋小巷与传统工艺街。午餐+步行。' },
      entry_fee_krw: 0, transit_from_prev: { method: 'car', minutes: 8, distance_km: 2 } },
    { time: 'D2 08:30', name: { ko: '안동 — 하회마을', en: 'Day 2 — Andong Hahoe Folk Village', ja: 'D2 — 安東河回村', zh: 'D2 — 安东河回村' }, stay_min: 180,
    lat: 36.53806, lng: 128.52056,
      description: { ko: 'UNESCO 세계유산 전통마을. 양반 문화와 하회탈의 고장. 탈놀이 공연은 오후라 이 일정에서는 보지 않습니다.', en: 'UNESCO World Heritage village. Yangban culture and the home of the Hahoe masks. The mask dance show is in the afternoon and is not part of this schedule.', ja: 'ユネスコ伝統村。両班文化と河回仮面の里。仮面劇の公演は午後のため、この日程には含まれません。', zh: '联合国教科文遗产村。两班文化与河回面具之乡。面具舞演出在下午，不在本行程内。' },
      entry_fee_krw: 5000, tip: { ko: '서울→안동 차량 2시간 30분. 출발 06:00.', en: 'Seoul→Andong 2.5h drive; depart 06:00.', ja: 'ソウル→安東2時間半。6:00出発。', zh: '首尔→安东车程2.5小时，6:00出发。' } },
    { time: 'D2 14:00', name: { ko: '경주 — 불국사·석굴암', en: 'Day 2 — Bulguksa & Seokguram', ja: 'D2 — 仏国寺·石窟庵', zh: 'D2 — 佛国寺·石窟庵' }, stay_min: 180,
    lat: 35.79028, lng: 129.33194,
      description: { ko: '신라 불교 미술의 정수. UNESCO 세계유산 2곳.', en: 'Pinnacle of Silla Buddhist art. Two UNESCO World Heritage sites.', ja: '新羅仏教美術の精華。ユネスコ2件。', zh: '新罗佛教艺术精华。两处联合国教科文遗产。' },
      entry_fee_krw: 12000, transit_from_prev: { method: 'car', minutes: 90, distance_km: 130 } },
    // 2026-12-12: 위 tour-busan-day 감천과 같은 1유형 사진(4nYtmh). AI 사람 사진은 12/11 에 뺐다.
    { time: 'D3 09:00', name: { ko: '부산 — 감천문화마을', en: 'Day 3 — Gamcheon Village', ja: 'D3 — 甘川文化村', zh: 'D3 — 甘川文化村' }, stay_min: 90, photo: '/Type1_부산 감천문화마을_신민정_4nYtmh.webp',
    lat: 35.09634, lng: 129.00879,
      description: { ko: '산비탈 알록달록 마을. 부산의 마추픽추.', en: 'Colorful hillside village — "Machu Picchu of Busan".', ja: '山肌のカラフル村。釜山のマチュピチュ。', zh: '山坡彩色村庄。釜山的马丘比丘。' },
      entry_fee_krw: 0, tip: { ko: '경주에서 부산 차량 1시간. 호텔 체크아웃 후 출발.', en: 'Gyeongju→Busan 1h drive; depart after hotel check-out.', ja: '慶州→釜山1時間。ホテルチェックアウト後。', zh: '庆州→釜山1小时。酒店退房后出发。' } },
    { time: 'D3 12:00', name: { ko: '부산 — 자갈치시장 + 광안리', en: 'Day 3 — Jagalchi & Gwangalli', ja: 'D3 — チャガルチ·広安里', zh: 'D3 — 札嘎其·广安里' }, stay_min: 240,
    lat: 35.09667, lng: 129.03,
      description: { ko: '점심(회) + 광안대교 전망 + 해운대까지 부산 정수 코스.', en: 'Sashimi lunch + Gwangan Bridge view + Haeundae — essential Busan.', ja: '刺身ランチ+広安大橋の眺め+海雲台の釜山エッセンス。', zh: '生鱼片午餐+广安大桥景观+海云台。釜山精华。' },
      entry_fee_krw: 0, transit_from_prev: { method: 'car', minutes: 15, distance_km: 8 } },
  ],
};

export const TOURS: Tour[] = TOURS_RAW.map((t) => {
  const priceKRW = getTourPriceKRW(t.id, t.priceFrom, t.priceUnit);
  // priceFrom (USD) 도 spec 기반으로 자동 갱신. spec 없으면 raw priceFrom 유지.
  // priceUnit='per_person' 투어는 spec 무시하고 raw priceFrom (USD) 그대로 사용.
  const priceFromUSD = (t.priceUnit !== 'per_person' && TOUR_TO_CHARTER_KEY[t.id])
    ? Math.round(priceKRW / CHARTER_USD_FIX_RATE)
    : t.priceFrom;
  return {
    ...t,
    ...TOUR_META[t.id],
    // raw에 stops 있으면 우선, 없으면 ID 매핑 사용
    stops: t.stops || TOUR_STOPS_BY_ID[t.id],
    priceFrom: priceFromUSD,
  };
});

// ─────────────────────────────────────────────────────────────────────────────
// 유틸 함수
// ─────────────────────────────────────────────────────────────────────────────
export function getTourBySlug(slug: string): Tour | undefined {
  return TOURS.find(t => t.slug === slug);
}

/**
 * 투어 id → slug 매핑 (2026-07-05, 위시리스트 상세링크 폴백용).
 * 위시리스트 기존 데이터는 id 만 저장돼 있어(예: 'tour-seoul-city') 상세 URL(slug) 로 정확히
 * 이을 수 없었다 → 실제 tours 정의에서 slug 를 찾아 링크를 정확히 만든다. 없으면 undefined.
 */
export function slugForTourId(id: string): string | undefined {
  return TOURS.find(t => t.id === id)?.slug;
}

export function getToursByRegion(region: TourRegion | 'All'): Tour[] {
  if (region === 'All') return TOURS;
  return TOURS.filter(t => t.region === region);
}

// PR-A: own-tour upsell matcher (flag: VITE_FEATURE_OWN_TOUR_UPSELL)
// Match itinerary place names against tour stop names (ko).
// Priority: stop overlap >= minOverlap, fallback: region name substring match.
// Returns empty array when no match => nothing rendered.
//
// @param itineraryPlaceNames  all stop names from the generated plan
// @param regionName           result.meta.regions[0]
// @param minOverlap           overlap threshold, default 2
export function getMatchedOwnTours(
  itineraryPlaceNames: string[],
  regionName: string,
  minOverlap = 2,
): Tour[] {
  const normalise = (s: string) => s.replace(/\s/g, '').toLowerCase();
  const planSet = new Set(itineraryPlaceNames.map(normalise));

  // Pass 1: stop name overlap >= minOverlap
  const byStop = TOURS.filter(tour => {
    const stops = tour.stops || TOUR_STOPS_BY_ID[tour.id] || [];
    const overlap = stops.filter(st => planSet.has(normalise(st.name.ko))).length;
    return overlap >= minOverlap;
  });

  if (byStop.length > 0) return byStop;

  // Pass 2: region fallback (substring match both ways)
  const regionNorm = normalise(regionName);
  const byRegion = TOURS.filter(tour => {
    const reg = normalise(tour.region);
    return reg.includes(regionNorm) || regionNorm.includes(reg);
  });

  return byRegion;
}

export const TOUR_REGIONS: Array<{ key: TourRegion | 'All'; label: I18nString }> = [
  { key: 'All',        label: { ko: '전체',    en: 'All',        ja: 'すべて',     zh: '全部'   } },
  { key: 'Seoul',      label: { ko: '서울',    en: 'Seoul',      ja: 'ソウル',     zh: '首尔'   } },
  { key: 'DMZ',        label: { ko: 'DMZ·파주', en: 'DMZ',       ja: 'DMZ・坡州',  zh: 'DMZ'   } },
  { key: 'Ganghwa',    label: { ko: '강화도',  en: 'Ganghwa',    ja: '江華島',     zh: '江华岛' } },
  { key: 'Chuncheon',  label: { ko: '춘천',    en: 'Chuncheon',  ja: '春川',       zh: '春川'   } },
  { key: 'Danyang',    label: { ko: '단양',    en: 'Danyang',    ja: '丹陽',       zh: '丹阳'   } },
  { key: 'Gyeongju',   label: { ko: '경주',    en: 'Gyeongju',   ja: '慶州',       zh: '庆州'   } },
  { key: 'Busan',      label: { ko: '부산',    en: 'Busan',      ja: '釜山',       zh: '釜山'   } },
  { key: 'Multi-City', label: { ko: '멀티시티', en: 'Multi-City', ja: 'マルチ',    zh: '多城市' } },
];

// 상세 페이지 크로스셀 — 같은 지역 우선, 모자라면 카탈로그 순서로 채움. 집계·인기 산정 없음(결정적).
export function getRelatedTours(tour: Tour, count = 2): Tour[] {
  const sameRegion = TOURS.filter(t => t.id !== tour.id && t.region === tour.region);
  const rest = TOURS.filter(t => t.id !== tour.id && t.region !== tour.region);
  return [...sameRegion, ...rest].slice(0, count);
}
