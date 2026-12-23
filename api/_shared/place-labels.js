/**
 * 손님에게 보이는 장소 이름표 (확인 메일·PDF 바우처·날짜 변경 메일·취소 마감 알림 전용).
 *
 * 2026-12-19 (web-10-17): 픽업·하차 칸에 SEL_METRO·GANGNEUNG 같은 저장 코드가 그대로 나가던 것을 이름으로 바꾼다.
 * 저장값은 코드 그대로 둔다(cart-ride-details.js·다시 처리 길이 코드를 읽는다). 보여 줄 때만 바꾼다.
 * 글자는 화면 함수 bookingPlace(src/lib/bookingTravelLabel.ts)와 같다 — tests/unit/place-labels-20261219.test.ts 가 잠근다.
 * 결과를 이스케이프하지 않는다 — HTML 에 넣는 쪽이 escapeHtml 을 부른다.
 */

const LANGS = ['ko', 'en', 'ja', 'zh'];
const n = (ko, en, ja, zh) => ({ ko, en, ja, zh });

// 출발지 코드 12개(공항 10 + 시내 2)
const ORIGINS = {
  ICN: n('인천국제공항', 'Incheon International', '仁川国際空港', '仁川国际机场'),
  GMP: n('김포국제공항', 'Gimpo International', '金浦国際空港', '金浦国际机场'),
  PUS: n('김해국제공항', 'Gimhae International', '金海国際空港', '金海国际机场'),
  CJU: n('제주국제공항', 'Jeju International', '済州国際空港', '济州国际机场'),
  TAE: n('대구국제공항', 'Daegu International', '大邱国際空港', '大邱国际机场'),
  CJJ: n('청주국제공항', 'Cheongju International', '清州国際空港', '清州国际机场'),
  MWX: n('무안국제공항', 'Muan International', '務安国際空港', '务安国际机场'),
  KWJ: n('광주공항', 'Gwangju Airport', '光州空港', '光州机场'),
  RSU: n('여수공항', 'Yeosu Airport', '麗水空港', '丽水机场'),
  USN: n('울산공항', 'Ulsan Airport', '蔚山空港', '蔚山机场'),
  SEL_METRO: n('서울 시내', 'Seoul Metro', 'ソウル市内', '首尔市区'),
  BUS_METRO: n('부산 시내', 'Busan Metro', '釜山市内', '釜山市区'),
};

