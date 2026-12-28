/**
 * 손님 응대 매뉴얼 (2026-12-23). AI 답 초안(WhatsApp·회사 메일)과 홈페이지 챗봇(support-chat.js)이 쓸 수 있는 사실은 여기와 가격표뿐이다.
 * 챗봇은 여기 문장을 사람 확인 없이 손님에게 바로 보낸다. 한 곳을 고치면 셋이 함께 바뀐다.
 *
 * 고치는 법: 한 항목 = 사실 하나. ko·en 과 support-manual-ja-zh.js 의 ja·zh 를 함께 고친다. AI 는 en 을 읽고 고른다.
 *  - 더하는 답은 support-manual-more.js 에 네 언어를 한 줄로 쓴다. 근거와 읽은 날(checked), 다시 읽을 날(recheck), 저절로 빠지는 날(until)을 함께 적는다.
 *  - 정했지만 화면에 아직 없는 일은 support-manual-next.js 에 둔다. 화면이 바뀌는 PR 에서 켠다.
 *  - 금액·할증·마감 숫자는 적지 않는다. {krw:…} {usd:…} {num:…} {time:…} 칸이 가격표(api/_pricing_spec.json)와 booking-cutoff.js 를 읽는다.
 *  - ko, en 과 support-manual-ja-zh.js 의 글은 손님에게 나가는 문장 그대로다. AI 는 번호만 고르고 글을 쓰지 않는다(support-manual-draft.js).
 *  - 한 문장만 떼어 읽어도 맞아야 한다: 어느 상품 이야기인지, 예외가 무엇인지 그 항목 안에 적는다. AI 가 엉뚱한 번호를 골라도 틀린 약속이 되지 않게 하려는 것이다.
 *  - 마감은 "N시간 이상 전"으로 쓴다(딱 N시간 남았을 때는 된다: booking-cutoff.js, _refund-policy.js).
 *  - src = 그 사실이 적힌 파일. 화면이 바뀌면 여기도 바꾼다.
 *  - 아직 정하지 않은 것, 화면마다 다른 것은 항목으로 쓰지 않고 MANUAL_HANDOFF 에 둔다 → AI 는 답하지 않고 사람에게 넘긴다.
 *  - 이 저장소는 공개다. 기사 금액·원가·내부 연락처·손님 정보는 적지 않는다.
 */
import { CHARTER_VEHICLE_CUTOFF_HOURS, CONCERT_VAN_CUTOFF_HOURS, TOUR_CUTOFF_HOURS } from './booking-cutoff.js';
import { loadInquiryPricingSpec } from './inquiry-quote.js';
import { LUGGAGE_MANUAL } from '../../src/lib/luggageAdvice.js';
import { REFUND_DAYS } from '../../src/lib/refundDays.js';
import { MANUAL_JA_ZH } from './support-manual-ja-zh.js';
import { MANUAL_MORE } from './support-manual-more.js';
import { MANUAL_NEXT } from './support-manual-next.js';
import { HELP_TEXT } from './support-manual-help.js';
import { placeFeeKrw } from './place-facts.js';
import { MANUAL_SHORT } from './support-manual-short.js';
import { AI_PLANNER_FULL_USD } from './pricing.js';
import { WHATSAPP_NUMBER } from '../../src/lib/contactInfo.js';

export const MANUAL_TOPICS = {
  tour: '투어', charter: '차터', airport: '공항 픽업', concert: '공연 밴', vehicle: '차와 짐', payment: '결제',
  cancel: '취소와 환불', change: '예약 변경', meeting: '만나는 곳', food: '음식', planner: 'AI 플래너', contact: '연락과 회사', travel: '한국 여행', help: '사고와 문제',
};

const entry = (id, topic, q, ko, en, src) => ({ id, topic, q, ko, en, src });

