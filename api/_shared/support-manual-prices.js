/**
 * 가격표(api/_pricing_spec.json)를 응대 매뉴얼 항목으로 바꾼다. 금액은 whatsapp-draft-facts.js 가 읽은 값 그대로다.
 * 이름은 손님이 사이트에서 보는 투어·지역 이름이다. seoul-suburb 값을 쓰는 투어 = src/data/tours.ts 의 TOUR_TO_CHARTER_KEY.
 * 이름이 없는 새 가격 칸은 항목이 되지 않는다 → AI 는 답하지 않고 사람에게 넘긴다.
 */
import { fillManualText, koreanDay } from './support-manual.js';

const TOURS = {
  'seoul-city': ['Seoul City Full-Day Tour', '서울 시티 종일 투어', 'ソウル1日ツアー', '首尔全天游'],
  'seoul-suburb': ['Ganghwa Tour', '강화 투어', '江華ツアー', '江华游'],
  'nami-chuncheon': ['Nami Island & Chuncheon Tour (10 hours; for a new booking the ferry ticket is paid on site, and a booking made when the ferry was listed as included still includes it)', '남이섬·춘천 투어(10시간. 새 예약은 배표를 현장에서 따로 내고, 배표 포함으로 안내될 때 하신 예약에는 그대로 포함)', '南怡島・春川ツアー（10時間。新しいご予約では船のチケットは現地払い、船込みとご案内していた時のご予約にはそのまま含まれます）', '南怡岛春川游（10小时；新预订的船票在现场另付，标明含船票时所做的预订仍包含船票）'],
  dmz: ['DMZ & Paju Day Tour (the main sites have closing days, so please ask us before you choose a date)', 'DMZ·파주 투어(주요 장소가 쉬는 날이 있으니 날짜를 정하기 전에 물어봐 주세요)', 'DMZ・坡州1日ツアー（主な見学先に休みの日がありますので、日付を決める前にお問い合わせください）', 'DMZ坡州一日游（主要景点有关闭日，请在确定日期前咨询我们）'],
  'danyang-day': ['Danyang Day Tour from Seoul', '단양 투어(서울 출발)', '丹陽ツアー（ソウル発）', '丹阳一日游（首尔出发）'],
  'chuncheon-day': ['Chuncheon day trip by private van, without Nami Island', '춘천 당일 투어(남이섬 없이 춘천만)', '春川1日ツアー（南怡島なし）', '春川一日游（不含南怡岛）'],
  'sokcho-day': ['Sokcho and Seoraksan day trip from Seoul', '속초·설악산 당일 투어(서울 출발)', '束草・雪岳山1日ツアー（ソウル発）', '束草雪岳山一日游（首尔出发）'],
  'gangneung-day': ['Gangneung day trip from Seoul', '강릉 당일 투어(서울 출발)', '江陵1日ツアー（ソウル発）', '江陵一日游（首尔出发）'],
  'yongpyong-day': ['Yongpyong or Alpensia ski resort day trip from Seoul', '용평, 알펜시아 스키장 당일 투어(서울 출발)', '龍平・アルペンシアのスキー場1日ツアー（ソウル発）', '龙平或阿尔卑西亚滑雪场一日游（首尔出发）'],
  'high1-day': ['High1 ski resort day trip from Seoul', '하이원 스키장 당일 투어(서울 출발)', 'High1スキー場1日ツアー（ソウル発）', 'High1滑雪场一日游（首尔出发）'],
  'vivaldi-day': ['Vivaldi Park ski resort day trip from Seoul', '비발디파크 스키장 당일 투어(서울 출발)', 'ビバルディパークスキー場1日ツアー（ソウル発）', 'Vivaldi Park滑雪场一日游（首尔出发）'],
  'gyeongju-day': ['Gyeongju Day Tour from Seoul', '경주 투어(서울 출발)', '慶州ツアー（ソウル発）', '庆州一日游（首尔出发）'],
  'jeonju-day': ['Jeonju day trip from Seoul', '전주 당일 투어(서울 출발)', '全州1日ツアー（ソウル発）', '全州一日游（首尔出发）'],
  'busan-day': ['Busan City Day Tour (starts and ends in Busan, not Seoul)', '부산 시티 투어(서울이 아니라 부산에서 출발하고 끝남)', '釜山1日ツアー（ソウルではなく釜山発着）', '釜山一日游（从釜山出发并在釜山结束，不是首尔）'],
  'seoraksan-sokcho': ['Seoraksan & Sokcho Day Tour (from Seoul)', '설악산·속초 투어(서울 출발)', '雪岳山・束草ツアー（ソウル発）', '雪岳山束草一日游（首尔出发）'],
  'gyeongju-from-busan': ['Gyeongju Day Tour from Busan (starts and ends in Busan, not Seoul)', '부산 출발 경주 투어(서울이 아니라 부산에서 출발하고 끝남)', '釜山発 慶州ツアー（ソウルではなく釜山発着）', '釜山出发的庆州一日游（从釜山出发并在釜山结束，不是首尔）'],
  'suwon-folk-village': ['Suwon Hwaseong & Korean Folk Village Tour', '수원화성·한국민속촌 투어', '水原華城・韓国民俗村ツアー', '水原华城韩国民俗村一日游'],
  'majang-lake': ['Majang Lake Bridge & North Korea View Tour (8 hours; closed on Mondays and some holidays)', '마장호수 출렁다리·오두산 투어(8시간, 월요일과 일부 공휴일 휴무)', '馬場湖吊り橋・烏頭山ツアー（8時間、月曜と一部の祝日は休み）', '马场湖吊桥·乌头山一日游（8小时，周一和部分假日休息）'],
  'winter-snow': ['Winter Snow Park & Starlight Garden Tour (winter only)', '겨울 눈썰매·별빛정원 투어(겨울에만 운영)', '冬の雪遊び・星明かり庭園ツアー（冬のみ）', '冬季玩雪星光庭园一日游（仅限冬季）'],
};
export const AIRPORTS = {
  ICN: ['Incheon Airport', '인천공항', '仁川空港', '仁川机场'],
  GMP: ['Gimpo Airport', '김포공항', '金浦空港', '金浦机场'],
  PUS: ['Gimhae Airport (Busan)', '김해공항(부산)', '金海空港（釜山）', '金海机场（釜山）'],
  CJU: ['Jeju Airport', '제주공항', '済州空港', '济州机场'],
};
const SEOUL_CENTER = ['central Seoul (Myeongdong, Hongdae, Jongno, Yongsan)', '서울 도심(명동, 홍대, 종로, 용산)', 'ソウル中心部（明洞、弘大、鍾路、龍山）', '首尔市中心（明洞、弘大、钟路、龙山）'];
export const AREAS = {
  'seoul-central': ['ICN', SEOUL_CENTER],
  'seoul-gangnam': ['ICN', ['Gangnam, Jamsil or Songpa in Seoul', '서울 강남, 잠실, 송파', 'ソウルの江南、蚕室、松坡', '首尔江南、蚕室或松坡']],
  'suwon-yongin': ['ICN', ['Suwon or Yongin', '수원, 용인', '水原、龍仁', '水原或龙仁']],
  'gapyeong-nami': ['ICN', ['Gapyeong or Nami Island', '가평, 남이섬', '加平、南怡島', '加平或南怡岛']],
  chuncheon: ['ICN', ['Chuncheon', '춘천', '春川', '春川']],
  'pyeongchang-yongpyong': ['ICN', ['Pyeongchang, Yongpyong or Alpensia', '평창, 용평, 알펜시아', '平昌、龍平、アルペンシア', '平昌、龙平或阿尔卑西亚']],
  sokcho: ['ICN', ['Sokcho', '속초', '束草', '束草']],
  gangneung: ['ICN', ['Gangneung', '강릉', '江陵', '江陵']],
  busan: ['ICN', ['Busan', '부산', '釜山', '釜山']],
  'busan-metro': ['PUS', ['the city of Busan', '부산 시내', '釜山市内', '釜山市内']],
  'gimpo-seoul-central': ['GMP', SEOUL_CENTER],
  'gimpo-seoul-gangnam': ['GMP', ['Gangnam in Seoul', '서울 강남', 'ソウルの江南', '首尔江南']],
  'jeju-metro': ['CJU', ['the city of Jeju', '제주 시내', '済州市内', '济州市区']],
};
// 가격표의 값과 손님이 /charter 에서 보는 값이 다르다(화면은 거리 공식으로 센다. 속초도 같은 까닭으로 뺐다). 맞출 때까지 안내하지 않고 사람에게 넘긴다(MANUAL_HANDOFF).
export const HELD_PRICES = ['sokcho', 'gimpo-seoul-central', 'gimpo-seoul-gangnam', 'jeju-metro'];
/**
 * 값이 하나로 정해진 당일 투어(2026-12-25). 예약 화면(/tours)에 있는 투어만이고, 문장 안에 "차 1대, 최대 7명"과 값이 오르는 때가 함께 있어
 * 인원을 잘못 읽어도 틀린 약속이 되지 않는다. 차터, 공항, 스키장, 화면에 없는 투어의 값은 여전히 QUOTE-1(support-chat.js)이 답한다.
 */
