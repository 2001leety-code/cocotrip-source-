// ─────────────────────────────────────────────────────────────────────────────
// CocoTrip – Tour Product Data
// 이미지: public/ 폴더 기준 경로 사용 (RegionDetail.tsx 방식 동일)
// 가격: pricing_spec.json (SSOT) 의 daily_tour_prices 에서 자동 산출.
// TOURS_RAW 의 priceFrom 은 spec 매핑 없을 때 fallback.
// 2026-12-23 운영자 결정("이건 내리자"): 서울·경주·부산 3일 투어를 내렸다. 여러 날 일정은 차터 견적으로 받는다.
//   옛 주소 = App.tsx·vercel.json 이 /charter 로 보낸다. 지난 예약의 이름 = api/_shared/customer-labels.js·booking-details.js 에 남긴다.
// ─────────────────────────────────────────────────────────────────────────────
import pricingSpec from './pricing_spec.json';
import { fixedUsdAmountForProduct } from '@/lib/charterUsd';
import { placeFeeKrw, placeFeeMaxKrw } from '../../api/_shared/place-facts.js';
import { accessNote, closedDayNote } from '../../api/_shared/closed-days.js';

// Sales amounts use the same fixed conversion contract as checkout.
const CHARTER_USD_FIX_RATE = (pricingSpec as { charter_usd_fix_rate?: number }).charter_usd_fix_rate || 1350;

/** Tour ID → pricing_spec.daily_tour_prices key (투어 하나만 쓰는 값은 single_tour_prices). null이면 spec에 없음 (fallback 사용). */
const TOUR_TO_CHARTER_KEY: Record<string, string | null> = {
  'tour-seoul-city':     'seoul-city',
  'tour-seoul-night':    null,             // join-in 야간 투어는 그룹 차터와 다른 고정 1인 요금 SKU
  'tour-danyang':        'danyang-day',
  'tour-ganghwa':        'seoul-suburb',
  'tour-dmz':            'dmz',
  'tour-nami-chuncheon': 'nami-chuncheon', // 2026-12-23 운영자: 이 투어만 10시간 값이 따로 있다 (2026-12-29 부터 ₩404,000)
  'tour-gyeongju':       'gyeongju-day',   // 서울 출발
  'tour-busan-day':      'busan-day',
  // 투어 상세에서만 파는 코스 — 값은 spec.course_tour_prices (차터 화면 목록에는 안 나온다)
  'tour-seoraksan-sokcho':   'seoraksan-sokcho',
  'tour-gyeongju-busan':     'gyeongju-from-busan',
  'tour-suwon-folk-village': 'suwon-folk-village',
  'tour-winter-snow':        'winter-snow',
  'tour-majang-lake':        'majang-lake',
};

/** Server charge SKU per public tour. The price-spec key above is intentionally independent. */
const TOUR_TO_PRODUCT_TYPE: Record<string, string | null> = {
  'tour-seoul-city': 'charter_seoul_city',
  'tour-seoul-night': 'tour_seoul_night',
  'tour-danyang': 'charter_danyang',
  'tour-ganghwa': 'charter_seoul_suburb',
  'tour-dmz': 'charter_dmz',
  'tour-nami-chuncheon': 'charter_nami_chuncheon',
  'tour-gyeongju': 'charter_gyeongju_seoul',
  'tour-busan-day': 'charter_busan',
  'tour-seoraksan-sokcho': 'charter_seoraksan',
  'tour-gyeongju-busan': 'charter_gyeongju_busan',
  'tour-suwon-folk-village': 'charter_suwon',
  'tour-winter-snow': 'charter_winter_snow',
  'tour-majang-lake': 'charter_majang',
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
    const spec = pricingSpec as unknown as Record<'daily_tour_prices' | 'single_tour_prices' | 'course_tour_prices', Record<string, { priceKRW?: number } | undefined> | undefined>;
    const krw = (spec.daily_tour_prices?.[key] || spec.single_tour_prices?.[key] || spec.course_tour_prices?.[key])?.priceKRW;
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
export type TourRegion = 'Seoul' | 'Busan' | 'Jeju' | 'Danyang' | 'Ganghwa' | 'DMZ' | 'Chuncheon' | 'Gyeongju' | 'Incheon' | 'Multi-City' | 'Sokcho' | 'Suwon' | 'Gapyeong';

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
  /** 주말·공휴일이 더 비싼 곳의 비싼 값 (KRW). 있으면 두 값을 다 보여 준다. */
  entry_fee_max_krw?: number;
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
  /** 출발(픽업) 시각 "HH:mm" KST. 예약 마감 계산과 주문 pickupTime 이 이 값을 쓴다. 미설정 = 09:00. */
  startTime?: string;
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
];