export const SUPPORT_MANUAL = [
  // ── 투어 ──
  entry('TOUR-1', 'tour', '투어 가격은 1인당인가요?', '당일 투어는 1인당이 아니라 차량 1대 요금이고, 손님 일행만 이용하십니다(최대 7명). 일행이 더 많으시면 더 큰 차량으로 안내해 드리며 요금이 달라집니다. 서울 나이트투어는 1인당 요금입니다.',
    'Day tours are priced per vehicle, not per person, for your own group of up to 7 guests. A larger group takes a larger vehicle at a different price. The Seoul Night Tour is priced per person.', ['src/data/tours.ts', 'src/sections/home/homeCopy.ts']),
  entry('TOUR-2', 'tour', '투어 가격에 무엇이 들어 있나요?', '당일 투어 요금(서울 나이트투어 제외)에는 전용 차량, 영어가 가능한 기사, 유류비, 통행료, 주차비가 포함됩니다. 식사, 관광지 입장권, 음료, 쇼핑은 포함되지 않습니다. 남이섬 배표는 담당자가 확인해 드리겠습니다.',
    'Day tour prices (not the Seoul Night Tour) include a private van, an English-speaking driver, fuel, tolls and parking. Meals, attraction tickets, drinks and shopping are not included. For the Nami Island ferry ticket, our team will check for you.', ['src/data/tours.ts', 'api/_pricing_spec.json']),
  entry('TOUR-3', 'tour', '가이드가 함께 가나요?', '당일 투어에는 기사가 함께하고 가이드는 포함되지 않습니다. 면허가 있는 가이드는 하루 {krw:extra_charges.licensed_guide_per_day}에 추가하실 수 있으며, 하루 단위라 짧게 이용하셔도 금액이 같습니다. 가능한 가이드가 있는지는 담당자가 확인해 드립니다. 스타리아와 스프린터는 가이드가 선택입니다.',
    'Day tours come with a driver, not a tour guide. A licensed guide can be added for {krw:extra_charges.licensed_guide_per_day} per day. Guides are booked by the day, so the price is the same for a shorter time. Our team will check whether a guide is available. With a Staria or a Sprinter the guide is optional.', ['api/_pricing_spec.json', 'src/data/tours.ts', '운영자 결정 2026-12-23']),
  entry('TOUR-4', 'tour', '일본어나 중국어 기사도 되나요?', '기사는 영어를 합니다. 일본어나 중국어를 하는 기사는 추가 요금 없이 요청하실 수 있으며, 가능한 기사가 있을 때 배정해 드립니다.',
    'Drivers speak English. A Japanese- or Chinese-speaking driver can be requested at no extra charge and depends on availability.', ['api/_pricing_spec.json']),
  entry('TOUR-5', 'tour', '투어는 언제까지 예약할 수 있나요?', '당일 투어와 서울 나이트투어는 날짜가 열려 있으면 투어 전날까지(한국 시각) 온라인으로 예약하실 수 있습니다. 당일 예약은 저희에게 알려 주시면 담당자가 확인하겠습니다.',
    'Day tours and the Seoul Night Tour can be booked online up to the day before the tour (Korea time), if the date is still open. For a booking on the same day, please write to us and our team will check.', ['api/_shared/booking-cutoff.js']),
  entry('TOUR-6', 'tour', '서울 종일 투어는 어디를 가나요?', '서울 시티 종일 투어는 경복궁, 북촌 한옥마을, 인사동과 익선동, 명동, 남산서울타워, 광장시장, 반포한강공원을 돌며 약 9시간 걸립니다. 경복궁은 화요일에 휴무이고, 화요일이 공휴일이면 열고 공휴일이 끝난 첫날에 쉽니다. 차량은 남산서울타워까지 올라갈 수 없어 케이블카나 순환버스로 갈아타시며, 그 요금은 따로 내십니다. 남산서울타워 전망대는 2027년 1월부터 3월까지 공사로 문을 닫습니다.',
    'Seoul City Full-Day Tour: Gyeongbokgung Palace, Bukchon Hanok Village, Insadong and Ikseondong, Myeongdong, N Seoul Tower, Gwangjang Market and Banpo Hangang Park, about 9 hours. Gyeongbokgung Palace is closed on Tuesdays; if a Tuesday is a public holiday, it opens and closes on the first day after the holiday instead. The van cannot drive up to N Seoul Tower, so you change to the cable car or shuttle bus, which you pay separately. The N Seoul Tower observatory is closed for renovation from January to March 2027.', ['src/data/tours.ts', 'PR #1627', 'english.visitkorea.or.kr (2026-12-23)']),
  entry('TOUR-7', 'tour', '서울 투어는 어디서 태워 주나요?', '서울 시티 종일 투어는 서울 시내 호텔(명동, 강남, 홍대, 종로)로 모시러 갑니다. 시외에서 타시는 경우는 따로 견적해 드립니다.',
    'For the Seoul City Full-Day Tour we pick you up at hotels in Seoul (Myeongdong, Gangnam, Hongdae, Jongno). Pickup outside the city is quoted separately.', ['src/data/tours.ts']),
  entry('TOUR-8', 'tour', 'DMZ 투어는 어디를 가나요?', 'DMZ·파주 투어는 임진각 평화공원, 평화곤돌라, 오두산 통일전망대, 점심, 파주 프리미엄 아울렛을 돌며 약 9시간 걸립니다. 제3땅굴, 도라전망대, 도라산역은 가지 않습니다. 그곳은 개인 차량이 들어갈 수 없고 임진각에서 파주시 셔틀버스로만 갈 수 있습니다. 곤돌라 표와 점심은 투어 요금에 들어 있지 않아 따로 내십니다(곤돌라 요금은 투어 페이지에 있습니다). 평일 공휴일, 1월 1일, 설과 추석 연휴, 곤돌라 점검일, 3·6·9·12월 월요일에는 쉽니다. 다른 월요일과, 월요일이 낀 공휴일이나 연휴의 다음 날에는 오두산이 쉬어서, 예약할 때 손님이 동의하시면 대신 마장호수로 갑니다.',
    'DMZ & Paju Day Tour: Imjingak Peace Park, the Peace Gondola, Odusan Unification Observatory, lunch and Paju Premium Outlets, about 9 hours. It does not visit the 3rd Tunnel, Dora Observatory or Dorasan Station: only the Paju City shuttle bus from Imjingak can enter. Gondola tickets and lunch are paid separately (gondola price: tour page). It does not run on weekday public holidays, January 1, Seollal, Chuseok, gondola inspection days, or Mondays in March, June, September and December. On other Mondays and the day after holidays that include a Monday, Odusan is closed, so we go to Majang Lake if you agree.', ['src/data/tours.ts', 'dmzgondola.com']),
  entry('TOUR-9', 'tour', 'DMZ 는 쉬는 날이 있나요?', 'DMZ·파주 투어는 평일 공휴일, 1월 1일, 설과 추석 연휴, 곤돌라 점검일(2027년 1월 18~20일)과 3·6·9·12월 월요일에 쉽니다. 다른 월요일과, 월요일이 낀 공휴일이나 연휴의 다음 날에는 오두산이 쉬어서, 같은 값으로 오두산 대신 마장호수 출렁다리에 가는 길을 예약 화면에서 여쭤봅니다. 이 길에는 오두산의 북한 전망이 없습니다. 강한 바람 같은 날씨에는 곤돌라가 갑자기 멈출 수도 있습니다.',
    'The DMZ & Paju tour does not run on weekday public holidays, January 1, over the Seollal and Chuseok holidays, on the gondola inspection days (January 18 to 20, 2027), or on Mondays in March, June, September and December. On other Mondays, and on the day after a holiday period that includes a Monday, Odusan is closed, so the booking page offers a route to Majang Lake Suspension Bridge instead, at the same price. That route does not include the view into North Korea from Odusan. The gondola can also stop at short notice in bad weather such as strong wind.', ['api/_shared/closed-days.js', 'dmzgondola.com']),
  entry('TOUR-10', 'tour', 'DMZ 에 여권이 필요한가요?', '외국인은 여권을, 한국 국적이신 분은 신분증을 가져와 주세요. 사본이나 사진 말고 실물이 필요합니다. 평화곤돌라로 민통선 안에 들어갈 때 보안서약서를 쓰고 신분증이나 여권을 보여야 합니다. 곤돌라 공식 안내에는 국적 제한이 나와 있지 않으며, 들어갈 때 군에서 신분을 확인합니다.',
    'Foreign visitors need their passport, and Korean nationals need their ID card. Please bring the original, not a copy or a photo. You sign a security pledge and show it to ride the Peace Gondola into the Civilian Control Zone. The official visitor guide of the gondola names no limit by nationality, and the military checks each ID at the entry.', ['dmzgondola.com', 'VisitKorea']),
  entry('TOUR-11', 'tour', '남이섬 투어는 어디를 가나요?', '남이섬·춘천 투어는 남이섬, 쁘띠프랑스, 춘천(닭갈비)을 도는 10시간 투어입니다. 배표(왕복 1인 {krw:single_tour_prices.nami-chuncheon.onsite_ferry_per_person})는 포함되지 않으며 현장에서 내시면 됩니다. 가격이 바뀌기 전에 \'배표 포함\'으로 예약하신 분은 그대로 포함입니다. 10시간이 지난 추가 시간은 차량 1대당 1시간에 {krw:single_tour_prices.nami-chuncheon.onsite_overtime_per_hour}이고 역시 현장에서 내십니다.',
    'Nami Island & Chuncheon Tour: Nami Island, Petite France and Chuncheon for dakgalbi (spicy chicken), 10 hours. The ferry ticket ({krw:single_tour_prices.nami-chuncheon.onsite_ferry_per_person} per person, round trip) is not included and is paid on site. If you booked before the price change, when the ferry was listed as included, it is still included in your booking. Extra time after 10 hours is {krw:single_tour_prices.nami-chuncheon.onsite_overtime_per_hour} per hour per vehicle, also paid on site.', ['src/data/tours.ts', 'api/_pricing_spec.json', '운영자 결정 2026-12-23']),
  entry('TOUR-12', 'tour', '단양, 강화, 경주 투어는 어디를 가나요?', '단양, 강화, 경주 투어는 모두 서울에서 출발해 서울로 돌아옵니다. 단양(약 11시간): 도담삼봉, 단양강 잔도, 만천하스카이워크, 고수동굴. 강화(약 9시간): 전등사, 광성보, 동막해변. 서울 출발 경주(부산 출발 경주 투어와 다른 상품이며, 서울에서 편도 약 4시간을 차로 가는 아주 긴 하루이며, 시간은 담당자가 확인해 드립니다): 불국사, 석굴암, 대릉원, 동궁과 월지.',
    'Round trips from Seoul. Danyang (about 11 hours): Dodamsambong, Danyang River cliff trail, Mancheonha Skywalk, Gosu Cave. Ganghwa (about 9 hours): Jeondeungsa Temple, Gwangseongbo Fortress, Dongmak Beach. Gyeongju from Seoul (a different tour from the Gyeongju tour that starts in Busan; a very long day with about 4 hours of driving each way from Seoul; our team will confirm the times): Bulguksa, Seokguram, Daereungwon, Donggung Palace and Wolji Pond.', ['src/data/tours.ts']),
  entry('TOUR-13', 'tour', '부산 투어는 서울에서 출발하나요?', '부산 시티 투어는 부산 안에서 진행되며 서울에서 출발하지 않습니다. 감천문화마을, 자갈치시장, 용두산공원, 광안리, 해운대를 돌며 약 10시간 걸립니다. 자갈치시장은 매월 첫째·셋째·다섯째 화요일에 쉽니다.',
    'The Busan City Day Tour runs within Busan and does not start in Seoul: Gamcheon Culture Village, Jagalchi Market, Yongdusan Park, Gwangalli and Haeundae, about 10 hours. Jagalchi Market is closed on the first, third and fifth Tuesdays of the month.', ['src/data/tours.ts', 'visitbusan.net (2026-12-23)']),
  entry('TOUR-14', 'tour', '서울 나이트투어는 어떤가요?', '서울 나이트투어는 1인 US${usd:fixed_usd_products.tour_seoul_night.unit_price_usd}이고, 오후 6시에 출발해 약 5시간 걸립니다. 북악스카이웨이, 반포한강공원, 해방촌을 거쳐 명동에서 끝납니다. 반포 무지개분수는 3월 중순부터 10월까지만 운영합니다.',
    'Seoul Night Tour: US${usd:fixed_usd_products.tour_seoul_night.unit_price_usd} per person, starts at 6 PM, about 5 hours. Bukak Skyway, Banpo Hangang Park, Haebangchon, ending in Myeongdong. The Banpo Rainbow Fountain runs only from mid-March to October.', ['src/data/tours.ts', 'api/_pricing_spec.json', 'PR #1627']),
  entry('TOUR-15', 'tour', '투어가 예정보다 길어지면 돈을 더 내나요?', '당일 투어 요금에는 안내된 일정에 걸리는 시간이 포함되어 있습니다. 손님이 더 원하신 시간만 차량 1대 기준 1시간에 스타리아 {krw:extra_charges.overtime_per_hour}, 스프린터 {krw:vehicles.sprinter.metro_charter.overtime_hourly}이 추가됩니다.',
    'For day tours, the time for the listed itinerary is included in the price. Only extra time that you ask for is charged, per vehicle and hour: {krw:extra_charges.overtime_per_hour} for a Staria, {krw:vehicles.sprinter.metro_charter.overtime_hourly} for a Sprinter.', ['운영자 결정 2026-12-23', 'api/_pricing_spec.json']),
  entry('TOUR-16', 'tour', '나이트투어는 다른 손님과 함께 타나요?', '서울 나이트투어는 다른 손님과 함께 타시는 투어이고, 1인 US${usd:fixed_usd_products.tour_seoul_night.unit_price_usd}, 최소 3명, 최대 7명입니다. 투어 이틀 전까지 3명이 모이지 않으면 미리 알려 드리고, 날짜를 바꾸시거나 전액 환불받으실 수 있습니다. 그 밖의 투어와 차터는 손님 일행만 이용하십니다.',
    'You share the Seoul Night Tour with other guests: US${usd:fixed_usd_products.tour_seoul_night.unit_price_usd} per person, at least 3 and at most 7 guests. If fewer than 3 guests have joined by two days before the tour, we let you know, and you can change the date or get a full refund. Our other tours and charters are for your own group only.', ['운영자 결정 2026-12-23']),
  entry('TOUR-17', 'tour', '한복을 빌릴 수 있나요?', '투어를 예약하실 때 한복 대여를 함께 신청하실 수 있습니다. 1인당 2시간 대여에 {krw:addon.hanbok_rental}이고, 예약 금액에는 들어 있지 않으며 현장에서 내십니다. 이미 예약하셨다면 인원을 알려 주세요. 담당자가 확인하겠습니다.',
    'You can request a hanbok rental when you book a tour: {krw:addon.hanbok_rental} per person for 2 hours. It is not included in the booking total and is paid on site. If you have already booked, please tell us how many people and our team will check.', ['api/_pricing_spec.json', 'src/components/tours/TourBookingDialog.tsx', '운영자 결정 2026-12-23']),
  entry('TOUR-18', 'tour', '설악산, 부산 출발 경주, 수원, 겨울 눈 투어는 어디를 가나요?', '설악산·속초(서울 출발, 약 11시간 30분): 설악산 국립공원, 속초관광수산시장, 낙산사. 부산 출발 경주(부산에서 출발해 부산으로 돌아옴, 약 10시간): 불국사, 황리단길, 대릉원과 첨성대, 월정교, 동궁과 월지. 석굴암은 가지 않으며, 서울 출발 경주 투어와 값과 들르는 곳이 다릅니다. 수원화성·한국민속촌(서울 출발, 약 9시간): 한국민속촌, 화성행궁과 수원화성, 스타필드 수원 별마당도서관. 겨울 눈썰매·별빛정원(서울 출발, 약 10시간, 2027년 2월 14일까지): 비발디파크 스노위랜드, 아침고요수목원. 입장권은 모두 별도입니다.',
    'Seoraksan & Sokcho (from Seoul, about 11 hours 30 minutes): Seoraksan National Park, Sokcho Tourist & Fishery Market, Naksansa Temple. Gyeongju from Busan (starts and ends in Busan, about 10 hours): Bulguksa, Hwangridan-gil, Daereungwon and Cheomseongdae, Woljeonggyo Bridge, Donggung Palace and Wolji Pond. It does not go to Seokguram, and its price and stops differ from the Gyeongju tour from Seoul. Suwon Hwaseong & Korean Folk Village (from Seoul, about 9 hours): Korean Folk Village, Hwaseong Haenggung and Suwon Hwaseong, Starfield Library. Winter Snow Park & Starlight Garden (from Seoul, about 10 hours, until February 14, 2027): Vivaldi Park Snowyland, Garden of Morning Calm. Entry tickets are extra for all four.', ['src/data/tours.ts']),

  // ── 차터 ──
  entry('CHAR-1', 'charter', '차터는 어떤 서비스인가요?', '차터는 기사가 있는 전용 차량을 이용하시는 서비스이고, 일정은 손님이 정하십니다. 직접 운전하는 렌터카가 아닙니다.',
    'A charter is a private van with a driver, and you decide the itinerary. It is not a self-drive rental.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-2', 'charter', '정해진 시간을 넘기면요?', '차터는 예약하신 시간을 넘기면 차량 1대 기준 1시간에 스타리아 {krw:extra_charges.overtime_per_hour}, 스프린터 {krw:vehicles.sprinter.metro_charter.overtime_hourly}이 추가됩니다.',
    'If a charter runs over the booked time, each extra hour costs {krw:extra_charges.overtime_per_hour} for a Staria and {krw:vehicles.sprinter.metro_charter.overtime_hourly} for a Sprinter, per vehicle.', ['api/_pricing_spec.json', '운영자 결정 2026-12-23']),
  entry('CHAR-3', 'charter', '밤에는 더 비싼가요?', '차터와 공항 이동은 {time:extra_charges.night_surcharge_from}부터 {time:extra_charges.night_surcharge_last} 사이에 타시면 차량 요금에 {num:extra_charges.night_surcharge_percent}%의 야간 할증이 더해집니다. 콘서트 전용 밴에는 야간 할증이 없습니다.',
    'Charter and airport pickups between {time:extra_charges.night_surcharge_from} and {time:extra_charges.night_surcharge_last} add a {num:extra_charges.night_surcharge_percent}% night surcharge to the vehicle fare. The Concert Private Van has no night surcharge.', ['src/components/charter/CharterSeoInfo.tsx', 'api/_shared/charter-extras.js']),
  entry('CHAR-4', 'charter', '차터는 언제까지 예약할 수 있나요?', '차터와 공항 이동은 탑승까지 {num:cutoff.tour}시간 이상 남아 있으면 온라인으로 예약하실 수 있고, 경로에 따라 {num:cutoff.charter}시간 이상만 남아도 됩니다. 원하시는 시각에 예약이 되는지는 cocotripkr.com/charter 에 나옵니다. 콘서트 전용 밴은 왕복이면 호텔 픽업, 귀가만이면 공연 시작까지 {num:cutoff.concert}시간 이상 남아 있어야 합니다.',
    'Charters and airport transfers can be booked online {num:cutoff.tour} hours or more before pickup, and on some routes {num:cutoff.charter} hour or more before. cocotripkr.com/charter shows whether your pickup time can still be booked. The Concert Private Van needs {num:cutoff.concert} hours or more before the hotel pickup (round trip) or the show start (return after the show).', ['api/_shared/booking-cutoff.js']),
  entry('CHAR-5', 'charter', '어떻게 예약하나요?', 'cocotripkr.com/charter 에서 서비스, 날짜, 인원, 차량, 경로를 고르시면 바로 가격이 나옵니다. 가격은 회원 가입 없이 보실 수 있습니다. 버스나 가격이 나오지 않는 경로는 따로 견적해 드립니다.',
    'Go to cocotripkr.com/charter, choose the service, date, party size, vehicle and route, and the price appears right away. No account is needed to see the price. Buses, and any route that shows no price, are quoted individually.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-6', 'charter', '중간에 들를 곳을 넣을 수 있나요?', '도시 간 이동과 여러 날 차터는 예약하시기 전에 차터 화면에서 들를 곳을 추가하실 수 있고, 그 경로로 가격이 다시 계산됩니다. 공항 이동이나 하루 차터는 들를 곳을 알려 주시면 담당자가 확인하겠습니다.',
    'For a city-to-city transfer or a multi-day charter, you can add stops on the charter page before you book, and the price is recalculated for that route. For an airport transfer or a one-day charter, please tell us the stops and our team will check.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-7', 'charter', '여러 날 일정도 되나요?', '서울, 경주, 부산처럼 여러 도시를 도는 여러 날 일정은 차터로 이용하실 수 있습니다. 차터 요금에는 차량, 기사, 유류비, 통행료, 주차비가 포함되고 호텔, 식사, 입장료는 포함되지 않습니다. 가격은 cocotripkr.com/charter 에서 보시거나, 날짜, 도시, 인원을 알려 주시면 견적해 드립니다.',
    'For a trip of several days across several cities, such as Seoul, Gyeongju and Busan, you can book a charter. The charter price includes the vehicle, the driver, fuel, tolls and parking. Hotels, meals and entrance fees are not included. See the price on cocotripkr.com/charter, or send us your dates, cities and party size for a quote.', ['src/components/charter/CharterSeoInfo.tsx', 'api/_pricing_spec.json', '운영자 결정 2026-12-23']),
  entry('PASS-1', 'tour', '올인원 패스는 얼마이고 무엇이 들어 있나요?', '올인원 패스의 짜여진 코스는 서울에서 단양, 전주, 경주를 거쳐 부산에서 끝나는 {num:all_in_one_pass.days}일 일정입니다. {num:all_in_one_pass.example_guests}명이 큰 캐리어 6개까지 싣고 스타리아로 함께 가시면 모두 US${num:all_in_one_pass.example_total_usd}, 1인 US${num:all_in_one_pass.example_per_guest_usd}입니다. 인원이 적으면 1인 금액이 올라갑니다. 더 큰 쏠라티 리무진은 요금이 더 높고 손님 {num:all_in_one_pass.solati_max_guests}명, 큰 캐리어 {num:all_in_one_pass.solati_max_large_suitcases}개까지이고, 넘으면 따로 견적해 드립니다. 전용 차량, 기사, 유류비, 통행료, 주차비, 면허 가이드, 일정에 표시된 입장권이 포함되고 호텔, 식사, 한복 대여, 체험, 여행자 보험은 포함되지 않습니다. 일행의 가격은 cocotripkr.com/tours/all-in-one-pass 에서 보실 수 있습니다. 온라인으로 결제하지 않고, 담당자가 날짜, 차량, 가이드를 먼저 확인해 드립니다.',
    'All-in-One Pass, planned course: {num:all_in_one_pass.days} days from Seoul via Danyang, Jeonju and Gyeongju to Busan. For {num:all_in_one_pass.example_guests} guests with up to 6 large suitcases in a Staria it is US${num:all_in_one_pass.example_total_usd} in total, US${num:all_in_one_pass.example_per_guest_usd} per person. A smaller group pays more per person. The larger Solati limousine costs more and takes up to {num:all_in_one_pass.solati_max_guests} guests and {num:all_in_one_pass.solati_max_large_suitcases} large suitcases; beyond that we quote separately. Included: private vehicle, driver, fuel, tolls, parking, licensed guide and the entrance tickets marked in the schedule. Not included: hotels, meals, hanbok rental, activities and travel insurance. See the price for your group at cocotripkr.com/tours/all-in-one-pass. No online payment: our team first checks the dates, vehicle and guide.', ['src/data/allInOnePass.ts', 'api/_pricing_spec.json', '운영자 결정 2026-12-24']),
  entry('CHAR-8', 'charter', '낸 뒤에 가격이 바뀌나요?', '차터와 공항 이동의 정해진 요금은 결제 후 바뀌지 않으며, 예약보다 더 쓰신 시간과 공항에서 무료 대기 약 90분을 넘긴 시간만 따로 추가됩니다. 결제 화면에 추정가라고 나온 경우(일부 공항 이동 포함)만, 실제 거리나 시간이 10% 넘게 다르면 이용 후 차액을 돌려드리거나 추가로 받습니다. 하루 투어 최저 요금은 하루 정액이라 더 짧게 다녀와도 차액을 돌려드리지 않습니다. 이 조건은 결제 화면에서 먼저 동의하시게 됩니다.',
    'For a charter or an airport transfer, a fixed price does not change after payment; only extra time is charged separately: time beyond the booking, or airport waiting beyond the free 90 minutes or so. Only if the payment page says that your price is an estimate (this includes some airport transfers) is it settled afterwards: if the real distance or time differs by more than 10%, the difference is refunded or charged after the trip. The day tour minimum is a flat day price, so a shorter drive gives no money back. You agree to this on the payment page first.', ['src/components/charter/CharterSeoInfo.tsx', 'src/i18n/locales/en.json']),
  entry('CHAR-9', 'charter', '차터는 몇 시간부터 이용할 수 있나요?', '기사가 있는 차터는 최소 4시간부터 이용하실 수 있습니다. 공항 이동, 도시 간 이동, 콘서트 전용 밴은 해당되지 않습니다. 날짜, 시간, 경로, 인원을 알려 주시면 견적해 드립니다.',
    'A charter with a driver starts from 4 hours. This does not apply to airport transfers, city-to-city transfers or the Concert Private Van. Send us the date, the hours, the route and the party size for a quote.', ['운영자 결정 2026-12-23']),

  // ── 공항 픽업 ──
  entry('AIR-1', 'airport', '어느 공항에서 되나요?', '인천, 김포, 부산(김해), 제주 공항에서 이용하실 수 있고, 편도입니다. 정해진 요금이 있는 경로도 있고, 추정가가 나오는 경로도 있습니다. 가격은 cocotripkr.com/charter 에 나옵니다.',
    'We serve Incheon, Gimpo, Busan (Gimhae) and Jeju airports. Transfers are one way. Some routes have a fixed price and others show an estimate; you see the price on cocotripkr.com/charter.', ['src/components/charter/CharterSeoInfo.tsx', 'api/_pricing_spec.json']),
  entry('AIR-2', 'airport', '공항에서 기사를 어디서 만나나요?', '공항 픽업은 기사가 도착층 로비의 정해진 출구에서 기다립니다. 인천공항 1터미널은 10번 출구, 2터미널은 6번 출구, 김포공항 국제선은 2번 출구입니다. 김포공항 국내선, 부산(김해)공항, 제주공항이나 이름 팻말 서비스를 추가하신 예약은 만나는 곳을 담당자가 알려 드립니다.',
    'For an airport pickup, your driver waits in the arrivals hall at a fixed exit: Exit 10 at Incheon Terminal 1, Exit 6 at Incheon Terminal 2 and Exit 2 at the Gimpo international terminal. For the Gimpo domestic terminal, Busan (Gimhae) or Jeju airport, or a booking with the name board service, our team tells you where to meet.', ['src/components/charter/CharterSeoInfo.tsx', '운영자 결정 2026-12-23']),
  entry('AIR-3', 'airport', '비행기가 늦으면요?', '공항 픽업은 편명을 알려 주시면 도착 시각을 확인합니다. 도착 후 약 90분까지 무료로 기다리고, 그 뒤에는 차량 1대 기준 1시간에 스타리아 {krw:extra_charges.overtime_per_hour}, 스프린터 {krw:vehicles.sprinter.metro_charter.overtime_hourly}입니다.',
    'For an airport pickup, share your flight number and we check the arrival time. Waiting is free for up to about 90 minutes after arrival. After that each hour costs {krw:extra_charges.overtime_per_hour} for a Staria and {krw:vehicles.sprinter.metro_charter.overtime_hourly} for a Sprinter, per vehicle.', ['src/components/booking/BookingInfoForm.tsx', '운영자 결정 2026-12-23']),
  entry('AIR-4', 'airport', '이름 팻말을 들고 있나요?', '공항 픽업에서 이름 팻말을 들고 마중하는 서비스는 {krw:extra_charges.airport_picket_service}이 추가됩니다. 세관을 나오시는 도착 출구에서 성함을 들고 기다립니다.',
    'For an airport pickup, meet and greet with a name board costs {krw:extra_charges.airport_picket_service} extra. Staff waits at the arrival exit after customs with your name.', ['api/_pricing_spec.json', 'src/components/booking/BookingInfoForm.tsx']),
  entry('AIR-5', 'airport', '무엇을 알려 드려야 하나요?', '공항 픽업에는 편명, 터미널, 도착 시각, 인원, 짐 개수와 크기, 호텔 이름이나 주소를 알려 주세요.',
    'For an airport pickup please send: flight number, terminal, arrival time, number of passengers, number and size of bags, and the hotel name or address.', ['src/components/booking/BookingInfoForm.tsx']),

  // ── 공연 밴 ──
  entry('SHOW-1', 'concert', '공연 밴은 어떤 서비스인가요?', '콘서트 전용 밴은 서울 호텔과 공연장을 오가는 전용 차량입니다. 공연 후 귀가만 또는 왕복을 고르실 수 있습니다. 1명이든 7명이든 차량 1대 요금이 같으며, 가격은 cocotripkr.com/charter 에서 공연을 고르시면 나옵니다.',
    'The Concert Private Van is a private van between your hotel in Seoul and the concert venue: return after the show, or round trip. The price is per van, the same for 1 to 7 people, and appears on cocotripkr.com/charter after you choose the concert.', ['src/i18n/locales/en.json', 'api/_pricing_spec.json']),
  entry('SHOW-2', 'concert', '공연 표도 파나요?', '콘서트 전용 밴은 차량만 제공하는 서비스이며, 공연 표는 판매하지 않습니다.', 'The Concert Private Van is the ride only; we do not sell concert tickets.', ['src/i18n/locales/en.json']),
  entry('SHOW-3', 'concert', '공연 밴 가격에 무엇이 들어 있나요?', '콘서트 전용 밴 요금에는 통행료, 주차비, 공연이 끝날 때까지 기다리는 시간이 포함됩니다.',
    'The Concert Private Van price includes tolls, parking and waiting until the show ends.', ['src/i18n/locales/en.json']),
  entry('SHOW-4', 'concert', '공연 밴은 언제까지 예약하고 취소하나요?', '콘서트 전용 밴은 왕복이면 호텔 픽업 {num:cutoff.concert}시간 이상 전, 공연 후 귀가만이면 공연 시작 {num:cutoff.concert}시간 이상 전까지 예약하실 수 있고, 이미 하신 예약의 무료 취소도 같은 때까지입니다. 이미 예약하신 공연이 취소되거나 날짜가 바뀐 경우에는 취소 마감이 적용되지 않습니다. 새 예약의 마감은 그대로입니다. 날씨, 항공편 취소, 질병 같은 긴급한 사정이 이유라면 저희에게 알려 주세요. 담당자가 확인하겠습니다.',
    'You can book the Concert Private Van {num:cutoff.concert} hours or more before the hotel pickup (round trip) or {num:cutoff.concert} hours or more before the show starts (return after the show), and you can cancel a booking free of charge up to the same time. If the concert you already booked for is cancelled or moved, the cancellation limit does not apply; the deadline for a new booking stays the same. If the reason is the weather, a cancelled flight or an emergency such as illness, please write to us and our team will check.', ['src/i18n/locales/en.json', 'api/_shared/booking-cutoff.js']),
  entry('SHOW-5', 'concert', '공연이 취소되면요?', '콘서트 전용 밴에만 해당합니다. 공연이 취소되거나 날짜가 바뀌면 밴 예약을 전액 환불해 드리거나 새 날짜로 옮겨 드립니다. 공항 이동 같은 다른 예약은 담당자가 따로 확인하겠습니다.',
    'This is for the Concert Private Van only: if the concert is cancelled or moved to another date, we refund the van booking in full or move it to the new date. For any other booking, such as an airport transfer, our team will check separately.', ['src/i18n/locales/en.json']),

  // ── 차와 짐 ──
  entry('CAR-1', 'vehicle', '차에 몇 명까지 타나요?', '기사를 뺀 탑승 인원은 스타리아 7인승(캡틴시트) 최대 6명, 스타리아 9인승 최대 7명, 스프린터 최대 15명입니다. 더 많으시면 버스로 따로 견적해 드립니다. 콘서트 전용 밴은 1대에 최대 {num:concert_van.max_passengers}명입니다.',
    'Passengers per vehicle, not counting the driver: Staria 7-seat with captain seats up to 6, Staria 9-seat up to 7, Sprinter up to 15. Larger groups take a bus, quoted individually. The Concert Private Van takes up to {num:concert_van.max_passengers} per van.', ['src/lib/passengerCap.js', '운영자 결정 2026-12-23']),
  entry('CAR-2', 'vehicle', '캡틴시트는 더 비싼가요?', '스타리아 7인승(캡틴시트)은 차터 화면에서 예약하시는 당일 투어, 차터, 공항 이동 요금에 {krw:vehicles.staria.captain_premium_krw}이 추가됩니다. 스타리아 9인승은 이 추가 요금이 없습니다.',
    'The Staria 7-seat with captain seats adds {krw:vehicles.staria.captain_premium_krw} to a day tour, charter or airport transfer booked on the charter page. The Staria 9-seat has no such extra.', ['api/_pricing_spec.json']),
  entry('CAR-3', 'vehicle', '짐은 얼마나 실을 수 있나요?', LUGGAGE_MANUAL.ko,
    LUGGAGE_MANUAL.en, ['src/lib/luggageAdvice.js', '운영자 결정 2026-12-23']),
  entry('CAR-4', 'vehicle', '카시트가 있나요?', '영아용, 유아용, 부스터 카시트를 요청하실 수 있고, 1개에 1회 {krw:extra_charges.child_seat_per_trip}입니다. 원하시는 종류가 준비되는지는 예약하실 때 확인해 드리니 아이 나이와 함께 알려 주세요. 차터와 공항 이동은 예약 화면에서 카시트 1개를 바로 추가하실 수 있습니다. 2개 이상이거나 투어, 콘서트 전용 밴이면 저희에게 알려 주세요. 담당자가 확인하겠습니다.',
    'You can request an infant seat, a toddler seat or a booster seat for {krw:extra_charges.child_seat_per_trip} per seat, per trip. We confirm the type when you book, so please tell us the age of the child. For charters and airport transfers, you can add one seat on the booking page. For two or more seats, a tour or the Concert Private Van, please write to us and our team will check.', ['api/_pricing_spec.json', 'src/components/booking/BookingInfoForm.tsx', '운영자 결정 2026-12-23']),
  entry('CAR-5', 'vehicle', '버스는 어떻게 예약하나요?', '버스는 인원과 일정에 맞춰 따로 견적해 드립니다. 신청할 때 결제되지 않습니다.',
    'Buses are quoted individually for your party size and schedule. Nothing is charged when you send the request.', ['src/components/charter/vehicleInfo.ts']),
  entry('CAR-6', 'vehicle', '휠체어, 반려동물, 의료기기도 되나요?', '휠체어, 반려동물, 의료기기는 종류와 크기를 알려 주시면 가능한지 담당자가 확인하겠습니다.',
    'For a wheelchair, a pet or medical equipment, please tell us the type and the size, and our team will check whether it is possible.', ['운영자 결정 2026-12-23']),
  entry('CAR-7', 'vehicle', '차 안에서 먹거나 담배를 피워도 되나요?', '차 안에서 물과 뚜껑 있는 음료는 드셔도 됩니다. 음식은 들르는 곳에서 드시기 바라며, 차 안에서 담배는 피우실 수 없습니다.',
    'Water and drinks with a lid are fine in the vehicle. Please eat food at the stops. Smoking is not allowed in the vehicle.', ['운영자 결정 2026-12-23']),
  entry('CAR-8', 'vehicle', '차 안에 WiFi와 충전기가 있나요?', '저희 차량에 휴대폰 충전기는 있고, WiFi는 없습니다.',
    'Our vehicles have phone chargers but no WiFi.', ['운영자 결정 2026-12-23']),
  entry('CAR-9', 'vehicle', '사고가 나면 보험이 되나요?', '손님을 태우는 저희 차량은 모두, 사고가 나면 타고 계신 손님까지 보상되는 보험에 가입되어 있습니다. 보상 금액이나 조건은 담당자가 확인해 드리겠습니다. 개인 여행자 보험은 포함되지 않습니다.',
    'Every vehicle that carries our guests has insurance that also covers the passengers in an accident. For the amounts and conditions, our team will check for you. Personal travel insurance is not included.', ['운영자 결정 2026-12-23']),

  // ── 결제 ──
  entry('PAY-1', 'payment', '어떻게 결제하나요?', '저희 사이트에서 PayPal로 결제하시며, PayPal 화면에서 카드도 쓰실 수 있습니다. 카드 정보는 저희 서버에 저장되지 않습니다.',
    'You pay on our website through PayPal, and cards are accepted there. Card details are never stored on our servers.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('PAY-2', 'payment', '원화인가요, 달러인가요?', '결제는 미국 달러로 됩니다. 원화로 정한 요금은 1달러 = {num:charter_usd_fix_rate}원 고정 환율로 바꾸며, 결제 화면에 보이는 달러 금액이 예약하실 때 내시는 금액입니다. 결제 화면에 추정가라고 나온 경우(차터와 일부 공항 이동)만 이용 후 차액을 정산할 수 있고, 그 조건은 결제 화면에서 먼저 동의하시게 됩니다.',
    'You pay in US dollars. Prices set in Korean won use a fixed rate of 1 USD = {num:charter_usd_fix_rate} KRW, and the dollar total on the payment page is what you pay when booking. Only if the payment page says that your price is an estimate (a charter or some airport transfers) can it be settled after the trip, and you agree to that on the payment page first.', ['api/_pricing_spec.json', 'src/components/charter/CharterSeoInfo.tsx']),
  entry('PAY-3', 'payment', '팁을 줘야 하나요?', '한국에는 팁 문화가 없어 기사에게 팁을 주지 않으셔도 됩니다.',
    'Tipping is not customary in Korea and is not expected for your driver.', ['src/components/booking/BookingInfoForm.tsx']),
  entry('PAY-4', 'payment', '결제하면 무엇을 받나요?', '투어나 차량 예약을 결제하시면 예약 확인 메일과 PDF 바우처를 받으십니다. 당일 기사에게 보여 주세요. 메일이 오지 않았다면 알려 주세요. 담당자가 확인하겠습니다.',
    'After you pay for a tour or a vehicle, you receive a confirmation email with a PDF voucher. Show it to your driver on the day. If the email has not arrived, please tell us and our team will check.', ['api/_send-email.js']),
  entry('PAY-5', 'payment', '쿠폰이 있나요?', '회원은 아직 쓰지 않은 5% 할인 쿠폰 코드를 마이페이지의 쿠폰에서 보실 수 있습니다. 당일 투어에는 차터용 쿠폰을 쓰시면 됩니다.',
    'Members can see their unused 5% discount coupon codes in My Page under Coupons. For a day tour, use the charter coupon.', ['src/components/booking/BookingInfoForm.tsx']),
  entry('PAY-6', 'payment', '부가세가 따로 붙나요?', '투어와 차량의 예약 요금과 저희가 드리는 차량 견적은 부가세가 포함된 금액입니다.',
    'Our tour and vehicle prices, and the vehicle quotes we send you, already include VAT.', ['src/components/charter/Step6Quote.tsx', '운영자 견적 2026-12-12·19']),
  entry('PAY-7', 'payment', '영수증이나 세금계산서를 받을 수 있나요?', '영수증과 세금계산서 모두 발행해 드립니다. 어느 것이 필요하신지 알려 주시면 담당자가 필요한 내용을 안내해 드리겠습니다.',
    'We can issue both a receipt and a Korean tax invoice. Please tell us which one you need and our team will guide you.', ['운영자 결정 2026-12-23']),

  // ── 취소와 환불 ──
  entry('CXL-1', 'cancel', '취소하면 환불되나요?', '투어와 차량 예약은 시작 24시간 이상 전(한국 시각)에 취소하시면 전액(100%) 환불됩니다. 시작까지 24시간이 남지 않았거나 손님이 나오지 않으신 경우는 환불되지 않습니다. 다만 날씨, 항공편 취소, 파업, 재해, 질병 같은 긴급한 사정, 공연 취소나 날짜 변경, 저희 쪽 문제가 이유라면 이 규칙으로 정하지 않고, 담당자가 따로 확인한 뒤 답변드리겠습니다.',
    'For tours and vehicle bookings, cancel 24 hours or more before the start (Korea time) for a full (100%) refund. With less than 24 hours left, or if you do not come, there is no refund. This rule does not decide cases caused by the weather, a cancelled flight, a strike, a disaster, an emergency such as illness, a show or concert that is cancelled or moved, or a problem on our side: our team checks those one by one and gets back to you.', ['api/_refund-policy.js', 'src/pages/Terms.tsx', '운영자 결정 2026-12-23']),
  entry('CXL-2', 'cancel', '어떻게 취소하나요?', '투어와 차량 예약은 마이페이지나 메일로 보내 드린 예약 관리 링크에서 취소하실 수 있습니다. 링크는 결제하신 PayPal 계정의 메일로 갑니다. 환불 여부는 시작까지 남은 시간에 따라 다릅니다. 24시간 이상 남았는데 화면에서 취소되지 않거나, 날씨나 항공편 취소, 공연 취소, 긴급한 사정 때문이라면 시작 전에 저희에게 알려 주세요.',
    'You can cancel a tour or vehicle booking in My Page, or with the booking management link we emailed you. The link goes to the email address of your PayPal account. The refund depends on the time left before the start. If the page does not let you cancel although 24 hours or more remain, or the reason is the weather, a cancelled flight, a cancelled show or concert, or an emergency, please write to us before the start.', ['api/_send-email.js', 'src/pages/BookingManagePage.tsx']),
  entry('CXL-3', 'cancel', '환불은 언제 들어오나요?', `환불되는 예약은 PayPal로 결제하신 원래 결제 수단으로 ${REFUND_DAYS.min}~${REFUND_DAYS.max}영업일 안에 환불금이 돌아갑니다.`,
    `When a booking is refunded, the money goes back through PayPal to your original payment method within ${REFUND_DAYS.min} to ${REFUND_DAYS.max} business days.`, ['src/lib/refundDays.js']),
  entry('CXL-4', 'cancel', '차를 못 구하면요?', '저희가 차량이나 기사를 배정하지 못하면 예약을 취소하고 전액 환불해 드립니다.',
    'If we cannot assign a vehicle or driver, we cancel the booking and refund it in full.', ['src/components/tours/TourBookingDialog.tsx']),

  // ── 예약 변경 ──
  entry('CHG-1', 'change', '날짜를 바꿀 수 있나요?', '투어, 차터, 공항 이동은 시작 24시간 이상 전이면 날짜를 무료로 바꾸실 수 있습니다. 상품, 시간, 인원이 같아야 하고, 새 날짜도 24시간 이상 남아 있으며 자리가 있어야 합니다. 콘서트 전용 밴은 해당되지 않습니다. 날씨, 항공편 취소, 공연 날짜 변경, 긴급한 사정이 이유이거나 화면에서 바뀌지 않으면 저희에게 알려 주세요. 담당자가 확인하겠습니다.',
    'For tours, charters and airport transfers, you can change the date free of charge 24 hours or more before the start, for the same product, time and party size, if the new date is also 24 hours or more away and available. This does not apply to the Concert Private Van. If the reason is the weather, a cancelled flight, a concert that moved or an emergency, or if the page does not let you change it, please write to us and our team will check.', ['api/modifyBooking.js', 'src/i18n/locales/en.json']),
  entry('CHG-2', 'change', '어디서 바꾸나요?', '투어와 차터의 날짜 변경은 마이페이지나 메일로 보내 드린 예약 관리 링크에서 하실 수 있습니다. 거기서 바꿀 수 없는 예약이나 콘서트 전용 밴은 저희에게 알려 주시면 담당자가 확인하겠습니다.',
    'To change the date of a tour or charter, use My Page or the booking management link we emailed you. If your booking cannot be changed there, or it is a Concert Private Van, please write to us and our team will check.', ['src/pages/BookingManagePage.tsx']),
  entry('CHG-3', 'change', '인원이나 타는 곳을 바꾸려면요?', '인원과 타시는 곳은 온라인으로 바꾸실 수 없습니다. 바꾸실 내용을 알려 주시면 담당자가 확인하겠습니다.',
    'Party size and pickup place cannot be changed online. Please tell us the change and our team will check it.', ['api/modifyBooking.js']),

  // ── 만나는 곳 ──
  entry('MEET-1', 'meeting', '호텔에서는 어디서 만나나요?', '호텔 픽업이 포함된 예약은 호텔 로비에서 기사가 성함을 들고 기다립니다. 픽업 시각 10분 전까지 준비해 주세요. 픽업 시각부터 20분은 무료로 기다리고, 더 필요하시면 전화로 상의해 드립니다. 서울 나이트투어는 호텔 픽업이 없습니다.',
    'If your booking includes hotel pickup, your driver meets you in the hotel lobby with a name sign. Please be ready 10 minutes before the pickup time. The driver waits free of charge for 20 minutes after the pickup time; if you need longer, we arrange it with you by phone. The Seoul Night Tour has no hotel pickup.', ['api/_send-email.js', '운영자 결정 2026-12-23']),
  entry('MEET-2', 'meeting', '나이트투어는 어디서 만나나요?', '서울 나이트투어는 명동역 3번 출구 옆 작은 공원에서 오후 6시에 모입니다. 10분 일찍 와 주세요. 호텔 픽업은 없습니다.',
    'The Seoul Night Tour meets at 6 PM at the small park beside Myeongdong Station Exit 3. Please arrive 10 minutes early. There is no hotel pickup.', ['api/_shared/booking-details.js']),
  entry('MEET-3', 'meeting', '기사 정보는 언제 알려 주나요?', '기사와 차량은 출발 3일 전까지 배정됩니다. 배정되면 기사 이름, 연락처, 차량 정보를 WhatsApp이나 LINE으로 바로 보내 드립니다. 출발이 얼마 남지 않은 예약은 배정되는 대로 알려 드립니다.',
    'Your driver and vehicle are assigned by 3 days before departure. Once assigned, we send the driver name, contact number and vehicle details by WhatsApp or LINE right away. For a booking made close to departure, we tell you as soon as they are assigned.', ['src/i18n/locales/en.json', 'src/components/charter/Step6Quote.tsx', '운영자 결정 2026-12-12']),

  // ── 음식 ──
  entry('FOOD-1', 'food', '식사가 들어 있나요?', '당일 투어와 차터에 식사는 포함되지 않으며, 식당에서 직접 결제하시면 됩니다. 서울 나이트투어에 무엇이 포함되는지는 담당자가 확인해 드리겠습니다.',
    'Meals are not included in day tours or charters; you pay at the restaurant. For the Seoul Night Tour, our team will check what is included.', ['src/data/tours.ts']),
  entry('FOOD-2', 'food', '할랄이나 비건 식당을 안내하나요?', '드실 수 있는 음식이 있는지 담당자가 함께 확인하겠습니다. 식당이 인증을 받았는지, 드셔도 되는지는 약속드릴 수 없으니 식당에 직접 확인해 주세요.',
    'Our team will check options for your dietary needs with you. We cannot promise that a restaurant is certified or suitable, so please confirm directly with the restaurant.', ['src/sections/home/homeCopy.ts', '.claude/rules/dietary-safety.md']),

  // ── AI 플래너 ──
  entry('PLAN-1', 'planner', 'AI 플래너는 무엇인가요?', 'cocotripkr.com/planner 의 여행 플래너는 날짜, 도시, 취향에 맞춰 하루하루 한국 여행 일정을 써 드립니다. 짧은 무료 미리보기가 있습니다. 가격은 US${usd:planner.price}이고, 무료 수정 2번과 PDF 내려받기가 포함됩니다.',
    'The trip planner at cocotripkr.com/planner writes a day-by-day Korea itinerary from your dates, cities and preferences. There is a free short preview. It costs US${usd:planner.price}, including 2 free revisions and a PDF download.', ['src/i18n/locales/en.json', 'api/_shared/pricing.js']),
  entry('PLAN-2', 'planner', '플래너도 환불되나요?', '플래너 일정은 바로 받으시는 디지털 상품이라 환불되지 않습니다. 일정을 받지 못하셨거나 문제가 있으면 알려 주세요. 담당자가 확인하겠습니다.',
    'Planner itineraries are digital products delivered immediately and are non-refundable. If yours did not arrive or has a problem, please tell us and our team will check.', ['src/i18n/locales/en.json']),

  // ── 연락과 회사 ──
  entry('INFO-1', 'contact', '언제 답을 받을 수 있나요?', '담당자는 한국 시각 평일 10:00~18:00에 답해 드리며, 12:00~13:00은 점심시간입니다. 저녁과 주말에는 cocotripkr.com 첫 화면의 채팅에서 AI가 답해 드립니다. 공휴일에는 담당자의 답이 늦어질 수 있습니다.',
    'Our team replies on weekdays 10:00 to 18:00 Korea time, with a lunch break from 12:00 to 13:00. In the evening and on weekends, the AI chat on the home page of cocotripkr.com answers you. On Korean public holidays the reply from our team can take longer.', ['src/i18n/locales/en.json', '운영자 결정 2026-12-18']),
  entry('INFO-2', 'contact', '따로 견적을 받고 싶어요', '따로 견적이 필요하시면 날짜, 타는 곳, 내리는 곳, 인원, 짐 개수를 알려 주세요. 1영업일 안에 답해 드립니다.',
    'For a custom quote please send the date, pickup place, drop-off place, number of passengers and number of bags. We reply within 1 business day.', ['src/i18n/locales/en.json']),
  entry('INFO-3', 'contact', '믿을 수 있는 회사인가요?', '저희 CocoTrip(주식회사 코코트립)은 한국에 등록된 여행사이고, 등록번호는 2024-000012입니다. 등록 정보는 cocotripkr.com 첫 화면의 맨 아래에 있습니다.',
    'We are CocoTrip (주식회사 코코트립), a registered Korean tour operator, registration number 2024-000012. Our registration details are at the bottom of the home page, cocotripkr.com.', ['src/i18n/locales/en.json']),
  entry('INFO-4', 'contact', '비자나 K-ETA 가 필요한가요?', '입국 규정은 국적마다 다르고 바뀝니다. K-ETA는 공식 사이트 www.k-eta.go.kr 에서, 비자는 계신 나라의 한국 대사관이나 영사관에서 확인해 주세요.',
    'Entry rules depend on your nationality and change. Please check K-ETA on its official website, www.k-eta.go.kr, and visas with the Korean embassy or consulate in your country.', ['K-ETA 공식 사이트']),
  entry('INFO-5', 'contact', 'AI 가 답하나요?', 'WhatsApp 상담에는 AI가 CocoTrip 안내 매뉴얼에 있는 내용으로 바로 답하기도 하며, 그런 답장에는 AI가 보냈다고 표시합니다. 메일 답장은 AI의 도움을 받아 초안을 쓰고, 보내기 전에 직원이 읽고 확인합니다. 예약 확인 같은 자동 안내는 시스템이 보냅니다.',
    'In WhatsApp support, AI can answer at once from the CocoTrip guest manual, and such a reply says that it was sent by AI. Email replies are drafted with the help of AI, and a staff member reads and checks each one before it is sent. Automatic notices, such as a booking confirmation, are sent by our system.', ['api/_shared/whatsapp-auto-reply.js', 'api/_shared/whatsapp-draft-suggest.js']),
  entry('INFO-7', 'contact', '어디로 연락하나요?', `저희에게는 WhatsApp(wa.me/${WHATSAPP_NUMBER})이나 cocotripkr.com 첫 화면의 채팅으로 연락하실 수 있습니다.`,
    `You can reach us on WhatsApp (wa.me/${WHATSAPP_NUMBER}) or in the chat on the home page of cocotripkr.com.`, ['src/lib/contactInfo.js']),
  entry('INFO-8', 'contact', 'eSIM도 파나요? eSIM 과 유심 중 무엇이 좋나요?', '저희는 eSIM을 직접 판매하지 않습니다. 휴대폰이 eSIM을 지원하면 eSIM이 간편합니다. 온라인으로 사서 QR코드를 찍으면 됩니다. 지원하지 않으면 공항의 통신사 로밍센터에서 유심을 사시면 됩니다. 사시기 전에 휴대폰이 eSIM을 지원하는지, 통신사 잠금이 풀려 있는지 확인해 주세요. cocotripkr.com 의 AI 여행 플랜 화면에 Trip.com eSIM으로 가는 링크가 있습니다. 저희 차량에는 WiFi가 없으니 여행 전에 데이터를 준비해 주세요.',
    'We do not sell eSIMs ourselves. If your phone supports eSIM, an eSIM is the easier choice: you buy it online and scan a QR code. If not, you can buy a SIM card at the roaming center of a mobile carrier at the airport. Please check first that your phone supports eSIM and is not locked to your carrier. The AI trip plan on cocotripkr.com has a link to eSIMs on Trip.com. Our vehicles have no WiFi, so please arrange mobile data before your trip.', ['src/pages/PlanDetailPage/components/ads/EsimAd.tsx', '운영자 결정 2026-12-23', 'VisitKorea Electricity & Communications 2026-12-27', 'LG U+ Korea SIM FAQ 2026-12-27']),
  entry('INFO-6', 'contact', '사고가 났거나 몸이 아파요', '한국에서 급한 일이 생기면 먼저 119(구급·화재)나 112(경찰)에 전화해 주세요. 담당자가 연락드리겠습니다.',
    'In an emergency in Korea, call 119 (ambulance and fire) or 112 (police) first. Our team will contact you.', ['한국 긴급 전화번호']),
  // 2026-12-25 에 더한 답은 네 언어가 한 줄에 있다.
  ...MANUAL_MORE,
];