export const CHAT_PRICE_TOURS = ['seoul-city', 'seoul-suburb', 'nami-chuncheon', 'dmz', 'danyang-day', 'gyeongju-day', 'busan-day', 'seoraksan-sokcho', 'gyeongju-from-busan', 'suwon-folk-village', 'winter-snow', 'majang-lake'];
const NIGHT = '{num:extra_charges.night_surcharge_percent}';

/** @param {Array<{key: string, kind: 'tour'|'airport', amountKRW: number, amountUSD: number}>} rows */
export function priceEntries(rows, spec, day = koreanDay()) {
  const { night_surcharge_from: FROM, night_surcharge_last: LAST } = spec.extra_charges;
  return rows.flatMap(({ key, kind, amountKRW, amountUSD }) => {
    // 겨울 투어처럼 마지막 날이 있으면(예약 달력도 이 칸을 읽는다) 그 뒤에는 값을 말하지 않는다.
    const last = spec.course_tour_prices?.[key]?.last_date;
    if (HELD_PRICES.includes(key) || (last && last < day)) return [];
    const id = `PRICE-${key.toUpperCase()}`;
    const won = `₩${amountKRW.toLocaleString('en-US')}`;
    const usd = `US$${amountUSD}`;
    if (kind === 'tour') {
      const name = TOURS[key];
      return name ? [{ id,
        en: `${name[0]}: ${won} (about ${usd}) per van for up to 7 guests. A larger vehicle, captain seats, extras or a pickup between ${FROM} and ${LAST} can raise the price.`,
        ko: `${name[1]}: 차량 1대(최대 7명) ${won}(약 ${usd})입니다. 더 큰 차량, 캡틴시트, 추가 서비스를 고르시거나 ${FROM}부터 ${LAST} 사이에 타시면 요금이 올라갈 수 있습니다.`,
        ja: `${name[2]}：車1台（最大7名）${won}（約${usd}）です。大きい車両、キャプテンシート、追加サービス、${FROM}から${LAST}までのご乗車では料金が上がることがあります。`,
        zh: `${name[3]}：每辆车（最多7人）${won}（约${usd}）。更大的车型、航空座椅、附加服务或在${FROM}至${LAST}之间上车，价格可能会提高。` }] : [];
    }
    const [airport, area] = AREAS[key] || [];
    if (!area) return [];
    const from = AIRPORTS[airport];
    const texts = {
      en: `Airport transfer from ${from[0]} to ${area[0]}: starts at ${won} (about ${usd}) per van, one way. A pickup between ${FROM} and ${LAST} adds ${NIGHT}%. Captain seats, a larger vehicle or extras also change the price.`,
      ko: `${from[1]}에서 ${area[1]}까지 공항 이동은 차량 1대 편도 ${won}(약 ${usd})부터입니다. ${FROM}부터 ${LAST} 사이에 타시면 ${NIGHT}%가 더해지고, 캡틴시트, 더 큰 차량, 추가 서비스를 고르셔도 요금이 달라집니다.`,
      ja: `${from[2]}から${area[2]}までの空港送迎は、車1台片道${won}（約${usd}）からです。${FROM}から${LAST}までのご乗車は${NIGHT}%加算され、キャプテンシート、大きい車両、追加サービスでも料金が変わります。`,
      zh: `从${from[3]}到${area[3]}的机场接送，每辆车单程${won}（约${usd}）起。${FROM}至${LAST}之间上车加收${NIGHT}%，航空座椅、更大的车型或附加服务也会使价格变动。`,
    };
    const filled = Object.entries(texts).map(([lang, text]) => [lang, fillManualText(text, spec)]);
    return filled.every(([, text]) => text) ? [{ id, ...Object.fromEntries(filled) }] : [];
  });
}