// ponytail: 하차 칸에 손님이 정확히 'busan'·'dmz' 만 적으면 상품 꼴 이름이 나온다(마이페이지와 같음).
//   코드와 글을 갈라 저장하게 되면 그때 없앤다.
const DROPOFFS = {
  ...ORIGINS,
  JEJU_METRO: n('제주 시내', 'Jeju Metro', '済州市内', '济州市区'),
  'seoul-central': n('서울 도심 (명동·홍대·종로·용산)', 'Seoul City Center (Myeongdong, Hongdae, Jongno)', 'ソウル都心（明洞・弘大・鍾路・龍山）', '首尔市中心（明洞·弘大·钟路·龙山）'),
  'seoul-gangnam': n('서울 강남·잠실·송파', 'Seoul Gangnam / Jamsil / Songpa', '江南・蚕室・松坡', '江南·蚕室·松坡'),
  'suwon-yongin': n('수원·용인', 'Suwon / Yongin', '水原・龍仁', '水原·龙仁'),
  'gapyeong-nami': n('가평·남이섬', 'Gapyeong / Nami Island', '加平・南怡島', '加平·南怡岛'),
  chuncheon: n('춘천', 'Chuncheon', '春川', '春川'),
  'pyeongchang-yongpyong': n('평창·용평·알펜시아', 'Pyeongchang / Yongpyong / Alpensia', '平昌・龍平・アルペンシア', '平昌·龙平·阿尔卑西亚'),
  sokcho: n('속초', 'Sokcho', '束草', '束草'),
  gangneung: n('강릉', 'Gangneung', '江陵', '江陵'),
  // 2026-12-23 에 속초와 강릉으로 나눴다. 전에 받은 예약의 이름을 위해 남긴다.
  'gangneung-sokcho': n('강릉·속초', 'Gangneung / Sokcho', '江陵・束草', '江陵·束草'),
  busan: n('부산 (ICN 직행)', 'Busan (ICN Direct)', '釜山（仁川空港直行）', '釜山（仁川机场直达）'),
  'busan-metro': n('부산 시내 (PUS 픽업)', 'Busan Metro (PUS pickup)', '釜山市内（金海空港発）', '釜山市区（金海机场出发）'),
  'gimpo-seoul-central': n('서울 도심 (GMP 픽업)', 'Seoul City Center (GMP pickup)', 'ソウル都心（金浦空港発）', '首尔市中心（金浦机场出发）'),
  'gimpo-seoul-gangnam': n('서울 강남 (GMP 픽업)', 'Seoul Gangnam (GMP pickup)', 'ソウル江南（金浦空港発）', '首尔江南（金浦机场出发）'),
  'jeju-metro': n('제주 시내 (CJU 픽업)', 'Jeju Metro (CJU pickup)', '済州市内（済州空港発）', '济州市区（济州机场出发）'),
  'seoul-city': n('서울 시내 투어', 'Seoul City Tour', 'ソウル市内ツアー', '首尔市区一日游'),
  'seoul-suburb': n('서울 근교 투어 (남이섬·가평·수원)', 'Seoul Suburb Tour (Nami Island, Gapyeong, Suwon)', 'ソウル近郊ツアー（南怡島・加平・水原）', '首尔近郊一日游（南怡岛·加平·水原）'),
  dmz: n('DMZ 투어', 'DMZ Tour', 'DMZツアー', 'DMZ游'),
  'danyang-day': n('단양 당일 투어', 'Danyang Day Tour', '丹陽日帰りツアー', '丹阳一日游'),
  'chuncheon-day': n('춘천 당일 투어', 'Chuncheon Day Tour', '春川日帰りツアー', '春川一日游'),
  'sokcho-day': n('속초·설악산 당일 투어', 'Sokcho & Seoraksan Day Tour', '束草・雪岳山日帰りツアー', '束草·雪岳山一日游'),
  'gangneung-day': n('강릉 당일 투어', 'Gangneung Day Tour', '江陵日帰りツアー', '江陵一日游'),
  'yongpyong-day': n('용평·알펜시아 당일 투어 (평창)', 'Yongpyong & Alpensia Day Tour (Pyeongchang)', '龍平・アルペンシア日帰りツアー（平昌）', '龙平·阿尔卑西亚一日游（平昌）'),
  'high1-day': n('하이원 당일 투어 (정선)', 'High1 Resort Day Tour (Jeongseon)', 'ハイワンリゾート日帰りツアー（旌善）', 'High1度假村一日游（旌善）'),
  'vivaldi-day': n('비발디파크 당일 투어 (홍천)', 'Vivaldi Park Day Tour (Hongcheon)', 'ビバルディパーク日帰りツアー（洪川）', 'Vivaldi Park一日游（洪川）'),
  'gyeongju-day': n('경주 당일 투어 (서울 출발)', 'Gyeongju Day Tour from Seoul', '慶州日帰りツアー（ソウル発）', '庆州一日游（首尔出发）'),
  'jeonju-day': n('전주 당일 투어 (서울 출발)', 'Jeonju Day Tour from Seoul', '全州日帰りツアー（ソウル発）', '全州一日游（首尔出发）'),
  // 2026-12-24 에 곳마다 나눴다. 묶음 이름 둘은 전에 받은 예약을 위해 남긴다.
  gangwon: n('강원도 당일 투어 (춘천·강릉·속초)', 'Gangwon Day Tour (Chuncheon, Gangneung, Sokcho)', '江原道日帰りツアー（春川・江陵・束草）', '江原道一日游（春川·江陵·束草）'),
  'ski-resort': n('스키 리조트 투어 (용평·알펜시아·하이원)', 'Ski Resort Tour (Yongpyong, Alpensia, High1)', 'スキーリゾートツアー（龍平・アルペンシア・ハイワン）', '滑雪度假村一日游（龙平·阿尔卑西亚·High1）'),
  'gyeongju-jeonju': n('경주·전주 투어', 'Gyeongju / Jeonju Tour', '慶州・全州ツアー', '庆州·全州游'),
  'busan-day': n('부산 당일 투어', 'Busan Day Tour', '釜山日帰りツアー', '釜山一日游'),
  SEL_GANGNAM: n('서울 강남·잠실', 'Gangnam / Jamsil', '江南・蚕室', '江南·蚕室'),
  SUWON: n('수원', 'Suwon', '水原', '水原'),
  GAPYEONG: n('가평·남이섬', 'Gapyeong / Nami Island', '加平・南怡島', '加平·南怡岛'),
  CHUNCHEON: n('춘천', 'Chuncheon', '春川', '春川'),
  PYEONGCHANG: n('평창', 'Pyeongchang', '平昌', '平昌'),
  GANGNEUNG: n('강릉', 'Gangneung', '江陵', '江陵'),
  SOKCHO: n('속초', 'Sokcho', '束草', '束草'),
  BUSAN: n('부산', 'Busan', '釜山', '釜山'),
  GYEONGJU: n('경주', 'Gyeongju', '慶州', '庆州'),
  JEONJU: n('전주', 'Jeonju', '全州', '全州'),
  ANDONG: n('안동', 'Andong', '安東', '安东'),
  YEOSU: n('여수', 'Yeosu', '麗水', '丽水'),
  DAMYANG: n('담양', 'Damyang', '潭陽', '潭阳'),
  DAEGU: n('대구', 'Daegu', '大邱', '大邱'),
  DAEJEON: n('대전', 'Daejeon', '大田', '大田'),
  SEOGWIPO: n('서귀포', 'Seogwipo', '西帰浦', '西归浦'),
  SEONGSAN: n('성산', 'Seongsan', '城山', '城山'),
  HALLASAN: n('한라산', 'Hallasan', '漢拏山', '汉拿山'),
};

function label(table, value, language) {
  if (typeof value !== 'string') return value;
  const key = value.trim();
  // 주소 없이 'CUSTOM' 만 저장된 옛 예약 — 장소를 지어내지 않는다(장바구니 길과 같은 규칙).
  if (key.toLowerCase() === 'custom') return '';
  if (!Object.prototype.hasOwnProperty.call(table, key)) return value;
  const l = String(language || '').slice(0, 2).toLowerCase();
  return table[key][LANGS.includes(l) ? l : 'en'];
}

/** 픽업 칸: 출발지 코드만 이름으로. 손님이 적은 글은 그대로, 'CUSTOM' 은 빈 글. */
export const customerPickupLabel = (value, language = 'en') => label(ORIGINS, value, language);

/** 하차 칸: 출발지 + 목적지 코드를 이름으로. 손님이 적은 글은 그대로, 'CUSTOM' 은 빈 글. */
export const customerDropoffLabel = (value, language = 'en') => label(DROPOFFS, value, language);