/** 매뉴얼로 답하지 않고 사람에게 넘기는 일. 사실이 아니라 제목만 적는다. */
const HANDOFF_TODAY = [
  'confirming a booking, a payment or live availability for a date',
  'a refund decision, a refund exception or a dispute about one booking',
  'the state of a cancellation or refund that this customer already asked for (CXL-3 only says how long refunds take)',
  'discounts (AIR-13 is the only one), price matching, or any price that no entry names',
  // 가격표와 /charter 화면의 금액이 다르다(2026-12-23). 맞춘 뒤 support-manual-prices.js 의 HELD_PRICES 와 이 줄을 지운다.
  'the price of a transfer from Gimpo Airport or Jeju Airport, or to Sokcho',
  'whether the trip planner is free or cheaper with a tour or charter booking',
  'the deposit or the balance of a personal quote (PAY-8 is only about bookings on the website), paying in cash or on the day, bank transfer (hanbok is the only thing TOUR-17 says is paid on site)',
  'issuing a receipt or a tax invoice for a booking (use status=partial and pick PAY-7), when it will be ready, and other company documents',
  'what we pay or give back after an accident, a late driver or a problem on our side, who was at fault, and legal claims (use status=partial and pick the HELP entry that fits, INFO-6 when someone is hurt or ill)',
  'which child seat type is ready for a date, or a seat for a tour or the Concert Private Van',
  'whether any food is halal, vegan or safe for an allergy',
  'an airport exit number or meeting spot that AIR-2 does not name',
  'whether a wheelchair, a pet, medical equipment or very large luggage is possible',
  'which plug or cable types the phone chargers in the vehicle have',
  'the amounts and conditions of the vehicle insurance, and personal travel insurance',
  'hanbok sizes and styles, or a hanbok rental longer than 2 hours',
  'whether the Nami Island ferry ticket is included (do not use TOUR-2 for it)',
  'how the ferry is paid on the day for a guest who booked the Nami Island tour while the ferry was still listed as included (never tell them to pay for it themselves)',
  'booking a hotel for the customer',
  'whether one Seoul Night Tour date already has 3 guests',
  'exact start and end times of a tour that TOUR-19, TOUR-23 and TOUR-40 do not name',
  'what the Seoul Night Tour price includes besides the listed stops',
  'a cancelled or moved concert for any booking other than the Concert Private Van, or a problem on our side',
  'changing the party size or the pickup place, or the date of a Concert Private Van',
  'a confirmation email or a planner itinerary that did not arrive',
  'a cancellation, refund or date change because of weather, strikes, a cancelled flight, a natural disaster or illness (do not use CXL-1, CHG-1 or SHOW-4 for it)',
  'whether one certain tour leaves today in bad weather (TOUR-48 only says who decides it), and who pays when a bag is lost',
  'whether a child may join the Seoul Night Tour',
  'personal details of a driver, a staff member or another customer',
  'anything else that the manual does not say',
];

