/**
 * 손님에게 보이는 상품·차량 이름표 (메일·PDF 바우처 전용).
 *
 * 2026-12-13: 예약 확인 메일·바우처에 `tour_seoul_night` 같은 내부 코드가 그대로 나가던 것을
 * 손님 언어의 사람 이름으로 바꾼다. 운영자용 한글 이름표(pricing.js productDisplayLabel — 텔레그램·어드민·시트)와
 * 일부러 따로 둔다: 가격 파일을 안 건드리고, 그 시험들이 pricing.js 를 가짜로 바꿔 끼워도 안 깨지게.
 * 두 표가 어긋나지 않게 tests/unit/customer-labels-20261213.test.ts 가 pricing.js 의 EXACT 키를 읽어 잠근다.
 * 이름은 사이트(마이페이지 productLabels, src/data/tours.ts title, 콤보 광고 COMBO_LABELS)와 맞췄다.
 *
 * 이 파일은 결과를 이스케이프하지 않는다 — HTML 에 넣는 쪽이 escapeHtml 을 부른다.
 */

import { bookedSwap } from './closed-days.js';

const LANGS = ['ko', 'en', 'ja', 'zh'];
const n = (ko, en, ja, zh) => ({ ko, en, ja, zh });

const GENERIC = n('코코트립 서비스', 'CocoTrip Service', 'CocoTripサービス', 'CocoTrip 服务');