export const GLOBAL_EXCLUDED: TourHighlight[] = [
  { icon: 'Utensils',  text: { ko: '식사 비용 (별도 결제)', en: 'Meals (pay-as-you-go)', ja: '食事代（別途）', zh: '餐费（另付）' } },
  { icon: 'Ticket',    text: { ko: '입장료·액티비티 (현장 결제)', en: 'Attraction entry fees (paid on site)', ja: '入場料・アクティビティ（現地払い）', zh: '景点门票（现场支付）' } },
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
      ko: '전용 스타리아 차량과 영어 기사님과 함께 서울의 핵심 명소를 알차게 둘러봅니다. 경복궁의 고즈넉한 아침, 북촌한옥마을의 골목길, 명동 쇼핑, 저녁 무렵의 한강 공원까지. 톨비·주차비 전부 포함.',
      en: "Explore Seoul's top landmarks in a private Staria van with an English-speaking driver. Gyeongbokgung's morning calm, Bukchon Hanok Village alleyways, Myeongdong shopping, and early evening by the Han River. Tolls and parking all included.",
      ja: 'スタリア専用車両と英語対応ドライバーでソウルの名所を巡ります。景福宮の静かな朝、北村韓屋村の路地、明洞ショッピング、夕方の漢江まで。通行料・駐車場がすべて込み。',
      zh: '乘坐专属Staria面包车，配备英语司机，游览首尔主要景点。景福宫清晨、北村韩屋村小巷、明洞购物、傍晚的汉江。过路费·停车费全含。',
    },
    priceFrom: 259, // fallback only — spec daily_tour_prices.seoul-city (₩350,000) overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 10.5,
    startTime: '09:00',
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
      // 2026-12-23: 화요일은 경복궁이 쉰다. 공휴일과 겹치면 열고 그 뒤 첫 평일에 쉰다(궁능유적본부 안내, place-facts.js 와 같게). 예약 전에 보이게 한다.
      { icon: 'CalendarX', text: {
        ko: '경복궁은 화요일에 쉽니다. 화요일이 공휴일이면 열고, 공휴일이 끝난 첫날에 쉽니다. 경복궁을 보시려면 궁이 여는 날을 골라 주세요',
        en: 'Gyeongbokgung is closed on Tuesdays. If a Tuesday is a public holiday, it opens and closes on the first day after the holiday instead. To see the palace, please pick a day when it is open',
        ja: '景福宮は火曜日が休みです。火曜日が祝日の場合は開き、祝日明けの最初の日に休みます。ご覧になりたい方は開いている日をお選びください',
        zh: '景福宫周二休息。周二若为公众假日则开放，改在假日结束后的第一天休息。想参观请选择开放的日子' } },
      { icon: 'CalendarX', text: {
        ko: 'N서울타워 전망대는 2027년 1월부터 3월까지 공사로 쉽니다. 남산 산책과 아래 플라자는 이용할 수 있습니다',
        en: 'The N Seoul Tower observatory is closed for renovation from January to March 2027. Namsan and the plaza at its base stay open',
        ja: 'Nソウルタワーの展望台は2027年1月から3月まで改装のため休館します。南山の散策と下のプラザは利用できます',
        zh: 'N首尔塔观景台2027年1月至3月因装修关闭。南山散步和塔下广场照常开放' } },
      { icon: 'ShoppingBag', text: { ko: '명동 쇼핑·먹거리 탐방', en: 'Myeongdong shopping & street food', ja: '明洞ショッピング＆屋台', zh: '明洞购物及街头美食' } },
      { icon: 'Sunset', text: { ko: '저녁 무렵 한강공원 산책', en: 'Early evening at a Han River park', ja: '夕方の漢江公園散歩', zh: '傍晚漫步汉江公园' } },
      { icon: 'Shield', text: { ko: '톨비·주차비 전부 포함', en: 'Tolls · Parking — all included', ja: '通行料・駐車場 全込み', zh: '过路费·停车费全含' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 9시에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 7시 30분쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 9 AM. We bring you back to the same place at about 7:30 PM, depending on traffic.',
        ja: '朝9時にソウル市内のホテルのロビーでお会いして出発します。19時30分ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午9:00在首尔市内酒店大堂会合出发，约19:30送您回到同一地点。到达时间视路况而定。',
      },
    },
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
          ko: '수문장 교대식 10:00, 14:00 (화요일 쉼). 한복 대여 1인 ₩30,000 (2시간, Add-on 가능).',
          en: 'Guard ceremonies at 10:00 and 14:00 (not on Tuesdays). Hanbok rental ₩30,000 per person for 2 hours (available as add-on).',
          ja: '守門将交代式は10:00と14:00（火曜休み）。韓服レンタル1名₩30,000（2時間、オプション追加可）。',
          zh: '守门将交代仪式 10:00、14:00（周二休息）。韩服租赁每人 ₩30,000（2小时，可作为附加选项）。',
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
        entry_fee_krw: 29000,
        tip: {
          ko: '전망대는 2027년 1~3월 공사로 쉬고, 아래 플라자만 엽니다. 전망대 1인 ₩29,000. 케이블카 왕복 ₩14,000. 차량은 정상 주차 불가, 도서관 환승 필요.',
          en: 'The observatory is closed for renovation January to March 2027; the plaza at its base stays open. Observatory ₩29,000 per adult. Cable car round-trip ₩14,000. Vehicle parking only at base, then transfer to the shuttle.',
          ja: '展望台は2027年1〜3月、改装工事で休館します（下のプラザは営業）。展望台の入場は大人₩29,000。ケーブルカー往復₩14,000。車両は山頂駐車不可、図書館で乗り換え。',
          zh: '观景台2027年1月至3月因装修关闭，塔下广场照常营业。观景台成人门票 ₩29,000。缆车往返 ₩14,000。车辆仅可停山下，需换乘班车。',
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
          ko: '무지개분수 저녁 공연(3월 중순~10월)은 이 투어가 떠난 뒤에 시작합니다. 분수를 보시려면 서울 나이트투어가 맞습니다. 도시락이나 치맥 추천.',
          en: 'Evening Rainbow Fountain shows (mid-March to October) start after this tour leaves. For the fountain, choose the Seoul Night Tour. A picnic or chimaek goes well here.',
          ja: '虹の噴水の夜の公演（3月中旬〜10月）は、このツアーの出発後に始まります。噴水をご覧になりたい方はソウルナイトツアーをどうぞ。お弁当やチメクがおすすめです。',
          zh: '彩虹喷泉的晚间表演（3月中旬至10月）在本行程离开后才开始。想看喷泉，请选择首尔夜游。建议自备便当或炸鸡啤酒。',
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
      ko: '명동 집합 → 반포 한강(4~8월 노을, 3월 중순~10월 분수)과 잠수교 → 이태원에서 한국식 고기구이 저녁 → 언덕 위 서울 야경 → 명동 도착 · 같이 타는 투어',
      en: 'Shared tour: Myeongdong meet · Banpo riverside (sunset Apr–Aug, fountain mid-Mar–Oct) and Jamsu Bridge · Korean BBQ dinner in Itaewon · hilltop city lights · Myeongdong drop-off',
      ja: '乗り合いツアー：明洞集合・盤浦の漢江（夕日は4〜8月、噴水は3月中旬〜10月）と潜水橋・梨泰院で韓国式焼肉の夕食・丘の上の夜景・明洞ドロップオフ',
      zh: '拼车游：明洞集合·盘浦汉江（4–8月日落，3月中旬至10月喷泉）与潜水桥·梨泰院韩式烤肉晚餐·山坡上的首尔夜景·明洞下车',
    },
    description: {
      ko: '오후 6시 명동역 3번 출구 작은 공원에서 모임 → 반포한강공원과 잠수교 걷기 (1시간 15분, 4~8월 맑은 날에는 강에서 노을을 보고, 달빛무지개분수는 3월 중순~10월만 가동) → 이태원에서 저녁 (1시간 20분, 한국식 고기구이를 함께 먹고 밥값은 각자) → 걸어서 언덕 위 이태원부군당역사공원에서 N서울타워와 서울 야경 (25분) → 밤 10시 30분쯤 명동 도착. 약 4시간 30분 코스이고, 다른 손님과 함께 타는 투어입니다.',
      en: 'Meet 6 PM at the small park by Myeongdong Station Exit 3 → Banpo Hangang Park and a walk on Jamsu Bridge (1 h 15 min; on clear days from April to August you see the sunset over the river, and the Rainbow Fountain runs mid-March–October only) → dinner in Itaewon (1 h 20 min; Korean BBQ together, and you pay for your own food) → a short walk uphill to Itaewon Bugundang History Park for N Seoul Tower and the city lights (25 min) → back in Myeongdong around 10:30 PM. About 4.5 hours, shared with other guests.',
      ja: '18時に明洞駅3番出口の小さな公園に集合 → 盤浦漢江公園と潜水橋の散歩（1時間15分。4〜8月の晴れた日は川辺で夕日を見られ、月光虹噴水は3月中旬〜10月のみ）→ 梨泰院で夕食（1時間20分、韓国式焼肉をみんなで。食事代は各自）→ 歩いて丘の上の梨泰院府君堂歴史公園へ、Nソウルタワーとソウルの夜景（25分）→ 22時30分ごろ明洞着。約4時間30分、ほかのお客様と一緒のツアーです。',
      zh: '18:00在明洞站3号出口的小公园集合 → 盘浦汉江公园和潜水桥漫步（1小时15分钟；4–8月晴天可在江边看日落，月光彩虹喷泉仅3月中旬至10月运行）→ 梨泰院晚餐（1小时20分钟，一起吃韩式烤肉，餐费自付）→ 步行上坡到梨泰院府君堂历史公园，看N首尔塔和首尔夜景（25分钟）→ 约22:30回到明洞。全程约4.5小时，与其他客人同乘。',
    },
    priceFrom: 59, // 운영자 2026-12-24 통화: 1인 US$59 (이전 49). 결제 금액의 정본은 pricing_spec.json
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
      { icon: 'Sparkles', text: { ko: '반포 한강과 잠수교 걷기 (1시간 15분, 4~8월 맑은 날에는 노을, 분수는 3월 중순~10월만 가동)', en: 'Banpo riverside and a walk on Jamsu Bridge (1 h 15 min; sunset on clear days April–August, the fountain runs mid-March–October only)', ja: '盤浦の漢江と潜水橋の散歩（1時間15分、4〜8月の晴れた日は夕日、噴水は3月中旬〜10月のみ）', zh: '盘浦汉江与潜水桥漫步（1小时15分钟，4–8月晴天可看日落，喷泉仅3月中旬至10月开放）' } },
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
      ja: '島潭三峯・満天下スカイウォーク・古藪洞窟・丹陽江桟道 — ソウルから日帰り',
      zh: '岛潭三峰·满天下天空步道·古薮洞窟·丹阳江栈道 — 首尔当天往返',
    },
    description: {
      ko: '남한강의 절경 속 단양의 대표 명소를 하루에 모두 담습니다. 삼봉이 우뚝 솟은 도담삼봉, 스릴 만점 만천하스카이워크, 신비로운 고수동굴, 남한강을 따라 걷는 단양강 잔도까지. 서울에서 왕복 전용 차량으로 당일 코스.',
      en: "Take in all of Danyang's highlights in one day. The iconic Dodamsambong rock formation, thrilling Mancheonha Skywalk, mystical Gosu Cave, and the scenic Danyang River cliff trail. Round trip from Seoul in a private vehicle.",
      ja: '南漢江の絶景の中、丹陽の代表スポットを1日で巡ります。島潭三峯の雄大な岩山、スリル満点の満天下スカイウォーク、神秘的な古藪洞窟、南漢江に沿って歩く丹陽江桟道まで。ソウルから専用車で日帰りコース。',
      zh: '一天游览丹阳所有代表性景点。标志性的岛潭三峰、刺激的满天下天空步道、神秘的古薮洞窟，以及沿南汉江步行的丹阳江栈道。乘坐专属车辆从首尔当天往返。',
    },
    priceFrom: 250,
    currency: 'USD',
    durationDays: 1,
    durationHours: 12.5,
    startTime: '07:00',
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
      // 2026-12-23: 화요일은 스카이워크가 쉰다(단양관광공사 안내). 예약 전에 보이게 한다.
      { icon: 'CalendarX', text: {
        ko: '만천하스카이워크는 화요일에 쉽니다(공휴일이면 엽니다). 스카이워크를 보시려면 여는 날을 골라 주세요',
        en: 'Mancheonha Skywalk is closed on Tuesdays, except public holidays. To visit it, please pick a day when it is open',
        ja: '満天下スカイウォークは火曜日が休みです（祝日は営業）。ご覧になりたい方は開いている日をお選びください',
        zh: '满天下天空步道周二休息（公众假日除外）。想参观请选择开放的日子' } },
      { icon: 'Mountain', text: { ko: '도담삼봉 — 단양 8경 1위', en: 'Dodamsambong — Danyang No.1 Scenic Spot', ja: '島潭三峯 — 丹陽八景1位', zh: '岛潭三峰 — 丹阳八景第一' } },
      { icon: 'Wind', text: { ko: '만천하스카이워크 (스릴 보장)', en: 'Mancheonha Skywalk (vertigo guaranteed)', ja: '満天下スカイウォーク（スリル保証）', zh: '满天下天空步道（刺激保证）' } },
      { icon: 'Layers', text: { ko: '고수동굴 탐험', en: 'Gosu Cave exploration', ja: '古藪洞窟探検', zh: '古薮洞窟探险' } },
      { icon: 'Shield', text: { ko: '서울↔단양 왕복 · 톨비 포함', en: 'Seoul↔Danyang round trip · Tolls incl.', ja: 'ソウル↔丹陽往復 · 通行料込み', zh: '首尔↔丹阳往返 · 含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 7시에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 7시 30분쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 7 AM. We bring you back to the same place at about 7:30 PM, depending on traffic.',
        ja: '朝7時にソウル市内のホテルのロビーでお会いして出発します。19時30分ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午7:00在首尔市内酒店大堂会合出发，约19:30送您回到同一地点。到达时间视路况而定。',
      },
    },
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
    startTime: '09:00',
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
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 9시에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 6시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 9 AM. We bring you back to the same place at about 6 PM, depending on traffic.',
        ja: '朝9時にソウル市内のホテルのロビーでお会いして出発します。18時ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午9:00在首尔市内酒店大堂会合出发，约18:00送您回到同一地点。到达时间视路况而定。',
      },
    },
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
      ko: '임진각·평화곤돌라·오두산 통일전망대·점심·파주 프리미엄 아울렛 — 북한이 보이는 파주 하루',
      en: 'Imjingak · Peace Gondola · Odusan Observatory · lunch · Paju Premium Outlets — a day at the edge of North Korea',
      ja: '臨津閣・平和ゴンドラ・烏頭山統一展望台・昼食・坡州プレミアムアウトレット — 北朝鮮を望む坡州の1日',
      zh: '临津阁·和平缆车·乌头山统一展望台·午餐·坡州名牌折扣购物中心 — 远眺朝鲜的坡州一日',
    },
    description: {
      ko: '전용 차로 임진각까지 가서 평화곤돌라로 임진강을 건너 민통선 안을 둘러봅니다. 이어 오두산 통일전망대에서 강 건너 북한을 바라보고, 점심을 먹은 뒤 파주 프리미엄 아울렛에서 쇼핑하고 서울로 돌아옵니다.',
      en: 'Ride our private van to Imjingak and take the Peace Gondola across the Imjin River into the Civilian Control Zone. Look over the river into North Korea from Odusan Unification Observatory, have lunch, shop at Paju Premium Outlets, and return to Seoul.',
      ja: '専用車で臨津閣へ行き、平和ゴンドラで臨津江を渡って民間人統制区域を見学します。烏頭山統一展望台から川の向こうの北朝鮮を望み、昼食の後は坡州プレミアムアウトレットで買い物をしてソウルへ戻ります。',
      zh: '乘专车前往临津阁，搭和平缆车越过临津江，参观民间人统制区。随后在乌头山统一展望台隔江眺望朝鲜，午餐后到坡州名牌折扣购物中心购物，再返回首尔。',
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
    ],
    tags: ['History', 'Popular', 'AI-Curated'],
    highlights: [
      // 손님이 못 들어가는 날을 예약 전에 알린다. 글과 달력이 같은 표를 본다(api/_shared/closed-days.js).
      { icon: 'CalendarX', text: closedDayNote('charter_dmz') as I18nString },
      { icon: 'Bus', text: accessNote('charter_dmz') as I18nString },
      { icon: 'Flag', text: { ko: '임진각 평화공원', en: 'Imjingak Peace Park', ja: '臨津閣平和公園', zh: '临津阁和平公园' } },
      { icon: 'Bus', text: { ko: '평화곤돌라로 임진강 건너기', en: 'Peace Gondola across the Imjin River', ja: '平和ゴンドラで臨津江を渡る', zh: '乘和平缆车越过临津江' } },
      { icon: 'Mountain', text: { ko: '오두산 통일전망대에서 북한 바라보기', en: 'View into North Korea from Odusan Observatory', ja: '烏頭山統一展望台から北朝鮮を望む', zh: '在乌头山统一展望台眺望朝鲜' } },
      { icon: 'ShoppingBag', text: { ko: '파주 프리미엄 아울렛 쇼핑', en: 'Shopping at Paju Premium Outlets', ja: '坡州プレミアムアウトレットで買い物', zh: '坡州名牌折扣购物中心购物' } },
      { icon: 'Shield', text: { ko: '서울↔파주 전용 차 왕복 · 톨비 포함', en: 'Private van Seoul↔Paju round trip · Tolls incl.', ja: 'ソウル↔坡州 専用車往復 · 通行料込み', zh: '首尔↔坡州专车往返 · 含过路费' } },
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
    priceFrom: 299, // fallback only: pricing_spec single_tour_prices.nami-chuncheon overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 10,
    startTime: '08:00',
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
      { icon: 'Boat', text: { ko: '배를 타고 남이섬으로 (배표는 불포함, 1인 ₩19,000 현장 결제. 가격이 바뀌기 전에 배표 포함으로 예약하신 분은 그대로 포함)', en: 'Ferry to Nami Island (ticket not included: ₩19,000 per person, paid on site; still included if you booked before the price change)', ja: 'フェリーでナミ島へ（乗船券は含まれません。1人₩19,000、現地払い。料金変更前に込みでご予約済みの方はそのまま含まれます）', zh: '乘渡轮前往南怡岛（不含船票，每人₩19,000，现场支付；价格调整前已按含船票预订的，仍然包含）' } },
      { icon: 'Trees', text: { ko: '메타세쿼이아 길 산책', en: 'Metasequoia-lined path walk', ja: 'メタセコイア並木の散歩', zh: '水杉小路漫步' } },
      { icon: 'Utensils', text: { ko: '춘천 정통 닭갈비 맛집 (선택)', en: 'Authentic Chuncheon Dakgalbi (optional)', ja: '本場春川タッカルビ（任意）', zh: '正宗春川辣炒鸡（可选）' } },
      { icon: 'Shield', text: { ko: '서울↔춘천 왕복 · 톨비 포함', en: 'Seoul↔Chuncheon round trip · Tolls incl.', ja: 'ソウル↔春川往復 · 通行料込み', zh: '首尔↔春川往返 · 含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 8시에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 6시쯤, 춘천 닭갈비까지 드시면 저녁 8시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 8 AM. We bring you back to the same place at about 6 PM, or at about 8 PM if you go on to Chuncheon for dakgalbi, depending on traffic.',
        ja: '朝8時にソウル市内のホテルのロビーでお会いして出発します。18時ごろ、春川のタッカルビまで行かれる場合は20時ごろ、同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午8:00在首尔市内酒店大堂会合出发，约18:00送您回到同一地点；如前往春川吃辣炒鸡，约20:00。到达时间视路况而定。',
      },
    },
    // 2026-12-23 운영자: 두 금액의 원본 = pricing_spec single_tour_prices.nami-chuncheon (시험이 같은지 본다).
    excluded: [
      { icon: 'Boat', text: {
        ko: '남이섬 왕복 배표: 1인 ₩19,000, 현장 결제 (가격이 바뀌기 전에 배표 포함으로 예약하신 분은 그대로 포함)',
        en: 'Nami Island ferry (round trip): ₩19,000 per person, paid on site (still included if you booked before the price change)',
        ja: 'ナミ島の往復フェリー：1人₩19,000、現地払い（料金変更前に込みでご予約済みの方はそのまま含まれます）',
        zh: '南怡岛往返渡轮：每人₩19,000，现场支付（价格调整前已按含船票预订的，仍然包含）' } },
      { icon: 'Clock', text: {
        ko: '10시간 이후 추가 시간: 차량 1대당 1시간에 ₩33,000, 현장 결제',
        en: 'Extra time after 10 hours: ₩33,000 per hour per vehicle, paid on site',
        ja: '10時間を超えた延長：車両1台につき1時間₩33,000、現地払い',
        zh: '超过10小时的加时：每辆车每小时₩33,000，现场支付' } },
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
    priceFrom: 549, // fallback only — spec daily_tour_prices.gyeongju-day overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 16,
    startTime: '06:00',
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
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 6시에 서울 시내 호텔 로비에서 만나 출발합니다. 밤 10시쯤 같은 곳으로 모셔다 드립니다. 편도 약 4시간을 차로 갑니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 6 AM. We bring you back to the same place at about 10 PM, depending on traffic. The drive is about 4 hours each way.',
        ja: '朝6時にソウル市内のホテルのロビーでお会いして出発します。22時ごろ同じ場所までお送りします。片道約4時間を車で移動します。到着時刻は道路状況により変わります。',
        zh: '上午6:00在首尔市内酒店大堂会合出发，约22:00送您回到同一地点。单程车程约4小时。到达时间视路况而定。',
      },
    },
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
    priceFrom: 339, // fallback only — spec daily_tour_prices.busan-day overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 10, // spec.daily_tour_prices.busan-day.hours 일치 (B9-38: 12→10, 시장 평균 KKday/Klook/KoreaTravelEasy 9-10h)
    startTime: '09:00',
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
      // 2026-12-23: 한국관광공사·부산관광공사 안내(첫째·셋째·다섯째 화요일).
      { icon: 'CalendarX', text: {
        ko: '자갈치시장은 매월 첫째, 셋째, 다섯째 화요일에 쉽니다',
        en: 'Jagalchi Market is closed on the first, third and fifth Tuesdays of the month',
        ja: 'チャガルチ市場は毎月第1・第3・第5火曜日が休みです',
        zh: '札嘎其市场每月第一、第三、第五个周二休息' } },
      { icon: 'Camera', text: { ko: '감천문화마을 포토스팟', en: 'Gamcheon Culture Village photo spots', ja: '甘川文化村フォトスポット', zh: '甘川文化村拍照打卡' } },
      { icon: 'Fish', text: { ko: '자갈치시장 해산물 (선택)', en: 'Jagalchi Market fresh seafood (optional)', ja: 'チャガルチ市場の鮮魚（任意）', zh: '札嘎其市场新鲜海鲜（可选）' } },
      { icon: 'Waves', text: { ko: '광안리·해운대 해변', en: 'Gwangalli & Haeundae beaches', ja: '広安里・海雲台ビーチ', zh: '广安里·海云台海滩' } },
      // 출발지 명확화 — 사용자 가격 의문 해소 (서울↔부산 왕복 라벨이 부정확했음)
      { icon: 'Shield', text: { ko: '부산 호텔에서 타고 부산으로 돌아옴, 톨비 포함', en: 'Pickup and return in Busan, tolls included', ja: '釜山のホテルから往復、通行料込み', zh: '釜山酒店接送，含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 9시에 부산 시내 호텔 로비에서 만나 출발합니다. 저녁 7시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Busan hotel and leave at 9 AM. We bring you back to the same place at about 7 PM, depending on traffic.',
        ja: '朝9時に釜山市内のホテルのロビーでお会いして出発します。19時ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午9:00在釜山市内酒店大堂会合出发，约19:00送您回到同一地点。到达时间视路况而定。',
      },
    },
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 9~12. 새 코스 4개 (2026-12-23). 이동 시간은 카카오맵 자동차 길찾기로 구간마다 잰 값(평일 출발 시각 기준).
  // 사진은 모두 한국관광공사 제1유형(운영자 2026-12-23). 근거표 = docs/TOUR-STOP-PHOTO-KOGL.md
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'tour-seoraksan-sokcho',
    slug: 'seoraksan-sokcho-day-tour',
    region: 'Sokcho',
    title: {
      ko: '설악산·속초 투어 (1일)',
      en: 'Seoraksan & Sokcho Day Tour',
      ja: '雪岳山・束草 ツアー（1日）',
      zh: '雪岳山·束草一日游',
    },
    summary: {
      ko: '설악산 국립공원, 속초관광수산시장 점심, 바닷가 절 낙산사를 하루에 보는 서울 출발 코스',
      en: 'Seoraksan National Park, lunch at Sokcho Tourist & Fishery Market and seaside Naksansa Temple, all in one day from Seoul',
      ja: '雪岳山国立公園、束草観光水産市場でのランチ、海辺の洛山寺を1日で巡るソウル発コース',
      zh: '从首尔出发，一天走遍雪岳山国立公园、束草观光水产市场午餐与海边的洛山寺',
    },
    description: {
      ko: '아침 7시 30분에 서울 호텔에서 떠나 산과 바다를 하루에 봅니다. 설악산 소공원에서 신흥사까지 걷거나 케이블카로 권금성에 오르고, 속초관광수산시장에서 점심을 드신 뒤, 동해가 바로 내려다보이는 낙산사를 들러 저녁 7시쯤 서울로 돌아옵니다. 차 한 대를 일행만 씁니다.',
      en: 'Leave your Seoul hotel at 7:30 AM and see both the mountains and the East Sea in one day. Walk from the Seoraksan park entrance to Sinheungsa Temple or ride the cable car up to Gwongeumseong, have lunch at Sokcho Tourist & Fishery Market, then visit Naksansa, a temple right above the sea. You are back in Seoul at about 7 PM. The van is only for your group.',
      ja: '朝7時30分にソウルのホテルを出発し、山と海を1日で楽しみます。雪岳山の小公園から新興寺まで歩くか、ケーブルカーで権金城へ。束草観光水産市場でランチのあと、東海を見下ろす洛山寺に立ち寄り、19時ごろソウルに戻ります。お車はご一行様専用です。',
      zh: '早上7:30从首尔酒店出发，一天看遍山与海。您可以从雪岳山小公园步行到新兴寺，或乘缆车登上权金城；在束草观光水产市场用午餐后，前往俯瞰东海的洛山寺，约19:00回到首尔。车辆仅供您一行使用。',
    },
    priceFrom: 419, // fallback only — spec course_tour_prices.seoraksan-sokcho overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 11.5,
    startTime: '07:30',
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_울산바위 추경_이진옥_3567272.webp',
    images: [
      '/Type1_울산바위 추경_이진옥_3567272.webp',
      '/Type1_설악 케이블카_한국관광공사 이범수_2444206.webp',
      '/Type1_의상대지킴소나무_김건수_2620251.webp',
    ],
    tags: ['New', 'Nature'],
    highlights: [
      { icon: 'Mountain', text: { ko: '설악산 국립공원 2시간 30분: 신흥사 산책 또는 케이블카', en: 'Two and a half hours in Seoraksan National Park: Sinheungsa Temple walk or cable car', ja: '雪岳山国立公園で2時間30分：新興寺の散策またはケーブルカー', zh: '雪岳山国立公园停留2小时30分钟：漫步新兴寺或乘坐缆车' } },
      { icon: 'Utensils', text: { ko: '속초관광수산시장에서 점심', en: 'Lunch at Sokcho Tourist & Fishery Market', ja: '束草観光水産市場でランチ', zh: '在束草观光水产市场用午餐' } },
      { icon: 'Waves', text: { ko: '동해를 내려다보는 절, 낙산사', en: 'Naksansa, a temple overlooking the East Sea', ja: '東海を見下ろす洛山寺', zh: '俯瞰东海的洛山寺' } },
      { icon: 'Shield', text: { ko: '서울↔설악산 왕복 약 400km, 톨비 포함', en: 'About 400 km round trip from Seoul, tolls included', ja: 'ソウル往復約400km、通行料込み', zh: '首尔往返约400公里，含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 7시 30분에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 7시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 7:30 AM. We bring you back to the same place at about 7 PM, depending on traffic.',
        ja: '朝7時30分にソウル市内のホテルのロビーでお会いして出発します。19時ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '早上7:30在首尔市内酒店大堂会合出发，约19:00送您回到同一地点。到达时间视路况而定。',
      },
    },
    what_to_bring: {
      ko: '걷기 편한 신발, 바람막이. 산은 서울보다 춥습니다. 겨울에는 장갑과 모자도 챙겨 주세요.',
      en: 'Comfortable walking shoes and a windproof jacket. The mountain is colder than Seoul, so bring gloves and a hat in winter.',
      ja: '歩きやすい靴と風を通さない上着。山はソウルより寒いので、冬は手袋と帽子もお持ちください。',
      zh: '适合步行的鞋子和防风外套。山上比首尔冷，冬天请带手套和帽子。',
    },
    important_info: {
      ko: '케이블카는 미리 예약할 수 없고, 바람이 세거나 점검이 있으면 멈춥니다. 그날은 신흥사와 계곡 길을 걷습니다. 눈이 많이 와서 산길이 막히면 바다 쪽 일정으로 바꿔 드립니다. 기사는 운전을 맡고, 관광지 안에서 설명하지 않습니다. 자격증이 있는 가이드는 추가로 신청하실 수 있습니다.',
      en: 'The cable car cannot be reserved and stops in strong wind or for inspections; on those days you walk to Sinheungsa Temple and along the valley instead. If heavy snow closes the mountain road, we change the day to stops by the sea. Your driver does the driving and does not guide inside the sights. A licensed guide can be added.',
      ja: 'ケーブルカーは事前予約ができず、風が強い日や点検の日は運休します。その場合は新興寺と渓谷沿いの道を歩きます。大雪で山道が通れないときは、海側の日程に変更します。ドライバーは運転を担当し、観光地内でのガイドは行いません。有資格ガイドは追加でお申し込みいただけます。',
      zh: '缆车不能提前预约，大风或检修时会停运；当天则改为步行游览新兴寺和溪谷小路。如大雪导致山路封闭，行程将改为海边景点。司机负责驾驶，不在景点内讲解。如需持证导游，可另行加订。',
    },
    faqs: [
      { id: 'cable-car', order: 1,
        question: { ko: '케이블카 표는 포함인가요?', en: 'Is the cable car ticket included?', ja: 'ケーブルカーの料金は含まれますか？', zh: '包含缆车票吗？' },
        answer: { ko: '아니요. 현장에서 직접 사시면 됩니다. 어른 16,000원, 어린이 12,000원입니다(2026년 12월 기준).', en: 'No, you buy it there: ₩16,000 for adults and ₩12,000 for children (December 2026).', ja: 'いいえ、現地でご購入ください。大人16,000ウォン、子ども12,000ウォンです（2026年12月時点）。', zh: '不包含，请在现场购买。成人16,000韩元，儿童12,000韩元（2026年12月）。' } },
      { id: 'hiking', order: 2,
        question: { ko: '등산을 해야 하나요?', en: 'Do we have to hike?', ja: '登山が必要ですか？', zh: '需要登山吗？' },
        answer: { ko: '아니요. 신흥사까지는 평평한 길로 천천히 걸어도 됩니다. 케이블카로 올라가면 위에서 조금 걷습니다.', en: 'No. The path to Sinheungsa Temple is mostly flat and you can take it slowly. At the top of the cable car there is a short walk.', ja: 'いいえ。新興寺まではほぼ平らな道で、ゆっくり歩けます。ケーブルカーで上がった場合は、上で少し歩きます。', zh: '不需要。到新兴寺的路基本平坦，可以慢慢走。乘缆车上山后需要走一小段路。' } },
    ],
  },
  {
    id: 'tour-gyeongju-busan',
    slug: 'gyeongju-day-tour-from-busan',
    region: 'Gyeongju',
    title: {
      ko: '부산 출발 경주 투어 (1일)',
      en: 'Gyeongju Day Tour from Busan',
      ja: '釜山発 慶州ツアー（1日）',
      zh: '釜山出发 庆州一日游',
    },
    summary: {
      ko: '불국사, 황리단길 점심, 대릉원과 첨성대, 월정교, 동궁과 월지를 도는 부산 출발·부산 도착 코스',
      en: 'Bulguksa, lunch on Hwangridan-gil, Daereungwon and Cheomseongdae, Woljeonggyo Bridge and Donggung Palace, starting and ending in Busan',
      ja: '仏国寺、皇理団キルでのランチ、大陵苑と瞻星台、月精橋、東宮と月池を巡る釜山発着コース',
      zh: '佛国寺、皇理团街午餐、大陵苑与瞻星台、月精桥、东宫与月池，釜山出发并返回釜山',
    },
    description: {
      ko: '부산에 머무시는 분을 위한 경주 당일 코스입니다. 오전 9시에 부산 호텔에서 떠나 불국사를 보고, 한옥 골목 황리단길에서 점심을 드십니다. 오후에는 신라 왕들의 무덤이 모인 대릉원과 첨성대를 걷고, 월정교와 동궁과 월지를 들러 저녁 7시쯤 부산으로 돌아옵니다. 서울을 오가지 않아 경주에서 보내는 시간이 깁니다.',
      en: 'A day in Gyeongju for travelers staying in Busan. Leave your Busan hotel at 9 AM, visit Bulguksa Temple and have lunch among the hanok houses of Hwangridan-gil. In the afternoon, walk through the royal tombs of Daereungwon to Cheomseongdae Observatory, then see Woljeonggyo Bridge and Donggung Palace and Wolji Pond. You are back in Busan at about 7 PM. With no drive to Seoul, you have more time in Gyeongju.',
      ja: '釜山にご滞在の方のための慶州日帰りコースです。朝9時に釜山のホテルを出発して仏国寺を見学し、韓屋が並ぶ皇理団キルでランチ。午後は新羅の王たちが眠る大陵苑と瞻星台を歩き、月精橋、東宮と月池に立ち寄って19時ごろ釜山に戻ります。ソウルを往復しないので、慶州で過ごす時間が長くなります。',
      zh: '为住在釜山的旅客准备的庆州一日行程。上午9:00从釜山酒店出发，参观佛国寺，在韩屋小巷皇理团街用午餐。下午漫步新罗王陵大陵苑和瞻星台，再到月精桥、东宫与月池，约19:00回到釜山。无需往返首尔，在庆州的时间更充裕。',
    },
    priceFrom: 359, // fallback only — spec course_tour_prices.gyeongju-from-busan overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 10,
    startTime: '09:00',
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_첨성대_한국관광공사 김지호_r4H57a.jpg',
    images: [
      '/Type1_첨성대_한국관광공사 김지호_r4H57a.jpg',
      '/Type1_불국사_두드림_z0WAPa.jpg',
      '/Type1_과거와 현재의 공존_표길영_spB4IZ(1).jpg',
      '/Type1_대릉원(천마총)_한국관광공사, 엠엠피 김진규_651iea(1).jpg',
      '/hero-gyeongju.webp',
    ],
    tags: ['New', 'History'],
    highlights: [
      { icon: 'Church', text: { ko: '유네스코 세계유산 불국사', en: 'Bulguksa Temple, a UNESCO World Heritage site', ja: 'ユネスコ世界遺産の仏国寺', zh: '联合国教科文组织世界遗产佛国寺' } },
      { icon: 'Landmark', text: { ko: '대릉원의 왕릉과 첨성대', en: 'Royal tombs of Daereungwon and Cheomseongdae Observatory', ja: '大陵苑の王陵と瞻星台', zh: '大陵苑王陵与瞻星台' } },
      { icon: 'Star', text: { ko: '월정교, 동궁과 월지', en: 'Woljeonggyo Bridge, Donggung Palace and Wolji Pond', ja: '月精橋、東宮と月池', zh: '月精桥、东宫与月池' } },
      { icon: 'Shield', text: { ko: '부산 호텔에서 타고 부산으로 돌아옴, 톨비 포함', en: 'Pickup and return in Busan, tolls included', ja: '釜山のホテルから釜山へ戻る、通行料込み', zh: '釜山酒店接送，含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 9시에 부산 시내 호텔 로비에서 만나 출발합니다. 저녁 7시쯤 같은 곳으로 모셔다 드립니다. 서울이 아니라 부산에서 출발하는 투어입니다.',
        en: 'We meet in the lobby of your Busan hotel and leave at 9 AM. We bring you back to the same place at about 7 PM. This tour starts in Busan, not in Seoul.',
        ja: '朝9時に釜山市内のホテルのロビーでお会いして出発します。19時ごろ同じ場所までお送りします。ソウルではなく釜山発のツアーです。',
        zh: '上午9:00在釜山市内酒店大堂会合出发，约19:00送您回到同一地点。本行程从釜山出发，不是从首尔出发。',
      },
    },
    what_to_bring: {
      ko: '걷기 편한 신발. 유적지는 대부분 야외입니다. 여름에는 모자와 물, 겨울에는 따뜻한 겉옷을 챙겨 주세요.',
      en: 'Comfortable walking shoes. Most of the sights are outdoors, so bring a hat and water in summer and a warm coat in winter.',
      ja: '歩きやすい靴。見どころのほとんどが屋外です。夏は帽子と飲み物、冬は暖かい上着をお持ちください。',
      zh: '适合步行的鞋子。景点大多在户外，夏天请带帽子和水，冬天请穿保暖外套。',
    },
    important_info: {
      ko: '동궁과 월지에는 오후 4시 40분쯤 도착합니다. 해가 일찍 지는 11월 말부터 1월 초에는 떠나기 전에 불이 켜진 모습을 볼 수 있고, 다른 계절에는 낮 모습을 봅니다. 기사는 운전을 맡고, 관광지 안에서 설명하지 않습니다. 자격증이 있는 가이드는 추가로 신청하실 수 있습니다.',
      en: 'We reach Donggung Palace at about 4:40 PM. From late November to early January the sun sets early enough to see it lit up before we leave; in other seasons you see it in daylight. Your driver does the driving and does not guide inside the sights. A licensed guide can be added.',
      ja: '東宮と月池には16時40分ごろ到着します。日が早く沈む11月末から1月初めは、出発前にライトアップが見られます。ほかの季節は昼の景色になります。ドライバーは運転を担当し、観光地内でのガイドは行いません。有資格ガイドは追加でお申し込みいただけます。',
      zh: '约16:40到达东宫与月池。11月底至1月初日落较早，离开前可看到亮灯后的景色；其他季节看到的是白天的景色。司机负责驾驶，不在景点内讲解。如需持证导游，可另行加订。',
    },
    faqs: [
      { id: 'seokguram', order: 1,
        question: { ko: '석굴암도 가나요?', en: 'Does the tour include Seokguram Grotto?', ja: '石窟庵にも行きますか？', zh: '会去石窟庵吗？' },
        answer: { ko: '이 일정에는 없습니다. 가고 싶으시면 예약하실 때 메모에 적어 주세요. 다른 곳의 시간을 줄여 맞출 수 있는지 알려 드리겠습니다.', en: 'It is not on this schedule. If you would like to go, write it in the notes when you book and we will tell you whether we can fit it in by shortening another stop.', ja: 'この日程には含まれません。ご希望の場合は、ご予約時にメモにお書きください。ほかの場所の時間を短くして入れられるかお知らせします。', zh: '本行程不包含。如想前往，请在预订时写在备注中，我们会告诉您能否缩短其他景点的时间来安排。' } },
    ],
  },
  {
    id: 'tour-suwon-folk-village',
    slug: 'suwon-folk-village-day-tour',
    region: 'Suwon',
    title: {
      ko: '수원화성·한국민속촌 투어 (1일)',
      en: 'Suwon Hwaseong & Korean Folk Village Tour',
      ja: '水原華城・韓国民俗村 ツアー（1日）',
      zh: '水原华城·韩国民俗村一日游',
    },
    summary: {
      ko: '한국민속촌, 화성행궁과 수원화성, 스타필드 수원 별마당도서관을 천천히 도는 서울 근교 코스',
      en: 'Korean Folk Village, Hwaseong Haenggung Palace with the Suwon fortress wall, and the Starfield Library in Suwon, an easy day close to Seoul',
      ja: '韓国民俗村、華城行宮と水原華城、スターフィールド水原のピョルマダン図書館をゆっくり巡るソウル近郊コース',
      zh: '韩国民俗村、华城行宫与水原华城、水原Starfield星空图书馆，首尔近郊的轻松一日行程',
    },
    description: {
      ko: '차를 오래 타지 않는 서울 근교 코스입니다. 한국민속촌에서 옛집과 장터를 보고 점심을 드신 뒤, 정조가 머물던 화성행궁과 유네스코 세계유산 수원화성을 걷습니다. 마지막으로 천장까지 책이 쌓인 스타필드 수원의 별마당도서관에 들러 저녁 6시쯤 서울로 돌아옵니다. 어린이나 부모님과 함께 오시기 좋습니다.',
      en: 'An easy day close to Seoul without long drives. See traditional houses and the market street at the Korean Folk Village and have lunch there, then walk around Hwaseong Haenggung, the palace where King Jeongjo stayed, and the UNESCO-listed walls of Suwon Hwaseong. The last stop is the Starfield Library in Suwon, with bookshelves that rise several floors. You are back in Seoul at about 6 PM. It suits families with children or older parents.',
      ja: '長く車に乗らないソウル近郊コースです。韓国民俗村で昔の家や市場通りを見てランチをとり、正祖が滞在した華城行宮とユネスコ世界遺産の水原華城を歩きます。最後に、何階分もの高さに本が並ぶスターフィールド水原のピョルマダン図書館に立ち寄り、18時ごろソウルに戻ります。お子さまやご両親とのご旅行にも向いています。',
      zh: '无需长时间乘车的首尔近郊行程。先在韩国民俗村参观传统房屋和集市并用午餐，再漫步正祖曾居住的华城行宫和联合国教科文组织世界遗产水原华城。最后到水原Starfield，欣赏数层楼高书墙的星空图书馆，约18:00回到首尔。适合带孩子或陪父母同行。',
    },
    priceFrom: 299, // fallback only — spec course_tour_prices.suwon-folk-village overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 9,
    startTime: '09:00',
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_방화수류정의 여름_최형욱_3415042.webp',
    images: [
      '/Type1_방화수류정의 여름_최형욱_3415042.webp',
      '/Type1_한국민속촌 한국식 정원_한국관광공사 김지호_1569386.webp',
      '/Type1_화성행궁_박아름_3553579.webp',
    ],
    tags: ['New', 'History'],
    highlights: [
      { icon: 'Home', text: { ko: '한국민속촌 3시간, 장터에서 점심', en: 'Three hours at the Korean Folk Village, with lunch at its market street', ja: '韓国民俗村で3時間、市場通りでランチ', zh: '韩国民俗村停留3小时，在集市用午餐' } },
      { icon: 'Landmark', text: { ko: '화성행궁과 유네스코 세계유산 수원화성', en: 'Hwaseong Haenggung Palace and the UNESCO-listed Suwon Hwaseong', ja: '華城行宮とユネスコ世界遺産の水原華城', zh: '华城行宫与联合国教科文组织世界遗产水原华城' } },
      { icon: 'BookOpen', text: { ko: '스타필드 수원 별마당도서관', en: 'Starfield Library in Suwon', ja: 'スターフィールド水原のピョルマダン図書館', zh: '水原Starfield星空图书馆' } },
      { icon: 'Shield', text: { ko: '서울에서 1시간 안팎, 톨비 포함', en: 'About one hour from Seoul, tolls included', ja: 'ソウルから約1時間、通行料込み', zh: '距首尔约1小时车程，含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 9시에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 6시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 9 AM. We bring you back to the same place at about 6 PM, depending on traffic.',
        ja: '朝9時にソウル市内のホテルのロビーでお会いして出発します。18時ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午9:00在首尔市内酒店大堂会合出发，约18:00送您回到同一地点。到达时间视路况而定。',
      },
    },
    what_to_bring: {
      ko: '걷기 편한 신발. 민속촌과 성곽은 야외라서 날씨에 맞는 겉옷이 필요합니다.',
      en: 'Comfortable walking shoes. The Folk Village and the fortress wall are outdoors, so dress for the weather.',
      ja: '歩きやすい靴。民俗村と城壁は屋外なので、天気に合った上着をお持ちください。',
      zh: '适合步行的鞋子。民俗村和城墙都在户外，请根据天气准备外套。',
    },
    important_info: {
      ko: '민속촌 공연은 날짜와 날씨에 따라 시간이 바뀌거나 쉽니다. 수원화성은 성벽 전체를 돌지 않고 행궁 가까운 구간을 걷습니다. 기사는 운전을 맡고, 관광지 안에서 설명하지 않습니다. 자격증이 있는 가이드는 추가로 신청하실 수 있습니다.',
      en: 'Folk Village shows change or are cancelled depending on the date and the weather. At Suwon Hwaseong you walk the part of the wall near the palace, not the whole circuit. Your driver does the driving and does not guide inside the sights. A licensed guide can be added.',
      ja: '民俗村の公演は日付や天気により時間が変わったり中止になることがあります。水原華城は城壁を一周せず、行宮に近い区間を歩きます。ドライバーは運転を担当し、観光地内でのガイドは行いません。有資格ガイドは追加でお申し込みいただけます。',
      zh: '民俗村的演出会因日期和天气调整时间或取消。水原华城只走靠近行宫的一段城墙，不走完整圈。司机负责驾驶，不在景点内讲解。如需持证导游，可另行加订。',
    },
    faqs: [
      { id: 'folk-ticket', order: 1,
        question: { ko: '입장권은 얼마인가요?', en: 'How much are the entry tickets?', ja: '入場料はいくらですか？', zh: '门票多少钱？' },
        answer: { ko: '한국민속촌은 외국인 할인 요금 22,000원(여권이나 외국인등록증 필요, 2026년까지로 안내)이고 2027년 외국인 요금은 아직 안내가 없습니다. 할인이 없으면 평일 37,000원, 주말 39,000원입니다. 화성행궁은 어른 2,000원입니다. 현장에서 직접 사시면 됩니다. 별마당도서관은 무료입니다.', en: 'The Korean Folk Village has a ₩22,000 price for foreign visitors (bring your passport or Korean residence card), announced through 2026. The 2027 price is not announced yet. Without the discount it is ₩37,000 on weekdays and ₩39,000 on weekends. Hwaseong Haenggung is ₩2,000 for adults. You buy them there. The Starfield Library is free.', ja: '韓国民俗村の外国人割引料金は22,000ウォン（パスポートまたは外国人登録証が必要、2026年までの案内）です。2027年の外国人料金はまだ発表がなく、割引がない場合は平日37,000ウォン、週末39,000ウォンです。華城行宮は大人2,000ウォンです。現地でご購入ください。ピョルマダン図書館は無料です。', zh: '韩国民俗村外国游客优惠价为22,000韩元（需出示护照或外国人登录证，公布至2026年）。2027年外国游客票价尚未公布，若无优惠则平日37,000韩元、周末39,000韩元。华城行宫成人2,000韩元。请在现场购买。星空图书馆免费。' } },
    ],
  },
  {
    id: 'tour-winter-snow',
    slug: 'winter-snow-starlight-garden-tour',
    region: 'Gapyeong',
    title: {
      ko: '겨울 눈썰매·별빛정원 투어 (1일)',
      en: 'Winter Snow Park & Starlight Garden Tour',
      ja: '冬の雪遊び・星明かり庭園ツアー（1日）',
      zh: '冬季玩雪·星光庭园一日游',
    },
    summary: {
      ko: '비발디파크 스노위랜드에서 눈썰매를 타고, 불이 켜진 아침고요수목원을 걷는 겨울 코스. 2027년 2월 14일까지',
      en: 'Snow sledding at Vivaldi Park Snowyland, then an evening walk through the lights at the Garden of Morning Calm. Runs until February 14, 2027',
      ja: 'ビバルディパークのスノーウィーランドで雪そりを楽しみ、光が灯る朝静樹木園を歩く冬限定コース。2027年2月14日まで',
      zh: '在维瓦尔第公园Snowyland玩雪橇，傍晚漫步亮灯的晨静树木园。冬季限定，至2027年2月14日',
    },
    description: {
      ko: '스키를 못 타도 즐길 수 있는 겨울 코스입니다. 오전 10시에 서울 호텔에서 떠나 홍천 비발디파크 스노위랜드에서 네 시간 머물며 눈썰매와 눈놀이를 즐기고, 그 사이에 점심도 드십니다. 오후 5시쯤 불이 켜지는 가평 아침고요수목원의 별빛정원을 걷고, 저녁 8시쯤 서울로 돌아옵니다. 눈을 처음 보는 가족에게 잘 맞습니다.',
      en: 'A winter day you can enjoy without skiing. Leave your Seoul hotel at 10 AM and stay four hours at Vivaldi Park Snowyland in Hongcheon for sledding and snow play, with your lunch break within that time. At about 5 PM the lights come on at the Garden of Morning Calm in Gapyeong, and you walk through its light festival before returning to Seoul at about 8 PM. A good choice for families seeing snow for the first time.',
      ja: 'スキーができなくても楽しめる冬のコースです。朝10時にソウルのホテルを出発し、洪川のビバルディパーク・スノーウィーランドに4時間滞在して雪そりと雪遊びを楽しみます（昼食の時間を含みます）。17時ごろ明かりが灯る加平の朝静樹木園でライトアップの中を歩き、20時ごろソウルに戻ります。初めて雪を見るご家族にもぴったりです。',
      zh: '不会滑雪也能尽兴的冬季行程。上午10:00从首尔酒店出发，在洪川维瓦尔第公园Snowyland停留四小时，玩雪橇和雪地游戏（含午餐时间）。约17:00，加平晨静树木园亮灯，漫步灯光庭园后约20:00回到首尔。很适合第一次看雪的家庭。',
    },
    priceFrom: 309, // fallback only — spec course_tour_prices.winter-snow overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 10,
    startTime: '10:00',
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '', // 맞는 진짜 사진이 없어 사진 없이 둔다(운영자 2026-12-23). 사진이 오면 images 첫 장과 같이 넣는다.
    images: [],
    tags: ['New', 'Nature'],
    highlights: [
      { icon: 'Snowflake', text: { ko: '스노위랜드에서 눈썰매와 눈놀이 (점심시간 포함, 4시간 머묾)', en: 'Sledding and snow play at Snowyland (a four-hour stop, lunch break included)', ja: 'スノーウィーランドで雪そりと雪遊び（昼食の時間を含めて4時間滞在）', zh: '在Snowyland玩雪橇和雪地游戏（含午餐时间，停留4小时）' } },
      { icon: 'Star', text: { ko: '불이 켜진 아침고요수목원 별빛정원', en: 'Light festival at the Garden of Morning Calm', ja: '朝静樹木園のライトアップ', zh: '晨静树木园灯光庭园' } },
      { icon: 'Calendar', text: { ko: '겨울에만 운영: 2027년 2월 14일까지', en: 'Winter only: until February 14, 2027', ja: '冬限定：2027年2月14日まで', zh: '仅限冬季：至2027年2月14日' } },
      { icon: 'Shield', text: { ko: '서울 호텔에서 타고 서울로 돌아옴, 톨비 포함', en: 'Pickup and return in Seoul, tolls included', ja: 'ソウルのホテルから往復、通行料込み', zh: '首尔酒店接送，含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 10시에 서울 시내 호텔 로비에서 만나 출발합니다. 저녁 8시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 10 AM. We bring you back to the same place at about 8 PM, depending on traffic.',
        ja: '朝10時にソウル市内のホテルのロビーでお会いして出発します。20時ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午10:00在首尔市内酒店大堂会合出发，约20:00送您回到同一地点。到达时间视路况而定。',
      },
    },
    what_to_bring: {
      ko: '방수 장갑, 두꺼운 양말, 갈아입을 양말, 따뜻한 겉옷. 눈에서 놀면 옷이 젖습니다.',
      en: 'Waterproof gloves, thick socks, a spare pair of socks and a warm coat. Clothes get wet in the snow.',
      ja: '防水手袋、厚手の靴下と替えの靴下、暖かい上着。雪で遊ぶと服がぬれます。',
      zh: '防水手套、厚袜子和一双备用袜子、保暖外套。在雪地里玩衣服会湿。',
    },
    important_info: {
      ko: '눈 상태와 날씨에 따라 스노위랜드가 일부 시설을 닫거나 시즌을 일찍 끝낼 수 있습니다. 그러면 투어 전에 알려 드립니다. 큰눈이 온 날은 이동 시간이 길어질 수 있습니다. 기사는 운전을 맡고, 관광지 안에서 설명하지 않습니다. 자격증이 있는 가이드는 추가로 신청하실 수 있습니다.',
      en: 'Depending on the snow and the weather, Snowyland may close some areas or end its season early. If that happens we tell you before the tour. After heavy snow the drive can take longer. Your driver does the driving and does not guide inside the sights. A licensed guide can be added.',
      ja: '雪の状態や天気により、スノーウィーランドが一部の施設を閉めたり、シーズンを早く終えることがあります。その場合はツアー前にお知らせします。大雪の日は移動時間が長くなることがあります。ドライバーは運転を担当し、観光地内でのガイドは行いません。有資格ガイドは追加でお申し込みいただけます。',
      zh: '视雪况和天气，Snowyland可能关闭部分设施或提前结束季节。如有这种情况，我们会在行程前通知您。大雪天车程可能变长。司机负责驾驶，不在景点内讲解。如需持证导游，可另行加订。',
    },
    faqs: [
      { id: 'snow-ticket', order: 1,
        question: { ko: '입장권은 얼마인가요?', en: 'How much are the entry tickets?', ja: '入場料はいくらですか？', zh: '门票多少钱？' },
        answer: { ko: '스노위랜드는 주중 43,000원, 주말과 공휴일 48,000원, 아침고요수목원은 어른 11,000원입니다(2026년 12월 기준). 현장에서 사시면 됩니다.', en: 'Snowyland is ₩43,000 on weekdays and ₩48,000 on weekends and holidays, and the Garden of Morning Calm is ₩11,000 for adults (December 2026). You can buy them there.', ja: 'スノーウィーランドは平日43,000ウォン、週末・祝日48,000ウォン、朝静樹木園は大人11,000ウォンです（2026年12月時点）。現地で購入できます。', zh: 'Snowyland平日43,000韩元、周末及节假日48,000韩元，晨静树木园成人11,000韩元（2026年12月）。可在现场购买。' } },
      { id: 'snow-kids', order: 2,
        question: { ko: '아이도 탈 수 있나요?', en: 'Can young children join in?', ja: '小さな子どもも遊べますか？', zh: '小朋友可以玩吗？' },
        answer: { ko: '키가 110cm보다 작으면 튜브 썰매 같은 일부 썰매를 탈 수 없습니다. 24개월이 안 된 아기는 놀이 시설을 이용할 수 없습니다.', en: 'Children under 110 cm cannot use some rides, such as tube sledding, and babies under 24 months cannot use the rides.', ja: '身長110cm未満のお子さまは、チューブそりなど一部のそりに乗れません。24か月未満の赤ちゃんは遊具を利用できません。', zh: '身高不足110厘米的儿童不能玩雪圈等部分项目，未满24个月的婴儿不能使用游乐设施。' } },
      { id: 'ski', order: 3,
        question: { ko: '스키도 탈 수 있나요?', en: 'Can we ski on this tour?', ja: 'スキーもできますか？', zh: '可以滑雪吗？' },
        answer: { ko: '이 코스는 눈썰매와 눈놀이만 합니다. 스키를 타고 싶으시면 메시지로 알려 주세요.', en: 'This tour is for sledding and snow play only. If you want to ski, send us a message.', ja: 'このコースは雪そりと雪遊びのみです。スキーをご希望の場合はメッセージでお知らせください。', zh: '本行程只有雪橇和雪地游戏。如想滑雪，请给我们留言。' } },
    ],
  },
  // 2026-12-28 운영자: 마장호수 8시간 코스, 차 1대.
  {
    id: 'tour-majang-lake',
    slug: 'majang-lake-north-korea-view-tour',
    region: 'DMZ', // 분류 이름 = DMZ·파주(파주 지역 페이지와 비슷한 투어에 함께 나온다)
    title: {
      ko: '마장호수 출렁다리·오두산 투어 (1일)',
      en: 'Majang Lake Bridge & North Korea View Tour',
      ja: '馬場湖吊り橋・烏頭山 ツアー（1日）',
      zh: '马场湖吊桥·乌头山一日游',
    },
    summary: {
      ko: '마장호수 출렁다리를 건너고, 오두산에서 강 건너 북한을 보고, 파주 프리미엄 아울렛에서 쇼핑하는 8시간 코스',
      en: 'Cross the Majang Lake suspension bridge, look into North Korea from Odusan Observatory, and shop at Paju Premium Outlets, all in 8 hours',
      ja: '馬場湖の吊り橋を渡り、烏頭山から川の向こうの北朝鮮を望み、坡州プレミアムアウトレットで買い物をする8時間コース',
      zh: '走过马场湖吊桥，在乌头山隔江眺望朝鲜，再到坡州名牌折扣购物中心购物的8小时行程',
    },
    description: {
      ko: '서울에서 가까운 파주를 여유 있게 도는 코스입니다. 아침에 마장호수에서 길이 220m 출렁다리를 건너고 호숫가를 걷습니다. 오두산 통일전망대에서는 한강과 임진강이 만나는 곳 너머로 북한 땅이 보입니다. 통일동산에서 점심을 드시고 파주 프리미엄 아울렛에서 쇼핑한 뒤 오후 5시쯤 서울로 돌아옵니다. DMZ 안에는 들어가지 않아 보안서약서를 쓰지 않습니다.',
      en: 'An easy day in Paju, close to Seoul. In the morning you cross the 220-metre suspension bridge at Majang Lake and walk by the water. From Odusan Unification Observatory you look over the meeting point of the Han and Imjin rivers into North Korea. Have lunch at Tongil Dongsan, shop at Paju Premium Outlets, and be back in Seoul at about 5 PM. The tour does not enter the DMZ, so there is no security form to sign.',
      ja: 'ソウルから近い坡州をゆったり巡るコースです。朝は馬場湖で長さ220mの吊り橋を渡り、湖のほとりを歩きます。烏頭山統一展望台からは、漢江と臨津江が合流する場所の向こうに北朝鮮が見えます。統一東山で昼食をとり、坡州プレミアムアウトレットで買い物をして、17時ごろソウルに戻ります。DMZには入らないため、保安誓約書は必要ありません。',
      zh: '在离首尔不远的坡州轻松游玩一天。上午走过马场湖220米长的吊桥，在湖边散步。在乌头山统一展望台，可越过汉江与临津江的交汇处眺望朝鲜。在统一东山用午餐，到坡州名牌折扣购物中心购物，约17:00回到首尔。行程不进入DMZ，因此无需填写安全保证书。',
    },
    priceFrom: 299, // fallback only — spec course_tour_prices.majang-lake overrides
    currency: 'USD',
    durationDays: 1,
    durationHours: 8,
    startTime: '09:00',
    vehicleType: 'Staria',
    maxPax: 7,
    thumbnail: '/Type1_마장호수 출렁다리_황성훈_3332708.webp', // 한국관광공사 공공누리 1유형, 운영자가 고름(2026-12-28). 근거 = docs/TOUR-STOP-PHOTO-KOGL.md
    images: [
      '/Type1_마장호수 출렁다리_황성훈_3332708.webp',
    ],
    tags: ['New', 'Nature'],
    highlights: [
      { icon: 'CalendarX', text: closedDayNote('charter_majang') as I18nString },
      { icon: 'Mountain', text: { ko: '길이 220m 마장호수 출렁다리 (무료)', en: 'The 220-metre Majang Lake Suspension Bridge (free)', ja: '長さ220mの馬場湖吊り橋（無料）', zh: '220米长的马场湖吊桥（免费）' } },
      { icon: 'Flag', text: { ko: '오두산 통일전망대에서 북한 바라보기 (무료)', en: 'View into North Korea from Odusan Observatory (free)', ja: '烏頭山統一展望台から北朝鮮を望む（無料）', zh: '在乌头山统一展望台眺望朝鲜（免费）' } },
      { icon: 'ShoppingBag', text: { ko: '파주 프리미엄 아울렛 쇼핑 80분', en: '80 minutes at Paju Premium Outlets', ja: '坡州プレミアムアウトレットで80分の買い物', zh: '坡州名牌折扣购物中心购物80分钟' } },
      { icon: 'Shield', text: { ko: '서울 호텔에서 타고 서울로 돌아옴, 톨비 포함', en: 'Pickup and return in Seoul, tolls included', ja: 'ソウルのホテルから往復、通行料込み', zh: '首尔酒店接送，含过路费' } },
    ],
    meeting_point: {
      kind: 'hotel_pickup',
      instructions: {
        ko: '오전 9시에 서울 시내 호텔 로비에서 만나 출발합니다. 오후 5시쯤 같은 곳으로 모셔다 드립니다. 도착 시각은 도로 사정에 따라 달라집니다.',
        en: 'We meet in the lobby of your Seoul hotel and leave at 9 AM. We bring you back to the same place at about 5 PM, depending on traffic.',
        ja: '朝9時にソウル市内のホテルのロビーでお会いして出発します。17時ごろ同じ場所までお送りします。到着時刻は道路状況により変わります。',
        zh: '上午9:00在首尔市内酒店大堂会合出发，约17:00送您回到同一地点。到达时间视路况而定。',
      },
    },
    what_to_bring: {
      ko: '걷기 편한 신발과 바람을 막는 겉옷. 아울렛에서 세금 환급을 받으시려면 여권이 필요합니다.',
      en: 'Comfortable walking shoes and a windproof jacket. Bring your passport if you would like a tax refund at the outlets.',
      ja: '歩きやすい靴と風を防ぐ上着。アウトレットで免税の払い戻しを受けるにはパスポートが必要です。',
      zh: '适合步行的鞋子和防风外套。如需在购物中心办理退税，请携带护照。',
    },
    important_info: {
      ko: '출렁다리는 바람이 세거나 길이 얼면 닫힐 수 있습니다. 그때는 호숫가를 걷고, 남는 시간은 다른 곳에서 더 머뭅니다. 북한이 보이는 정도는 날씨에 따라 다릅니다. 휠체어로는 다리를 건너기 어려울 수 있습니다. 기사는 운전을 맡고, 관광지 안에서 설명하지 않습니다. 자격증이 있는 가이드는 추가로 신청하실 수 있습니다.',
      en: 'The bridge can close in strong wind or ice. If it does, you walk along the lake and use the spare time at the other stops. How much of North Korea you can see depends on the weather. The bridge may be difficult with a wheelchair. Your driver does the driving and does not guide inside the sights. A licensed guide can be added.',
      ja: '吊り橋は強風や凍結で閉まることがあります。その場合は湖のほとりを歩き、余った時間はほかの場所で過ごします。北朝鮮の見え方は天気により変わります。車いすでは橋を渡りにくい場合があります。ドライバーは運転を担当し、観光地内でのガイドは行いません。有資格ガイドは追加でお申し込みいただけます。',
      zh: '遇强风或结冰，吊桥可能关闭。届时改为在湖边散步，多出的时间用于其他景点。能否看清朝鲜取决于天气。乘轮椅过桥可能不便。司机负责驾驶，不在景点内讲解。如需持证导游，可另行加订。',
    },
    faqs: [
      { id: 'majang-dmz', order: 1,
        question: { ko: 'DMZ 투어와 무엇이 다른가요?', en: 'How is this different from the DMZ tour?', ja: 'DMZツアーとは何が違いますか？', zh: '和DMZ行程有什么不同？' },
        answer: { ko: 'DMZ·파주 투어는 임진각에서 곤돌라를 타고 민통선 안으로 들어갑니다. 이 투어는 곤돌라 대신 마장호수 출렁다리에 가고, 북한은 오두산에서 봅니다. 1시간 짧고 곤돌라 표를 따로 사지 않습니다.', en: 'The DMZ & Paju tour takes the gondola from Imjingak into the Civilian Control Zone. This tour goes to the Majang Lake bridge instead, and you see North Korea from Odusan. It is one hour shorter and there is no gondola ticket to buy.', ja: 'DMZ・坡州ツアーは臨津閣からゴンドラで民間人統制区域に入ります。このツアーはゴンドラの代わりに馬場湖の吊り橋へ行き、北朝鮮は烏頭山から眺めます。1時間短く、ゴンドラの乗車券も必要ありません。', zh: 'DMZ坡州行程从临津阁乘缆车进入民间人统制区。本行程改去马场湖吊桥，在乌头山眺望朝鲜。时间短1小时，也无需购买缆车票。' } },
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
  'tour-seoraksan-sokcho': { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-gyeongju-busan': { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-suwon-folk-village': { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-winter-snow': { driverLanguages: ['en', 'ja', 'zh'] },
  'tour-majang-lake': { driverLanguages: ['en', 'ja', 'zh'] },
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
      description: { ko: '차가 다니지 않는 잠수교를 걸으며 한강을 봅니다. 4~8월 맑은 날에는 강 너머로 해가 지고, 3월 중순~10월에는 저녁 7시 30분 반포대교 달빛무지개분수를 봅니다. 분수가 쉬는 11월~3월 초에는 세빛섬 카페에서 몸을 녹입니다.', en: 'Walk on car-free Jamsu Bridge along the Han River. On clear days from April to August the sun sets over the water, and from mid-March to October you can see the 7:30 PM Banpo Bridge Rainbow Fountain show. From November to early March, when the fountain is off, we warm up at a café on Some Sevit.', ja: '車が通らない潜水橋を歩きながら漢江を眺めます。4〜8月の晴れた日は川の向こうに夕日が沈み、3月中旬〜10月は19時30分の盤浦大橋の月光虹噴水を楽しめます。噴水が休みの11月〜3月上旬はセビッソムのカフェで温まります。', zh: '在不通车的潜水桥上漫步，欣赏汉江。4–8月晴天可看江上日落，3月中旬至10月可看19:30的盘浦大桥月光彩虹喷泉。11月至3月上旬喷泉停运，改在汉江上的Some Sevit咖啡馆取暖。' },
      entry_fee_krw: 0,
      tip: { ko: '분수 기간은 2026년 기준이라 해마다 달라질 수 있고, 비나 센 바람에는 쉽니다. 저녁은 8시 10분쯤이라 카페에서 간단히 드셔도 좋습니다. 카페 음료는 각자 내고, 카페가 쉬는 날은 강변을 짧게 걷고 저녁을 조금 일찍 먹습니다. 2027년 5~8월 중 포장공사로 다리를 못 걷는 동안에는 강변을 걷습니다.', en: 'Fountain dates follow the 2026 season and can change each year; it stops in rain or strong wind. Dinner is around 8:10 PM, so a snack at the café is a good idea. Café orders are not included; on days the café is closed, we keep the walk short and have dinner a little earlier. While the bridge is closed for paving during May–August 2027, we walk along the riverside.', ja: '噴水の期間は2026年のもので、年により変わることがあります。雨や強風の日は休みます。夕食は20時10分ごろなので、カフェで軽く召し上がるのもおすすめです。カフェの代金は各自。カフェが休みの日は散歩を短めにして、夕食を少し早めます。2027年5〜8月の舗装工事で橋を歩けない間は、川沿いを歩きます。', zh: '喷泉日期以2026年为准，每年可能不同；遇雨或大风停演。晚餐约在20:10，可先在咖啡馆吃点东西。咖啡馆消费自付；咖啡馆休息时，缩短散步，晚餐稍微提前。2027年5–8月铺路施工、桥面封闭期间，改为沿江漫步。' },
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
    { time: '14:00', name: { ko: '만천하스카이워크', en: 'Mancheonha Skywalk', ja: '満天下スカイウォーク', zh: '满天下天空步道' }, stay_min: 75, photo: '/Type1_만천하스카이워크_한국관광공사 김지호_dAeuea(1).jpg',
    lat: 36.9776, lng: 128.3372,
      description: { ko: '지상 80m 강화유리 전망대. 단양강 360° 풍경, 짚라인 옵션.', en: '80m-high glass-floor observatory with 360° view; zipline optional.', ja: '地上80mのガラス展望台。360°ビュー、ジップラインも。', zh: '80米高玻璃观景台，360°景观，可选高空滑索。' },
      entry_fee_krw: 4000, tip: { ko: '짚라인 ₩42,000 별도. 고소공포증 주의.', en: 'Zipline ₩42,000 extra. Not for fear of heights.', ja: 'ジップライン₩42,000別途。高所恐怖症は注意。', zh: '高空滑索₩42,000另付。恐高慎入。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 9 } },
    { time: '15:45', name: { ko: '고수동굴', en: 'Gosu Cave', ja: '古藪洞窟', zh: '古薮洞窟' }, stay_min: 75, photo: '/Type1_고수동굴_우창민_OKkx36(1).jpg',
    lat: 36.98833, lng: 128.38139,
      description: { ko: '천연기념물 석회동굴. 1.7km 코스, 종유석·석순 장관.', en: 'Natural monument limestone cave. 1.7km course of stalactites/stalagmites.', ja: '天然記念物の石灰洞窟。1.7kmコース、鍾乳石が見事。', zh: '国家级石灰岩洞窟，1.7km路线，钟乳石壮观。' },
      entry_fee_krw: 11000, tip: { ko: '동굴 내 일정 온도 15°C. 미끄러우니 운동화.', en: 'Cave is 15°C year-round; wear sneakers (slippery).', ja: '洞内15°C一定。滑るのでスニーカー必須。', zh: '洞内常年15°C，路面湿滑请穿运动鞋。' },
      transit_from_prev: { method: 'car', minutes: 18, distance_km: 11 } },
  ],

  'tour-ganghwa': [
    { time: '10:30', name: { ko: '전등사', en: 'Jeondeungsa Temple', ja: '伝燈寺', zh: '传灯寺' }, stay_min: 75,
    lat: 37.63194, lng: 126.48444,
      description: { ko: '천년 고찰. 산성 안의 사찰로 단군 유적과 이어진다.', en: 'Millennium-old temple within Samrangseong Fortress, tied to Dangun lore.', ja: '1000年の古刹。三郎城内、檀君伝説と関連。', zh: '千年古刹，位于三郎城内，与檀君传说相连。' },
      entry_fee_krw: 0, tip: { ko: '사찰 입장 시 모자 벗기. 사진 촬영 일부 제한.', en: 'Remove hats inside; photography limited in some halls.', ja: '入場時帽子を脱ぐ。一部撮影制限。', zh: '入殿请脱帽，部分殿堂禁拍照。' } },
    { time: '12:15', name: { ko: '점심 — 강화 인삼한정식', en: 'Lunch — Ganghwa Ginseng Set', ja: 'ランチ — 江華人参定食', zh: '午餐 — 江华人参定食' }, stay_min: 75,
    lat: 37.6483, lng: 126.5075,
      description: { ko: '강화 인삼 명물. 인삼 닭백숙·전·튀김 코스.', en: "Ganghwa's signature ginseng course — chicken stew, pancake, fried set.", ja: '江華人参の定食。鶏湯、チヂミ、揚物コース。', zh: '江华人参定食。人参鸡汤、煎饼、炸物。' },
      entry_fee_krw: 0, tip: { ko: '1인 ₩25,000~35,000. 동원아트홀 인근 권장.', en: '₩25-35k pp. Restaurants near Dongwon Art Hall recommended.', ja: '1人₩25,000~35,000。Dongwon Art Hall周辺推奨。', zh: '人均₩25-35k。推荐Dongwon艺术厅附近。' },
      transit_from_prev: { method: 'car', minutes: 12, distance_km: 8 } },
    { time: '14:00', name: { ko: '광성보', en: 'Gwangseongbo Fortress', ja: '広城堡', zh: '广城堡' }, stay_min: 60,
    lat: 37.66393, lng: 126.52784,
      description: { ko: '신미양요 격전지 해안 요새. 바다와 어우러진 사적지.', en: 'Coastal fortress of the 1871 US-Korea Battle. Sea-side historic site.', ja: '辛未洋擾の戦跡。海辺の史跡。', zh: '辛未洋扰激战地，海边古迹。' },
      entry_fee_krw: 1500, tip: { ko: '느린 산책 코스. 운동화 권장.', en: 'Easy walking course; sneakers recommended.', ja: 'ゆっくり散策コース。運動靴推奨。', zh: '慢步路线，建议运动鞋。' },
      transit_from_prev: { method: 'car', minutes: 18, distance_km: 12 } },
    { time: '15:30', name: { ko: '동막해변', en: 'Dongmak Beach', ja: '東幕海辺', zh: '东幕海边' }, stay_min: 60,
    lat: 37.59213, lng: 126.459,
      description: { ko: '서해 갯벌 해변. 조개 캐기·갯벌 체험 가능.', en: 'West Sea mudflat beach; clam digging available.', ja: '西海の干潟ビーチ。潮干狩り体験可能。', zh: '西海滩涂海滩，可挖蛤。' },
      entry_fee_krw: 0, tip: { ko: '물때표 미리 확인. 갯벌 들어갈 시 장화 대여.', en: 'Check tide chart; rent boots before entering mudflats.', ja: '潮見表確認。長靴レンタル可能。', zh: '请查潮汐时间，下滩前租雨鞋。' },
      transit_from_prev: { method: 'car', minutes: 15, distance_km: 10 } },
  ],

  // 운영자 코스(2026-12-23). 시각은 09:00 서울 출발 기준이고 카카오맵 길찾기로 쟀다: 명동→임진각 69분, 임진각→오두산 21분, 오두산→아울렛 7분, 아울렛→명동 54분.
  //   낮 교통을 보고 갈 때 10분, 올 때 25분쯤 여유를 뒀다. 서울 도착은 18:00쯤이다.
  // 사실 확인 2026-12-23 — 곤돌라: dmzgondola.com(09:00~18:00, 일반 캐빈 어른 12,000·어린이 10,000, 보안서약서·신분증), 여권: VisitKorea.
  //   오두산: 국립평화통일민주교육원·VisitKorea(월요일 휴관, 2024-01-01부터 무료). 아울렛: 신세계사이먼(매장 10:30부터, 설날·추석 당일 휴점).
  'tour-dmz': [
    { time: '10:20', name: { ko: '임진각 평화공원', en: 'Imjingak Peace Park', ja: '臨津閣平和公園', zh: '临津阁和平公园' }, stay_min: 25,
    lat: 37.8923, lng: 126.744,
      description: { ko: '분단의 상징 공원. 자유의 다리, 평화의 종, 망배단.', en: 'Park symbolizing division — Freedom Bridge, Peace Bell, Mangbaedan.', ja: '分断の象徴公園。自由の橋、平和の鐘、望拜壇。', zh: '分裂象征公园。自由之桥、和平之钟、望拜坛。' },
      entry_fee_krw: 0, tip: { ko: '서울에서 오전 9시쯤 출발하면 1시간 10~20분 걸립니다. 신분증(외국인은 여권)을 꼭 챙겨 주세요.', en: 'About 1 hour 10 to 20 minutes from Seoul when we leave around 9 AM. Please bring your ID (a passport for foreign visitors).', ja: 'ソウルを午前9時ごろ出発して1時間10〜20分です。身分証（外国の方はパスポート）を必ずお持ちください。', zh: '上午9点左右从首尔出发，车程约1小时10至20分钟。请务必携带身份证件（外国游客请带护照）。' } },
    { time: '10:50', name: { ko: '임진각 평화곤돌라', en: 'Imjingak Peace Gondola', ja: '臨津閣平和ゴンドラ', zh: '临津阁和平缆车' }, stay_min: 70,
    lat: 37.8907, lng: 126.7415,
      description: { ko: '곤돌라로 임진강을 건너 민통선 안으로 들어갑니다. 전망대와 평화등대를 걸어서 둘러보고 돌아옵니다.', en: 'Cross the Imjin River by gondola into the Civilian Control Zone, walk to the viewpoint and the Peace Lighthouse, then ride back.', ja: 'ゴンドラで臨津江を渡り、民間人統制区域へ。展望台と平和灯台を歩いて見学し、戻ります。', zh: '乘缆车越过临津江，进入民间人统制区，步行参观观景台与和平灯塔后返回。' },
      entry_fee_krw: 12000, tip: { ko: '일반 캐빈 왕복 어른 ₩12,000, 어린이 ₩10,000. 타기 전에 보안서약서를 쓰고 신분증(외국인은 여권)을 보여야 합니다. 강한 바람 같은 날씨에는 멈출 수 있습니다.', en: 'Regular cabin, round trip: adults ₩12,000, children ₩10,000. You sign a security pledge and show your ID (a passport for foreign visitors) before boarding. It can stop in bad weather such as strong wind.', ja: '一般キャビン往復：大人₩12,000、子ども₩10,000。乗る前に保安誓約書を書き、身分証（外国の方はパスポート）を提示します。強風などの天候で止まることがあります。', zh: '普通车厢往返：成人₩12,000，儿童₩10,000。乘坐前需填写安全保证书并出示身份证件（外国游客出示护照）。遇强风等天气可能停运。' },
      transit_from_prev: { method: 'walk', minutes: 5 } },
    { time: '12:25', name: { ko: '오두산 통일전망대', en: 'Odusan Unification Observatory', ja: '烏頭山統一展望台', zh: '乌头山统一展望台' }, stay_min: 55,
    lat: 37.7731, lng: 126.6772,
      description: { ko: '한강과 임진강이 만나는 언덕 위 전망대. 맑은 날에는 강 건너 북한 마을이 보입니다.', en: 'A hilltop observatory where the Han and Imjin rivers meet. On a clear day you can see North Korean villages across the water.', ja: '漢江と臨津江が合流する丘の上の展望台。晴れた日は川の向こうに北朝鮮の村が見えます。', zh: '位于汉江与临津江交汇处的山顶展望台，晴天可隔江看到朝鲜村庄。' },
      entry_fee_krw: 0, tip: { ko: '입장은 무료입니다. 월요일은 쉽니다.', en: 'Free entry. Closed on Mondays.', ja: '入場無料。月曜日は休みです。', zh: '免费入场，周一休息。' },
      transit_from_prev: { method: 'car', minutes: 25, distance_km: 21 } },
    { time: '13:30', name: { ko: '점심 — 통일동산', en: 'Lunch — Tongil Dongsan', ja: '昼食 — 統一東山', zh: '午餐 — 统一东山' }, stay_min: 60,
    lat: 37.7762, lng: 126.6905,
      description: { ko: '오두산과 아울렛 사이의 식당가. 파주 장단콩으로 만든 두부와 청국장이 유명합니다.', en: 'A restaurant area between Odusan and the outlets, known for tofu and soybean stew made with Paju Jangdan soybeans.', ja: '烏頭山とアウトレットの間の食堂街。坡州の長湍大豆で作る豆腐やチョングッチャンが有名です。', zh: '位于乌头山与购物中心之间的餐饮区，以坡州长湍大豆制作的豆腐和清麹酱闻名。' },
      entry_fee_krw: 0, tip: { ko: '식사 비용은 따로 냅니다. 못 드시는 음식이 있으면 미리 알려 주세요.', en: 'Meals are paid separately. Tell us in advance if there is anything you cannot eat.', ja: '食事代は別途です。食べられないものがあれば事前にお知らせください。', zh: '餐费另付。如有忌口请提前告知。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 3 } },
    { time: '14:40', name: { ko: '파주 프리미엄 아울렛', en: 'Paju Premium Outlets', ja: '坡州プレミアムアウトレット', zh: '坡州名牌折扣购物中心' }, stay_min: 120,
    lat: 37.7693, lng: 126.6963,
      description: { ko: '신세계사이먼 파주 프리미엄 아울렛에서 자유 쇼핑. 이후 서울로 돌아가 오후 6시쯤 도착합니다.', en: 'Free time to shop at Shinsegae Simon Paju Premium Outlets. We then drive back and reach Seoul around 6 PM.', ja: '新世界サイモン坡州プレミアムアウトレットで自由に買い物。その後ソウルへ戻り、午後6時ごろ到着します。', zh: '在新世界西蒙坡州名牌折扣购物中心自由购物，之后返回首尔，约下午6点到达。' },
      entry_fee_krw: 0, tip: { ko: '외국인 세금 환급을 받으려면 여권이 필요합니다. 환급이 되는지는 매장마다 다릅니다.', en: 'You need your passport for a tax refund. Whether a refund applies depends on the store.', ja: '免税の払い戻しにはパスポートが必要です。対応は店舗によって異なります。', zh: '办理退税需要护照，是否可退税因店铺而异。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 3 } },
  ],

  'tour-nami-chuncheon': [
    { time: '09:30', name: { ko: '남이섬', en: 'Nami Island', ja: '南怡島', zh: '南怡岛' }, stay_min: 180,
    lat: 37.7917, lng: 127.5251,
      description: { ko: '겨울연가 촬영지로 유명한 반달형 섬. 메타세쿼이아 길과 자전거 추천.', en: 'Half-moon island famous from Winter Sonata. Metasequoia path, rental bikes.', ja: '「冬のソナタ」ロケ地で有名な半月島。メタセコイア並木、自転車。', zh: '《冬季恋歌》取景地半月岛。水杉小道、可租自行车。' },
      entry_fee_krw: 19000, tip: { ko: '배표는 1인 ₩19,000(왕복)이고 현장에서 냅니다. 가격이 바뀌기 전에 배표 포함으로 예약하신 분은 그대로 포함입니다. 짚와이어 ₩44,000 옵션.', en: 'The ferry is ₩19,000 per person, round trip, paid on site. It is still included if you booked before the price change. Zipwire option ₩44,000.', ja: 'フェリーは1人往復₩19,000、現地払い（料金変更前に込みでご予約済みの方はそのまま含まれます）。ジップワイヤ₩44,000。', zh: '渡轮往返每人₩19,000，现场支付（价格调整前已按含船票预订的，仍然包含）。可选高空索道₩44,000。' } },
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
  'tour-seoraksan-sokcho': [
    { time: '10:15', name: { ko: '설악산 국립공원 (소공원)', en: 'Seoraksan National Park', ja: '雪岳山国立公園', zh: '雪岳山国立公园' }, stay_min: 150,
    lat: 38.1735, lng: 128.4889,
      description: { ko: '공원 입구에서 신흥사까지 걷거나, 케이블카로 권금성에 올라 바위 봉우리와 속초 바다를 봅니다.', en: 'Walk from the park entrance to Sinheungsa Temple, or take the cable car up to Gwongeumseong for views of the rocky peaks and the sea at Sokcho.', ja: '公園入口から新興寺まで歩くか、ケーブルカーで権金城に上がり、岩峰と束草の海を眺めます。', zh: '从公园入口步行到新兴寺，或乘缆车登上权金城，眺望岩峰和束草的大海。' },
      entry_fee_krw: 0, tip: { ko: '공원 입장은 무료입니다. 케이블카는 어른 16,000원이고 현장에서만 삽니다. 도착하면 표부터 사세요.', en: 'Park entry is free. The cable car is ₩16,000 for adults and sold only on site, so buy the ticket as soon as you arrive.', ja: '入園は無料。ケーブルカーは大人16,000ウォンで現地販売のみです。到着したら先に購入しましょう。', zh: '公园免费入场。缆车成人16,000韩元，仅在现场售票，到达后请先买票。' } },
    { time: '13:15', name: { ko: '속초관광수산시장', en: 'Sokcho Tourist & Fishery Market', ja: '束草観光水産市場', zh: '束草观光水产市场' }, stay_min: 75,
    lat: 38.2047, lng: 128.5903,
      description: { ko: '닭강정, 오징어순대, 회로 이름난 시장에서 점심을 드십니다.', en: 'Lunch at a market known for sweet crispy chicken, stuffed squid and fresh raw fish.', ja: '甘辛チキンのタッカンジョン、イカのスンデ、刺身で知られる市場でランチ。', zh: '在以甜辣炸鸡块、鱿鱼米肠和生鱼片闻名的市场用午餐。' },
      entry_fee_krw: 0, tip: { ko: '식사비는 따로입니다. 먹고 싶은 것을 조금씩 나눠 드시면 좋습니다.', en: 'Food is not included. Buying small portions to share is a good way to try more.', ja: '食事代は別です。少しずつ買って分けると、いろいろ楽しめます。', zh: '餐费另付。可以少量多买，一起分享。' },
      transit_from_prev: { method: 'car', minutes: 27, distance_km: 12 } },
    { time: '15:00', name: { ko: '낙산사', en: 'Naksansa Temple', ja: '洛山寺', zh: '洛山寺' }, stay_min: 60,
    lat: 38.1246, lng: 128.6277,
      description: { ko: '바닷가 절벽 위의 절입니다. 바다를 바라보는 큰 해수관음상과 정자 의상대를 봅니다.', en: 'A temple on a cliff above the sea, with a tall statue of the Goddess of Mercy facing the water and the Uisangdae pavilion.', ja: '海辺の崖の上に建つお寺。海を見つめる大きな海水観音像と、あずまやの義湘台を見ます。', zh: '建在海边悬崖上的寺庙，可看到面向大海的巨大海水观音像和义湘台凉亭。' },
      entry_fee_krw: 0, tip: { ko: '입장은 무료입니다. 겨울에는 오후 5시에 문을 닫습니다.', en: 'Entry is free. In winter the temple closes at 5 PM.', ja: '入場無料。冬は17時に閉まります。', zh: '免费入场。冬季17:00关闭。' },
      transit_from_prev: { method: 'car', minutes: 23, distance_km: 12 } },
  ],

  'tour-gyeongju-busan': [
    { time: '10:20', name: { ko: '불국사', en: 'Bulguksa Temple', ja: '仏国寺', zh: '佛国寺' }, stay_min: 90,
    lat: 35.79028, lng: 129.33194,
      description: { ko: '신라 때 세운 절로 유네스코 세계유산입니다. 돌계단 청운교·백운교와 마주 선 두 탑을 봅니다.', en: 'A temple from the Silla kingdom and a UNESCO World Heritage site. See the stone stairways and the two pagodas that face each other.', ja: '新羅時代に建てられたお寺で、ユネスコ世界遺産です。石段と、向かい合う二つの塔を見ます。', zh: '新罗时代的寺庙，联合国教科文组织世界遗产。可以看到石阶和相对而立的两座石塔。' },
      entry_fee_krw: 0, tip: { ko: '입장은 무료입니다.', en: 'Entry is free.', ja: '入場無料。', zh: '免费入场。' } },
    { time: '12:20', name: { ko: '황리단길', en: 'Hwangridan-gil', ja: '皇理団キル', zh: '皇理团街' }, stay_min: 90,
    lat: 35.8375, lng: 129.2097,
      description: { ko: '한옥을 고친 식당과 카페, 작은 가게가 모인 거리에서 점심을 드시고 산책합니다.', en: 'Lunch and a stroll on a street of restaurants, cafes and small shops in renovated hanok houses.', ja: '韓屋を改装した食堂やカフェ、小さな店が並ぶ通りでランチと散策。', zh: '在韩屋改造的餐厅、咖啡馆和小店林立的街道用午餐并散步。' },
      entry_fee_krw: 0, tip: { ko: '식사비는 따로입니다. 주말에는 줄이 길어 일찍 들어가시는 편이 좋습니다.', en: 'Food is not included. Lines are long at weekends, so sit down early.', ja: '食事代は別です。週末は並ぶので、早めに入るのがおすすめです。', zh: '餐费另付。周末排队较长，建议早点入座。' },
      transit_from_prev: { method: 'car', minutes: 27, distance_km: 15 } },
    { time: '14:00', name: { ko: '대릉원·첨성대', en: 'Daereungwon Tombs & Cheomseongdae', ja: '大陵苑・瞻星台', zh: '大陵苑·瞻星台' }, stay_min: 90,
    lat: 35.8380, lng: 129.2107,
      description: { ko: '언덕처럼 솟은 신라 왕릉 사이를 걷고, 안을 볼 수 있는 천마총과 7세기 천문대 첨성대를 봅니다.', en: 'Walk between the grassy hills of the Silla royal tombs, step inside Cheonmachong, and see Cheomseongdae, a 7th-century observatory.', ja: '丘のような新羅の王陵の間を歩き、中に入れる天馬塚と、7世紀の天文台・瞻星台を見ます。', zh: '漫步在如小山般的新罗王陵之间，参观可入内的天马冢和7世纪的天文台瞻星台。' },
      entry_fee_krw: 0, tip: { ko: '대릉원과 첨성대는 무료입니다. 천마총 안에 들어가실 때만 어른 3,000원입니다.', en: 'Daereungwon and Cheomseongdae are free. Only going inside Cheonmachong costs ₩3,000 for adults.', ja: '大陵苑と瞻星台は無料です。天馬塚の中に入る場合のみ大人3,000ウォンです。', zh: '大陵苑和瞻星台免费，只有进入天马冢内部才需成人3,000韩元。' },
      transit_from_prev: { method: 'walk', minutes: 10 } },
    { time: '15:40', name: { ko: '월정교·교촌마을', en: 'Woljeonggyo Bridge & Gyochon Village', ja: '月精橋・校村マウル', zh: '月精桥·校村' }, stay_min: 45,
    lat: 35.8292, lng: 129.2180,
      description: { ko: '지붕이 있는 신라 다리를 되살린 월정교와 옆 한옥 마을을 봅니다.', en: 'See Woljeonggyo, a roofed Silla bridge that has been rebuilt, and the hanok village beside it.', ja: '屋根のある新羅の橋を復元した月精橋と、隣の韓屋村を見ます。', zh: '参观复原的新罗廊桥月精桥和旁边的韩屋村。' },
      entry_fee_krw: 0, tip: { ko: '강 가운데 징검다리에서 다리 전체를 찍을 수 있습니다.', en: 'The stepping stones in the stream give the best view of the whole bridge.', ja: '川の飛び石から橋全体を撮影できます。', zh: '站在河中的踏脚石上可以拍到整座桥。' },
      transit_from_prev: { method: 'car', minutes: 6, distance_km: 1 } },
    { time: '16:40', name: { ko: '동궁과 월지', en: 'Donggung Palace & Wolji Pond', ja: '東宮と月池', zh: '东宫与月池' }, stay_min: 50,
    lat: 35.83481, lng: 129.22656,
      description: { ko: '신라 왕자가 살던 궁터입니다. 연못에 비친 누각을 보며 한 바퀴 걷습니다.', en: 'The site of a Silla palace for the crown prince. Walk around the pond and see the pavilions mirrored in the water.', ja: '新羅の王子が暮らした宮殿の跡。池に映る楼閣を眺めながら一周します。', zh: '新罗王子居住的宫殿遗址。绕池塘漫步，欣赏倒映在水中的楼阁。' },
      entry_fee_krw: 3000, tip: { ko: '11월 말부터 1월 초에는 떠나기 전에 불이 켜집니다. 다른 계절에는 낮 모습을 봅니다.', en: 'From late November to early January the lights come on before we leave. In other seasons you see it in daylight.', ja: '11月末から1月初めは、出発前に明かりが灯ります。ほかの季節は昼の景色になります。', zh: '11月底至1月初，离开前会亮灯。其他季节看到的是白天的景色。' },
      transit_from_prev: { method: 'car', minutes: 10, distance_km: 4 } },
  ],

  'tour-suwon-folk-village': [
    { time: '10:15', name: { ko: '한국민속촌', en: 'Korean Folk Village', ja: '韓国民俗村', zh: '韩国民俗村' }, stay_min: 180,
    lat: 37.2594, lng: 127.1186,
      description: { ko: '조선 시대 집과 관아를 옮겨 놓은 야외 마을입니다. 공연을 보고 장터에서 점심을 드십니다.', en: 'An open-air village of Joseon-era houses and offices. Watch a show and have lunch at the market street.', ja: '朝鮮時代の家や役所を移した野外の村。公演を見て、市場通りでランチをとります。', zh: '搬迁复原朝鲜时代民居和官衙的露天村落。可观看演出，并在集市用午餐。' },
      entry_fee_krw: 22000, tip: { ko: '외국인 할인 요금 22,000원은 2026년까지로 안내되어 있습니다(여권이나 외국인등록증 필요). 2027년 외국인 요금은 아직 안내가 없고, 할인이 없으면 평일 37,000원, 주말 39,000원입니다. 들어가실 때 그날 공연 시간을 먼저 확인하세요.', en: 'The ₩22,000 foreign visitor price is announced through 2026 (bring your passport or Korean residence card). The 2027 price is not announced yet. Without the discount it is ₩37,000 on weekdays and ₩39,000 on weekends. Check the show times for the day when you enter.', ja: '外国人割引料金22,000ウォンは2026年までと案内されています（パスポートまたは外国人登録証が必要）。2027年の外国人料金はまだ発表がなく、割引がない場合は平日37,000ウォン、週末39,000ウォンです。入場時にその日の公演時間を確認しましょう。', zh: '外国游客优惠价22,000韩元公布至2026年（需出示护照或外国人登录证）。2027年外国游客票价尚未公布，若无优惠则平日37,000韩元、周末39,000韩元。入场时请先确认当天的演出时间。' } },
    { time: '14:00', name: { ko: '화성행궁·수원화성', en: 'Hwaseong Haenggung & Suwon Hwaseong', ja: '華城行宮・水原華城', zh: '华城行宫·水原华城' }, stay_min: 100,
    lat: 37.2818, lng: 127.0140,
      description: { ko: '정조가 수원에 올 때 머물던 궁을 보고, 가까운 성벽 길을 걸으며 시내를 내려다봅니다.', en: 'See the palace where King Jeongjo stayed on his visits to Suwon, then walk the nearby wall for views over the city.', ja: '正祖が水原を訪れた際に滞在した宮殿を見て、近くの城壁を歩き街を見下ろします。', zh: '参观正祖到访水原时居住的行宫，再走一段附近的城墙俯瞰市区。' },
      entry_fee_krw: 2000, tip: { ko: '화성행궁은 어른 2,000원이고, 한복을 입으면 무료입니다. 성벽 길은 무료입니다.', en: 'Hwaseong Haenggung is ₩2,000 for adults and free in hanbok. The wall walk is free.', ja: '華城行宮は大人2,000ウォン、韓服着用で入場無料。城壁の道は無料です。', zh: '华城行宫成人2,000韩元，穿韩服可免费入场。城墙步道免费。' },
      transit_from_prev: { method: 'car', minutes: 45, distance_km: 13 } },
    { time: '16:00', name: { ko: '스타필드 수원 별마당도서관', en: 'Starfield Library Suwon', ja: 'ピョルマダン図書館（スターフィールド水原）', zh: '星空图书馆（水原Starfield）' }, stay_min: 45,
    lat: 37.2875, lng: 126.9914,
      description: { ko: '여러 층 높이의 책장이 둘러싼 쇼핑몰 안 도서관에서 사진을 찍고 쉬어 갑니다.', en: 'Take photos and rest in a library inside a shopping mall, surrounded by bookshelves several floors high.', ja: '数階分の高さの本棚に囲まれた、ショッピングモール内の図書館で写真と休憩。', zh: '在商场内被数层高书架环绕的图书馆拍照、休息。' },
      entry_fee_krw: 0, tip: { ko: '무료입니다. 같은 건물에서 간식을 사거나 쇼핑할 수 있습니다.', en: 'Free. You can buy snacks or shop in the same building.', ja: '無料。同じ建物で軽食や買い物もできます。', zh: '免费。可以在同一栋楼里买点心或购物。' },
      transit_from_prev: { method: 'car', minutes: 17, distance_km: 5 } },
  ],

  'tour-winter-snow': [
    { time: '11:40', name: { ko: '비발디파크 스노위랜드', en: 'Vivaldi Park Snowyland', ja: 'ビバルディパーク・スノーウィーランド', zh: '维瓦尔第公园Snowyland' }, stay_min: 240,
    lat: 37.6450, lng: 127.6830,
      description: { ko: '눈썰매장과 눈놀이터가 있는 눈 테마파크입니다. 이 시간 안에 점심도 여기서 드십니다.', en: 'A snow theme park with sledding slopes and snow play areas. You also have lunch here within this time.', ja: '雪そりのコースと雪遊び場がある雪のテーマパーク。この時間内にランチもここでとります。', zh: '有雪橇道和玩雪区的冰雪主题公园。午餐也在这段时间内在这里用。' },
      entry_fee_krw: 43000, tip: { ko: '주중 43,000원, 주말과 공휴일 48,000원(2026년 12월 기준)입니다. 방수 장갑을 꼭 챙기세요.', en: '₩43,000 on weekdays and ₩48,000 on weekends and holidays (December 2026). Bring waterproof gloves.', ja: '平日43,000ウォン、週末・祝日48,000ウォン（2026年12月時点）。防水手袋をお忘れなく。', zh: '平日43,000韩元，周末及节假日48,000韩元（2026年12月）。请带好防水手套。' } },
    { time: '17:00', name: { ko: '아침고요수목원 별빛정원', en: 'Garden of Morning Calm', ja: '朝静樹木園', zh: '晨静树木园' }, stay_min: 90,
    lat: 37.7437, lng: 127.3526,
      description: { ko: '오후 5시에 불이 켜지면 산속 정원 전체가 색색의 빛으로 바뀝니다.', en: 'The lights come on at 5 PM and the whole mountain garden fills with color.', ja: '17時に明かりが灯ると、山あいの庭園全体が色とりどりの光に包まれます。', zh: '17:00亮灯后，整座山间庭园被五彩灯光点亮。' },
      entry_fee_krw: 11000, tip: { ko: '어른 11,000원입니다. 해가 지면 많이 추우니 겉옷을 단단히 입으세요.', en: '₩11,000 for adults. It gets very cold after sunset, so dress warmly.', ja: '大人11,000ウォン。日が沈むととても冷えるので、暖かくしてお越しください。', zh: '成人11,000韩元。日落后很冷，请注意保暖。' },
      transit_from_prev: { method: 'car', minutes: 80, distance_km: 65 } },
  ],

  // 운영자 코스(2026-12-28). 카카오맵으로 잰 운전 시간: 명동→마장호수 아침 9시 15분 평일 76분·토요일 72분, 마장호수→오두산 52분, 아울렛→명동 오후 4시 15분 평일 65분·토요일 79분.
  //   사실 확인 2026-12-28 — 마장호수: 파주시(연중무휴, 무료, 시간). 오두산·아울렛: tour-dmz 와 같은 근거.
  'tour-majang-lake': [
    { time: '10:30', name: { ko: '마장호수 출렁다리', en: 'Majang Lake Suspension Bridge', ja: '馬場湖吊り橋', zh: '马场湖吊桥' }, stay_min: 45,
    lat: 37.7702, lng: 126.9238,
      description: { ko: '산으로 둘러싸인 호수 위로 길이 220m 다리가 놓여 있습니다. 다리를 건너고 호숫가 나무 길을 걷습니다.', en: 'A 220-metre footbridge over a lake ringed by hills. Cross it, then walk the wooden path by the water.', ja: '山に囲まれた湖にかかる長さ220mの橋。橋を渡り、湖畔の木の遊歩道を歩きます。', zh: '群山环绕的湖面上架着220米长的步行桥。过桥后沿湖边木栈道散步。' },
      entry_fee_krw: 0, tip: { ko: '입장은 무료입니다. 다리는 11~2월에는 오후 5시, 3~10월에는 오후 6시까지는 엽니다. 바람이 세면 닫힐 수 있습니다.', en: 'Free entry. The bridge is open until 5 PM from November to February and until at least 6 PM from March to October. It can close in strong wind.', ja: '入場無料。橋は11〜2月は17時まで、3〜10月は少なくとも18時まで。強風で閉まることがあります。', zh: '免费入场。吊桥11～2月开放至17:00，3～10月至少开放至18:00。遇强风可能关闭。' } },
    { time: '12:10', name: { ko: '오두산 통일전망대', en: 'Odusan Unification Observatory', ja: '烏頭山統一展望台', zh: '乌头山统一展望台' }, stay_min: 55,
    lat: 37.7731, lng: 126.6772,
      description: { ko: '한강과 임진강이 만나는 언덕 위 전망대. 맑은 날에는 강 건너 북한 마을이 보입니다.', en: 'A hilltop observatory where the Han and Imjin rivers meet. On a clear day you can see North Korean villages across the water.', ja: '漢江と臨津江が合流する丘の上の展望台。晴れた日は川の向こうに北朝鮮の村が見えます。', zh: '位于汉江与临津江交汇处的山顶展望台，晴天可隔江看到朝鲜村庄。' },
      entry_fee_krw: 0, tip: { ko: '입장은 무료입니다. 월요일은 쉽니다.', en: 'Free entry. Closed on Mondays.', ja: '入場無料。月曜日は休みです。', zh: '免费入场，周一休息。' },
      transit_from_prev: { method: 'car', minutes: 55, distance_km: 30 } },
    { time: '13:15', name: { ko: '점심 — 통일동산', en: 'Lunch — Tongil Dongsan', ja: '昼食 — 統一東山', zh: '午餐 — 统一东山' }, stay_min: 50,
    lat: 37.7762, lng: 126.6905,
      description: { ko: '오두산과 아울렛 사이의 식당가. 파주 장단콩으로 만든 두부와 청국장이 유명합니다.', en: 'A restaurant area between Odusan and the outlets, known for tofu and soybean stew made with Paju Jangdan soybeans.', ja: '烏頭山とアウトレットの間の食堂街。坡州の長湍大豆で作る豆腐やチョングッチャンが有名です。', zh: '位于乌头山与购物中心之间的餐饮区，以坡州长湍大豆制作的豆腐和清麹酱闻名。' },
      entry_fee_krw: 0, tip: { ko: '식사 비용은 따로 냅니다. 못 드시는 음식이 있으면 미리 알려 주세요.', en: 'Meals are paid separately. Tell us in advance if there is anything you cannot eat.', ja: '食事代は別途です。食べられないものがあれば事前にお知らせください。', zh: '餐费另付。如有忌口请提前告知。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 3 } },
    { time: '14:15', name: { ko: '파주 프리미엄 아울렛', en: 'Paju Premium Outlets', ja: '坡州プレミアムアウトレット', zh: '坡州名牌折扣购物中心' }, stay_min: 80,
    lat: 37.7693, lng: 126.6963,
      description: { ko: '신세계사이먼 파주 프리미엄 아울렛에서 자유 쇼핑. 이후 서울로 돌아가 오후 5시쯤 도착합니다.', en: 'Free time to shop at Shinsegae Simon Paju Premium Outlets. We then drive back and reach Seoul around 5 PM.', ja: '新世界サイモン坡州プレミアムアウトレットで自由に買い物。その後ソウルへ戻り、午後5時ごろ到着します。', zh: '在新世界西蒙坡州名牌折扣购物中心自由购物，之后返回首尔，约下午5点到达。' },
      entry_fee_krw: 0, tip: { ko: '외국인 세금 환급을 받으려면 여권이 필요합니다. 환급이 되는지는 매장마다 다릅니다.', en: 'You need your passport for a tax refund. Whether a refund applies depends on the store.', ja: '免税の払い戻しにはパスポートが必要です。対応は店舗によって異なります。', zh: '办理退税需要护照，是否可退税因店铺而异。' },
      transit_from_prev: { method: 'car', minutes: 8, distance_km: 3 } },
  ],
};

/** 입장료는 사실표(api/_shared/place-facts.js)가 정한다. 아래 일정에 적힌 숫자는 표에 없는 곳에만 쓰인다. */
function withPlaceFees(stops: TourStop[] | undefined): TourStop[] | undefined {
  return stops?.map((saved) => {
    // 주말 값은 표에만 있다. 저장된 글에 남은 앞 장소의 주말 값은 버린다.
    const stop = { ...saved };
    delete stop.entry_fee_max_krw;
    const fee = placeFeeKrw(stop.name.ko);
    const max = placeFeeMaxKrw(stop.name.ko);
    if (max) return { ...stop, entry_fee_krw: fee === null ? stop.entry_fee_krw : fee, entry_fee_max_krw: max };
    return fee === null || fee === stop.entry_fee_krw ? stop : { ...stop, entry_fee_krw: fee };
  });
}

/** 가격표에 on_sale: false 인 코스 = 아직 안 판다. 목록·상세·검색에서 빠지고 서버도 주문을 받지 않는다(api/_shared/course-season.js). 초안 화면은 VITE_SHOW_DRAFT_TOURS=1 로만 연다. */
const NOT_ON_SALE = new Set(Object.values(pricingSpec.course_tour_prices as Record<string, unknown>)
  .flatMap((c) => { const x = c as { tour_id?: string; on_sale?: boolean }; return x.on_sale === false && x.tour_id ? [x.tour_id] : []; }));
const SHOW_DRAFTS = import.meta.env.VITE_SHOW_DRAFT_TOURS === '1';

export const TOURS: Tour[] = TOURS_RAW.filter((t) => SHOW_DRAFTS || !NOT_ON_SALE.has(t.id)).map((t) => {
  const priceKRW = getTourPriceKRW(t.id, t.priceFrom, t.priceUnit);
  // priceFrom (USD) 도 가격표에서 온다. 1인 값(나이트투어)은 fixed_usd_products 의 달러 값. 표에 없으면 raw priceFrom 유지.
  const priceFromUSD = t.priceUnit === 'per_person'
    ? fixedUsdAmountForProduct(getTourProductType(t.id) || '', 1) || t.priceFrom
    : TOUR_TO_CHARTER_KEY[t.id] ? Math.round(priceKRW / CHARTER_USD_FIX_RATE) : t.priceFrom;
  return {
    ...t,
    ...TOUR_META[t.id],
    // raw에 stops 있으면 우선, 없으면 ID 매핑 사용
    stops: withPlaceFees(t.stops || TOUR_STOPS_BY_ID[t.id]),
    priceFrom: priceFromUSD,
  };
});

/**
 * 가격표가 값을 정하는 투어이면 그 값(코드의 투어), 아니면 undefined (2026-12-26).
 * 결제(createPaypalOrder)는 가격표만 본다 → 관리 화면은 이런 투어의 값을 고치지 못한다(PricingTab).
 */
export function priceBookTour(tourId: string | undefined): Tour | undefined {
  return TOURS.find((t) => t.id === tourId);
}

/**
 * 관리 화면에서 공개한 투어(Firestore `tours/{id}`)에 값과 입장료를 원본에서 다시 넣는다.
 * 가격표에 없는 새 상품은 관리 화면에서 적은 그대로다(입장료 표를 붙이지 않는다: 같은 곳에도 다른 표가 있고, 빈 칸이 무료인지 안 적은 것인지 알 수 없다).
 * 그 문서는 공개한 날의 값을 그대로 들고 있어서, 가격표를 고친 뒤에는 상세 화면만 옛 값을 보이고 결제는 새 값으로 나갔다.
 */
export function withPriceBook(tour: Tour): Tour {
  const book = priceBookTour(tour.id);
  if (!book) return tour;
  return {
    ...tour,
    ...(tour.stops ? { stops: withPlaceFees(tour.stops) } : {}),
    priceFrom: book.priceFrom,
    priceUnit: book.priceUnit,
  };
}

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
  { key: 'DMZ',        label: { ko: 'DMZ·파주', en: 'DMZ & Paju', ja: 'DMZ・坡州',  zh: 'DMZ·坡州' } },
  { key: 'Ganghwa',    label: { ko: '강화도',  en: 'Ganghwa',    ja: '江華島',     zh: '江华岛' } },
  { key: 'Chuncheon',  label: { ko: '춘천',    en: 'Chuncheon',  ja: '春川',       zh: '春川'   } },
  { key: 'Danyang',    label: { ko: '단양',    en: 'Danyang',    ja: '丹陽',       zh: '丹阳'   } },
  { key: 'Gyeongju',   label: { ko: '경주',    en: 'Gyeongju',   ja: '慶州',       zh: '庆州'   } },
  { key: 'Busan',      label: { ko: '부산',    en: 'Busan',      ja: '釜山',       zh: '釜山'   } },
  { key: 'Sokcho',     label: { ko: '설악산·속초', en: 'Seoraksan & Sokcho', ja: '雪岳山・束草', zh: '雪岳山·束草' } },
  { key: 'Suwon',      label: { ko: '수원',    en: 'Suwon',      ja: '水原',       zh: '水原'   } },
  { key: 'Gapyeong',   label: { ko: '가평',    en: 'Gapyeong',   ja: '加平',       zh: '加平'   } },
];

// 상세 페이지 크로스셀 — 같은 지역 우선, 모자라면 카탈로그 순서로 채움. 집계·인기 산정 없음(결정적).
export function getRelatedTours(tour: Tour, count = 2): Tour[] {
  const sameRegion = TOURS.filter(t => t.id !== tour.id && t.region === tour.region);
  const rest = TOURS.filter(t => t.id !== tour.id && t.region !== tour.region);
  return [...sameRegion, ...rest].slice(0, count);
}