export function manualHandoff(next = MANUAL_NEXT) {
  const settled = next.filter(change => change.live).flatMap(change => change.handoff);
  return HANDOFF_TODAY.filter(line => !settled.includes(line));
}
export const MANUAL_HANDOFF = manualHandoff();

const PLANNER = { price: AI_PLANNER_FULL_USD };
const CUTOFF = { tour: TOUR_CUTOFF_HOURS, charter: CHARTER_VEHICLE_CUTOFF_HOURS, concert: CONCERT_VAN_CUTOFF_HOURS };

function readValue(path, spec) {
  const keys = path.split('.');
  const value = keys[0] === 'cutoff' ? CUTOFF[keys[1]] : keys[0] === 'planner' ? PLANNER[keys[1]] : keys[0] === 'addon' ? spec.addons?.items?.find(item => item.id === keys[1])?.priceKRW : keys.reduce((node, key) => (node === undefined || node === null ? undefined : node[key]), spec);
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 칸을 가격표 값으로 채운다. 값이 없으면 null: 그 항목은 통째로 빠지고, AI 는 모르는 일로 넘긴다. */
export function fillManualText(text, spec) {
  let missing = false;
  // {place:경복궁} = 투어 화면과 같은 표의 어른 1인 입장료. 표에 없거나 무료면 그 답은 빠진다.
  const withFees = text.replace(/\{place:([^}]+)\}/g, (_match, name) => {
    const fee = placeFeeKrw(name);
    if (!fee) { missing = true; return ''; }
    return `₩${fee.toLocaleString('en-US')}`;
  });
  const filled = withFees.replace(/\{(krw|usd|num|time):([a-z0-9_.-]+)\}/g, (_match, kind, path) => {
    if (kind === 'time') {
      const time = path.split('.').reduce((node, key) => (node ? node[key] : undefined), spec);
      if (typeof time !== 'string' || !/^\d\d:\d\d$/.test(time)) { missing = true; return ''; }
      return time;
    }
    const value = readValue(path, spec);
    if (value === null) { missing = true; return ''; }
    return kind === 'krw' ? `₩${value.toLocaleString('en-US')}` : kind === 'usd' ? (Number.isInteger(value) ? String(value) : value.toFixed(2)) : value.toLocaleString('en-US');
  });
  return missing ? null : filled;
}