const PRODUCTS = {
  tour_seoul_night: n('서울 나이트투어', 'Seoul Night Tour', 'ソウル ナイトツアー', '首尔夜游'),
  ai_planner_full: n('AI 플래너', 'AI Planner', 'AIプランナー', 'AI 行程'),
  charter_custom_estimate: n('맞춤 차터 (정산 대기)', 'Custom Charter (Estimate)', 'カスタムチャーター (精算待ち)', '定制包车 (待结算)'),
  charter_seoul_city: n('서울 시티 차터', 'Seoul City Charter', 'ソウル市内チャーター', '首尔市区包车'),
  charter_seoul_suburb: n('서울 근교 차터', 'Seoul Suburb Charter', 'ソウル近郊チャーター', '首尔近郊包车'),
  charter_dmz: n('DMZ 차터', 'DMZ Charter', 'DMZチャーター', 'DMZ 包车'),
  charter_gangwon: n('강원 차터', 'Gangwon Charter', '江原チャーター', '江原包车'),
  charter_ski: n('스키 리조트 차터', 'Ski Resort Charter', 'スキーリゾートチャーター', '滑雪场包车'),
  charter_gyeongju: n('경주·전주 차터', 'Gyeongju · Jeonju Charter', '慶州・全州チャーター', '庆州·全州包车'),
  charter_danyang: n('단양 차터', 'Danyang Charter', '丹陽チャーター', '丹阳包车'),
  charter_chuncheon: n('춘천 차터', 'Chuncheon Charter', '春川チャーター', '春川包车'),
  charter_sokcho: n('속초·설악산 차터', 'Sokcho · Seoraksan Charter', '束草・雪岳山チャーター', '束草·雪岳山包车'),
  charter_gangneung: n('강릉 차터', 'Gangneung Charter', '江陵チャーター', '江陵包车'),
  charter_yongpyong: n('용평·알펜시아 차터', 'Yongpyong · Alpensia Charter', '龍平・アルペンシアチャーター', '龙平·阿尔卑西亚包车'),
  charter_high1: n('하이원 차터', 'High1 Resort Charter', 'ハイワンリゾートチャーター', 'High1度假村包车'),
  charter_vivaldi: n('비발디파크 차터', 'Vivaldi Park Charter', 'ビバルディパークチャーター', 'Vivaldi Park包车'),
  charter_gyeongju_seoul: n('경주 차터 (서울 출발)', 'Gyeongju Charter (from Seoul)', '慶州チャーター（ソウル発）', '庆州包车（首尔出发）'),
  charter_jeonju: n('전주 차터 (서울 출발)', 'Jeonju Charter (from Seoul)', '全州チャーター（ソウル発）', '全州包车（首尔出发）'),
  charter_busan: n('부산 데이 차터', 'Busan Day Charter', '釜山デイチャーター', '釜山一日包车'),
  charter_nami_chuncheon: n('남이섬·춘천 투어 (1일)', 'Nami Island & Chuncheon Tour', 'ナミ島・春川 ツアー（1日）', '南怡岛·春川一日游'),
  charter_seoraksan: n('설악산·속초 투어 (1일)', 'Seoraksan & Sokcho Day Tour', '雪岳山・束草 ツアー（1日）', '雪岳山·束草一日游'),
  charter_gyeongju_busan: n('부산 출발 경주 투어 (1일)', 'Gyeongju Day Tour from Busan', '釜山発 慶州ツアー（1日）', '釜山出发 庆州一日游'),
  charter_suwon: n('수원화성·한국민속촌 투어 (1일)', 'Suwon Hwaseong & Korean Folk Village Tour', '水原華城・韓国民俗村 ツアー（1日）', '水原华城·韩国民俗村一日游'),
  charter_winter_snow: n('겨울 눈썰매·별빛정원 투어 (1일)', 'Winter Snow Park & Starlight Garden Tour', '冬の雪遊び・星明かり庭園ツアー（1日）', '冬季玩雪·星光庭园一日游'),
  charter_majang: n('마장호수 출렁다리·오두산 투어 (1일)', 'Majang Lake Bridge & North Korea View Tour', '馬場湖吊り橋・烏頭山 ツアー（1日）', '马场湖吊桥·乌头山一日游'),
  kpop_shuttle_oneway: n('K-pop 셔틀 (편도)', 'K-pop Shuttle (One-way)', 'K-popシャトル(片道)', 'K-pop班车 (单程)'),
  kpop_shuttle_roundtrip: n('K-pop 셔틀 (왕복)', 'K-pop Shuttle (Round-trip)', 'K-popシャトル(往復)', 'K-pop班车 (往返)'),
  concert_van_return: n('공연 전용 밴 (공연 뒤 귀가)', 'Concert Private Van (Return after the show)', 'コンサート貸切バン（帰りのみ）', '演唱会专车（散场返程）'),
  concert_van_roundtrip: n('공연 전용 밴 (왕복)', 'Concert Private Van (Round trip)', 'コンサート貸切バン（往復）', '演唱会专车（往返）'),
  combo_airport_seoul: n('서울 콤보 패키지', 'Seoul Combo Package', 'ソウルコンボパッケージ', '首尔组合套餐'),
  combo_airport_nami: n('서울 + 남이섬 콤보', 'Seoul + Nami Combo', 'ソウル + 南怡島コンボ', '首尔 + 南怡岛组合'),
  combo_airport_dmz: n('DMZ 콤보', 'DMZ Combo', 'DMZコンボ', 'DMZ 套餐'),
  combo_airport_gangwon: n('춘천 콤보', 'Chuncheon Combo', '春川コンボ', '春川套餐'), // 값이 춘천 투어 값이다(2026-12-24 강원 카드가 곳마다 나뉨)
  combo_airport_busan: n('부산 콤보', 'Busan Combo', '釜山コンボ', '釜山套餐'),
  charter_multiday: n('멀티데이 차터', 'Multi-day Charter', '複数日チャーター', '多日包车'),
  charter_transfer: n('도시 간 이동 (전용 차량)', 'Private Intercity Transfer', '都市間送迎（専用車）', '城际接送（专车）'),
  tour_hourly: n('시간제 차량 투어', 'Hourly Private Tour', '時間制プライベートツアー', '按小时包车'),
  cart: n('여러 건 예약', 'Multiple Bookings', '複数のご予約', '多项预订'),
};