export const koreanDay = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

/** @returns {Array<{id: string, topic: string, q: string, en: string, ko: string, ja: string, zh: string, src: string[]}>} */
/** 투어 넷을 한 답에 묶던 번호는 이제 투어 하나만 말한다. 나머지는 support-manual-short.js 의 새 번호가 맡는다. */
const SPLIT = { 'TOUR-12': '단양 투어는 어디를 가나요?', 'TOUR-18': '설악산·속초 투어는 어디를 가나요?', 'PASS-1': '올인원 패스는 어떤 일정이고 얼마인가요?' };

export function loadSupportManual(spec = loadInquiryPricingSpec(), next = MANUAL_NEXT, day = koreanDay()) {
  // until 이 지난 답은 저절로 빠지고, 그 질문은 사람에게 넘어간다.
  const items = new Map(SUPPORT_MANUAL.filter(item => !(item.until && item.until < day)).map(item => {
    const [ja, zh] = item.ja ? [item.ja, item.zh] : MANUAL_JA_ZH[item.id] || ['', ''];
    return [item.id, { ...item, ja, zh }];
  }));
  for (const change of next) if (change.live) for (const item of change.entries) items.set(item.id, item);
  // 같은 번호의 새 글(2026-12-29): 사고가 났을 때의 첫 말과, 군말을 뺀 짧은 답. 사실의 근거와 날짜는 앞의 항목 것을 이어받는다.
  for (const [id, text] of Object.entries({ ...MANUAL_SHORT, ...HELP_TEXT })) {
    const item = items.get(id);
    if (item) items.set(id, { ...item, ...(SPLIT[id] ? { q: SPLIT[id] } : {}), ko: text.ko, en: text.en, ja: text.ja, zh: text.zh });
  }
  return [...items.values()].flatMap(item => {
    const [ko, en, ja, zh] = [item.ko, item.en, item.ja, item.zh].map(text => fillManualText(text, spec));
    return en && ko && ja && zh ? [{ ...item, en, ko, ja, zh }] : [];
  });
}