// 접두어 폴백 — productDisplayLabel 의 airport_ / combo_ / charter_ / kpop_ 와 같은 4개.
const PREFIXES = [
  ['airport', n('공항 픽업/이동', 'Airport Transfer', '空港送迎', '机场接送')],
  ['combo', n('콤보 패키지', 'Combo Package', 'コンボパッケージ', '组合套餐')],
  ['charter', n('전용 차량 차터', 'Private Charter', 'プライベートチャーター', '包车服务')],
  ['kpop', n('K-pop 셔틀', 'K-pop Shuttle', 'K-popシャトル', 'K-pop班车')],
];

// 투어 예약창 memo 맨 앞 'Tour: <영어 제목>' 으로 투어 제목을 찾는다 (src/data/tours.ts title 그대로, 시험이 잠금).
// 투어 6개는 상품 코드가 charter_* 라서 코드만 보면 단양·강화·남이섬이 모두 "서울 근교 차터"로 나간다.
// memo 는 손님 브라우저가 보낸 글이라, 예약의 상품 코드가 그 투어의 코드(tours.ts TOUR_TO_PRODUCT_TYPE)와 같을 때만 믿는다
// (싼 상품을 결제하고 memo 만 다른 투어로 바꿔 회사 바우처에 그 투어 이름이 찍히는 것을 막는다). code null = memo 제목을 안 씀.
// 남이섬은 2026-12-23 에 자기 코드가 생겼다. 그 전 예약은 charter_seoul_suburb 로 저장돼 있어 두 코드를 다 받는다. 단양·경주도 2026-12-24 에 같은 까닭으로 둘이다.
const t = (codes, names) => ({ codes: [].concat(codes || []), names });
const TOURS_BY_EN_TITLE = {
  'Seoul City Full-Day Tour': t('charter_seoul_city', n('서울 시티투어 (1일)', 'Seoul City Full-Day Tour', 'ソウル シティツアー（1日）', '首尔城市一日游')),
  'Seoul Night Tour': t('tour_seoul_night', PRODUCTS.tour_seoul_night),
  'Danyang Nature Day Tour': t(['charter_danyang', 'charter_seoul_suburb'], n('단양 자연 투어 (1일)', 'Danyang Nature Day Tour', '丹陽 自然ツアー（1日）', '丹阳自然一日游')),
  'Incheon & Ganghwa Island Tour': t('charter_seoul_suburb', n('인천·강화도 투어 (1일)', 'Incheon & Ganghwa Island Tour', '仁川・江華島ツアー（1日）', '仁川·江华岛一日游')),
  'DMZ & Paju Day Tour': t('charter_dmz', n('DMZ 파주 투어 (1일)', 'DMZ & Paju Day Tour', 'DMZ・坡州 ツアー（1日）', 'DMZ非军事区·坡州一日游')),
  'Nami Island & Chuncheon Tour': t(['charter_nami_chuncheon', 'charter_seoul_suburb'], PRODUCTS.charter_nami_chuncheon),
  'Gyeongju History Day Tour': t(['charter_gyeongju_seoul', 'charter_gyeongju'], n('경주 역사 투어 (1일)', 'Gyeongju History Day Tour', '慶州 歴史ツアー（1日）', '庆州历史一日游')),
  'Busan City Day Tour': t('charter_busan', n('부산 시티투어 (1일)', 'Busan City Day Tour', '釜山 シティツアー（1日）', '釜山城市一日游')),
  'Seoraksan & Sokcho Day Tour': t('charter_seoraksan', PRODUCTS.charter_seoraksan),
  'Gyeongju Day Tour from Busan': t('charter_gyeongju_busan', PRODUCTS.charter_gyeongju_busan),
  'Suwon Hwaseong & Korean Folk Village Tour': t('charter_suwon', PRODUCTS.charter_suwon),
  'Winter Snow Park & Starlight Garden Tour': t('charter_winter_snow', PRODUCTS.charter_winter_snow),
  'Majang Lake Bridge & North Korea View Tour': t('charter_majang', PRODUCTS.charter_majang),
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)': t(null, n('한국 멀티시티 3일 2박 (서울·경주·부산)', 'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)', '韓国マルチシティ 3日2泊（ソウル・慶州・釜山）', '韩国多城市三天两夜（首尔·庆州·釜山）')),
};

function pickLang(language) {
  const l = String(language || '').slice(0, 2).toLowerCase();
  return LANGS.includes(l) ? l : 'en';
}

// ponytail: memo 머리 규칙이 api/_shared/booking-details.js memoDetails 와 2곳 — 꼴이 바뀌면 같이 고친다.
function tourFromMemo(memo, code) {
  if (typeof memo !== 'string' || !memo) return null;
  const parts = memo.split(' | ');
  const tour = /^Tour: (.+)$/.exec(parts[0]);
  if (!tour || !/^\d{1,2} pax$/.test(parts[1] || '') || !/^(EN|JA|ZH|KO) driver$/.test(parts[2] || '')) return null;
  if (!Object.prototype.hasOwnProperty.call(TOURS_BY_EN_TITLE, tour[1])) return null;
  const entry = TOURS_BY_EN_TITLE[tour[1]];
  return entry.codes.includes(code) ? entry.names : null;
}

/**
 * 손님 언어의 상품 이름. 내부 코드는 절대 그대로 안 나간다(모르는 코드·빈 값 = 일반 이름).
 * @param {{product?: string, productType?: string, memo?: string}} booking
 * @param {string} [language] ko/en/ja/zh (그 밖은 en)
 * @returns {string} 이스케이프 안 된 글자
 */
export function customerServiceLabel(booking, language = 'en') {
  const name = serviceName(booking, language);
  const swap = bookedSwap(booking); // tourDate 를 넘긴 곳만: 오두산이 쉬는 날의 DMZ 투어는 다른 길로 간다
  return swap ? `${name} · ${swap.label[pickLang(language)]}` : name;
}

function serviceName(booking, language) {
  const lang = pickLang(language);
  const b = booking || {};
  // 글자만 받는다 — 배열·객체(꾸민 예약 칸)를 String() 으로 풀어 메일·AI 로 내보내지 않는다.
  const str = (v) => (typeof v === 'string' ? v : '');
  const raw = (str(b.product) || str(b.productType)).trim();
  const key = raw.replace(/-/g, '_');

  const tour = tourFromMemo(b.memo, key);
  if (tour) return tour[lang];

  if (Object.prototype.hasOwnProperty.call(PRODUCTS, key)) return PRODUCTS[key][lang];
  for (const [p, names] of PREFIXES) {
    if (key === p || key.startsWith(p + '_')) return names[lang];
  }

  // 빔·'-'·처리기 기본값·코드 꼴·메일 주소가 섞인 글(@) → 일반 이름
  if (!raw || raw === '-' || raw === GENERIC.ko || raw === GENERIC.en || /^[a-z0-9_]+$/i.test(key) || raw.includes('@')) return GENERIC[lang];

  // 한국어 글(옛 재처리 길이 넘기던 운영용 이름 등)을 외국어 손님에게 그대로 보내지 않는다.
  if (lang !== 'ko' && /[가-힣]/.test(raw)) return GENERIC[lang];

  // 이미 사람이 읽는 이름 → 원래 글 그대로('-' → '_' 바꾼 key 를 돌려주면 "K-pop" 이 깨진다)
  return raw;
}

// 차량 이름(모르는 값은 받은 그대로). 이름표는 손님 화면(마이페이지)도 같이 써서 src/lib 한 곳에 둔다.
export { customerVehicleLabel } from '../../src/lib/customerVehicleLabel.js';
