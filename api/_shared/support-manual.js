/**
 * 손님 응대 매뉴얼 (2026-12-23). AI 답 초안(WhatsApp·회사 메일)이 쓸 수 있는 사실은 여기와 가격표뿐이다.
 *
 * 고치는 법: 한 항목 = 사실 하나. en 은 AI 가 읽는 글, ko 는 운영자가 읽는 같은 뜻의 글. 둘을 같이 고친다.
 *  - 금액·할증·마감 숫자는 적지 않는다. {krw:…} {usd:…} {num:…} 칸이 가격표(api/_pricing_spec.json)와 booking-cutoff.js 를 읽는다.
 *  - src = 그 사실이 적힌 파일. 화면이 바뀌면 여기도 바꾼다.
 *  - 아직 정하지 않은 것, 화면마다 다른 것은 항목으로 쓰지 않고 MANUAL_HANDOFF 에 둔다 → AI 는 답하지 않고 사람에게 넘긴다.
 *  - 이 저장소는 공개다. 기사 금액·원가·내부 연락처·손님 정보는 적지 않는다.
 */
import { CHARTER_VEHICLE_CUTOFF_HOURS, CONCERT_VAN_CUTOFF_HOURS, TOUR_CUTOFF_HOURS } from './booking-cutoff.js';
import { loadInquiryPricingSpec } from './inquiry-quote.js';

export const MANUAL_TOPICS = {
  tour: '투어', charter: '차터', airport: '공항 픽업', concert: '공연 밴', vehicle: '차와 짐', payment: '결제',
  cancel: '취소와 환불', change: '예약 변경', meeting: '만나는 곳', food: '음식', planner: 'AI 플래너', contact: '연락과 회사',
};

const entry = (id, topic, q, ko, en, src) => ({ id, topic, q, ko, en, src });

export const SUPPORT_MANUAL = [
  // ── 투어 ──
  entry('TOUR-1', 'tour', '투어 가격은 1인당인가요?', '당일 투어는 차 1대 값이고 손님 일행만 탑니다. 최대 7명. 서울 나이트투어만 1인당 값입니다.',
    'Day tours are priced per vehicle, not per person, for your own group of up to 7 guests. Only the Seoul Night Tour is priced per person.', ['src/data/tours.ts', 'src/sections/home/homeCopy.ts']),
  entry('TOUR-2', 'tour', '투어 가격에 무엇이 들어 있나요?', '차, 영어 가능한 기사, 기름값, 통행료, 주차비가 들어 있습니다. 식사, 입장료, 음료, 쇼핑은 빠져 있습니다.',
    'Included: private van, English-speaking driver, fuel, tolls and parking. Not included: meals, attraction tickets, drinks and shopping.', ['src/data/tours.ts', 'api/_pricing_spec.json']),
  entry('TOUR-3', 'tour', '가이드가 함께 가나요?', '기본은 기사만 갑니다. 면허 가이드는 하루 {krw:extra_charges.licensed_guide_per_day}에 추가할 수 있습니다. 스프린터도 가이드는 선택입니다.',
    'Tours come with a driver, not a tour guide. A licensed guide can be added for {krw:extra_charges.licensed_guide_per_day} per day. A guide is optional, also with a Sprinter.', ['api/_pricing_spec.json', 'src/data/tours.ts', '운영자 결정 2026-12-23']),
  entry('TOUR-4', 'tour', '일본어나 중국어 기사도 되나요?', '기본은 영어입니다. 일본어, 중국어 기사는 추가 요금이 없고, 가능한 기사가 있을 때 배정합니다. 약속하지 않습니다.',
    'Drivers speak English. A Japanese- or Chinese-speaking driver can be requested at no extra charge and depends on availability.', ['api/_pricing_spec.json']),
  entry('TOUR-5', 'tour', '투어는 언제까지 예약할 수 있나요?', '투어 시작 {num:cutoff.tour}시간 전까지입니다.',
    'Tours can be booked online until {num:cutoff.tour} hours before the start.', ['api/_shared/booking-cutoff.js']),
  entry('TOUR-6', 'tour', '서울 종일 투어는 어디를 가나요?', '경복궁, 북촌, 인사동과 익선동, 명동, 남산서울타워, 광장시장, 반포한강공원. 약 9시간. 경복궁은 화요일에 쉽니다.',
    'Seoul City Full-Day Tour: Gyeongbokgung Palace, Bukchon Hanok Village, Insadong and Ikseondong, Myeongdong, N Seoul Tower, Gwangjang Market and Banpo Hangang Park, about 9 hours. Gyeongbokgung Palace is closed on Tuesdays.', ['src/data/tours.ts', 'PR #1627']),
  entry('TOUR-7', 'tour', '서울 투어는 어디서 태워 주나요?', '서울 시내 호텔(명동, 강남, 홍대, 종로)에서 태웁니다. 그 밖의 곳은 따로 견적입니다.',
    'For the Seoul City Full-Day Tour we pick you up at hotels in Seoul (Myeongdong, Gangnam, Hongdae, Jongno). Pickup outside the city is quoted separately.', ['src/data/tours.ts']),
  entry('TOUR-8', 'tour', 'DMZ 투어는 어디를 가나요?', '임진각, 제3땅굴, 도라전망대, 도라산역, 통일촌. 약 9시간.',
    'DMZ & Paju Day Tour: Imjingak Peace Park, the 3rd Tunnel, Dorasan Observatory, Dorasan Station and Unification Village, about 9 hours.', ['src/data/tours.ts']),
  entry('TOUR-9', 'tour', 'DMZ 는 쉬는 날이 있나요?', '제3땅굴과 도라전망대는 월요일, 평일 공휴일, 1월 1일, 설과 추석에 쉽니다. 안보나 날씨로 갑자기 닫힐 수도 있습니다.',
    'The 3rd Tunnel and Dorasan Observatory are closed on Mondays, on weekday public holidays, on January 1 and over the Seollal and Chuseok holidays. They can also close at short notice for security or weather reasons.', ['PR #1627', '파주시 DMZ 관광 안내']),
  entry('TOUR-10', 'tour', 'DMZ 에 여권이 필요한가요?', '여권 원본이 꼭 있어야 합니다. 사진과 복사본은 안 됩니다. 표는 임진각에서 당일에 팔고 일찍 끝날 수 있습니다.',
    'Bring your original passport to the DMZ; photos and copies are not accepted. Tickets are sold on the day at Imjingak and can sell out early.', ['src/data/tours.ts', '파주시 DMZ 관광 안내']),
  entry('TOUR-11', 'tour', '남이섬 투어는 어디를 가나요?', '남이섬, 쁘띠프랑스, 춘천 닭갈비. 약 10시간.',
    'Nami Island & Chuncheon Tour: Nami Island, Petite France and Chuncheon for dakgalbi (spicy chicken), about 10 hours.', ['src/data/tours.ts']),
  entry('TOUR-12', 'tour', '단양, 강화, 경주 투어는 어디를 가나요?', '단양: 도담삼봉, 단양강 잔도, 만천하스카이워크, 고수동굴, 약 11시간. 강화: 전등사, 광성보, 동막해변, 약 9시간. 경주: 불국사, 석굴암, 대릉원, 동궁과 월지, 약 11시간. 모두 서울에서 갔다가 돌아옵니다.',
    'Round trips from Seoul. Danyang (about 11 hours): Dodamsambong, Danyang River cliff trail, Mancheonha Skywalk, Gosu Cave. Ganghwa (about 9 hours): Jeondeungsa Temple, Gwangseongbo Fortress, Dongmak Beach. Gyeongju (about 11 hours): Bulguksa, Seokguram, Daereungwon, Donggung Palace and Wolji Pond.', ['src/data/tours.ts']),
  entry('TOUR-13', 'tour', '부산 투어는 서울에서 출발하나요?', '아니요, 부산 안에서 하는 투어입니다. 감천문화마을, 자갈치시장, 용두산공원, 광안리, 해운대. 약 10시간.',
    'The Busan City Day Tour runs within Busan and does not start in Seoul: Gamcheon Culture Village, Jagalchi Market, Yongdusan Park, Gwangalli and Haeundae, about 10 hours.', ['src/data/tours.ts']),
  entry('TOUR-14', 'tour', '서울 나이트투어는 어떤가요?', '1인 US${usd:fixed_usd_products.tour_seoul_night.unit_price_usd}. 오후 6시 출발, 약 5시간. 북악스카이웨이, 반포한강공원, 해방촌, 명동에서 끝. 반포 무지개분수는 4월부터 10월까지만 나옵니다.',
    'Seoul Night Tour: US${usd:fixed_usd_products.tour_seoul_night.unit_price_usd} per person, starts at 6 PM, about 5 hours. Bukak Skyway, Banpo Hangang Park, Haebangchon, ending in Myeongdong. The Banpo Rainbow Fountain runs only from April to October.', ['src/data/tours.ts', 'api/_pricing_spec.json', 'PR #1627']),
  entry('TOUR-15', 'tour', '투어가 예정보다 길어지면 돈을 더 내나요?', '적힌 일정을 도는 시간은 투어 값에 들어 있습니다. 손님이 더 원한 시간만 스타리아 기준 1시간에 {krw:extra_charges.overtime_per_hour}이 더해집니다.',
    'The time for the listed itinerary is included in the tour price. Only extra time that you ask for is charged, at {krw:extra_charges.overtime_per_hour} per hour for a Staria van.', ['운영자 결정 2026-12-23', 'api/_pricing_spec.json']),

  // ── 차터 ──
  entry('CHAR-1', 'charter', '차터는 어떤 서비스인가요?', '차와 기사를 하루 빌리는 것입니다. 일정은 손님이 정합니다. 직접 운전하는 렌터카가 아닙니다.',
    'A charter is a private van with a driver for the day, and you decide the itinerary. It is not a self-drive rental.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-2', 'charter', '정해진 시간을 넘기면요?', '스타리아는 1시간에 {krw:extra_charges.overtime_per_hour}이 더해집니다.',
    'Extra time beyond the booked hours costs {krw:extra_charges.overtime_per_hour} per hour for a Staria van.', ['api/_pricing_spec.json']),
  entry('CHAR-3', 'charter', '밤에는 더 비싼가요?', '저녁 18:00부터 새벽 05:59 사이에 타면 차값에 {num:extra_charges.night_surcharge_percent}%가 더해집니다. 공연 밴은 예외입니다.',
    'Charter and airport pickups between 18:00 and 05:59 add a {num:extra_charges.night_surcharge_percent}% night surcharge to the vehicle fare. The Concert Private Van has no night surcharge.', ['src/components/charter/CharterSeoInfo.tsx', 'api/_shared/charter-extras.js']),
  entry('CHAR-4', 'charter', '차터는 언제까지 예약할 수 있나요?', '차터와 공항 이동은 타기 {num:cutoff.charter}시간 전까지 사이트에서 예약할 수 있습니다.',
    'Charters and airport transfers can be booked online until {num:cutoff.charter} hour before pickup.', ['api/_shared/booking-cutoff.js']),
  entry('CHAR-5', 'charter', '어떻게 예약하나요?', 'cocotripkr.com/charter 에서 서비스, 날짜, 인원, 차, 경로를 고르면 바로 가격이 나옵니다. 가격은 로그인 없이 볼 수 있습니다.',
    'Go to cocotripkr.com/charter, choose the service, date, party size, vehicle and route, and the price appears right away. No account is needed to see the price.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-6', 'charter', '중간에 들를 곳을 넣을 수 있나요?', '차터 화면 지도에 들를 곳을 넣으면 그 길로 가격이 다시 나옵니다.',
    'Yes. Add the stops on the map on the charter page and the price is recalculated for that route.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-7', 'charter', '여러 날도 되나요?', '됩니다. 숙소는 손님이 직접 예약합니다.',
    'Yes, multi-day charters across several cities are possible. You book your own lodging.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('CHAR-8', 'charter', '낸 뒤에 가격이 바뀌나요?', '공항 이동처럼 정해진 값은 바뀌지 않습니다. 추정가로 낸 경우만, 실제 거리나 시간이 10% 넘게 다르면 끝난 뒤 차액을 정산합니다. 결제 화면에서 먼저 동의합니다.',
    'Fixed prices such as airport transfers do not change after payment. Only custom estimates are settled afterwards: if the real distance or time differs by more than 10%, the difference is refunded or charged after the trip. You agree to this on the payment page first.', ['src/components/charter/CharterSeoInfo.tsx', 'src/i18n/locales/en.json']),

  // ── 공항 픽업 ──
  entry('AIR-1', 'airport', '어느 공항에서 되나요?', '인천, 김포, 부산(김해), 제주 공항입니다. 구간마다 값이 정해져 있고 편도입니다.',
    'We serve Incheon, Gimpo, Busan (Gimhae) and Jeju airports. Transfers are one way at a fixed price per destination zone.', ['src/components/charter/CharterSeoInfo.tsx', 'api/_pricing_spec.json']),
  entry('AIR-2', 'airport', '공항에서 기사를 어디서 만나나요?', '기사가 도착층 로비에서 기다립니다. 정확한 출구는 예약 뒤 담당자가 알려 드립니다.',
    'Your driver waits in the arrivals hall. Our team tells you the exact spot after booking.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('AIR-3', 'airport', '비행기가 늦으면요?', '편명을 알려 주시면 도착 시각을 확인합니다. 도착 뒤 약 90분까지 무료로 기다리고, 그 뒤는 스타리아 기준 1시간에 {krw:extra_charges.overtime_per_hour}입니다.',
    'Share your flight number and we check the arrival time. Waiting is free for up to about 90 minutes after arrival. After that it costs {krw:extra_charges.overtime_per_hour} per hour for a Staria van.', ['src/components/booking/BookingInfoForm.tsx', 'api/chat.js', '운영자 결정 2026-12-23']),
  entry('AIR-4', 'airport', '이름 팻말을 들고 있나요?', '팻말 마중은 {krw:extra_charges.airport_picket_service}이 더해집니다. 세관을 나온 곳에서 이름을 들고 기다립니다.',
    'Meet and greet with a name board costs {krw:extra_charges.airport_picket_service} extra. Staff waits at the arrival exit after customs with your name.', ['api/_pricing_spec.json', 'src/components/booking/BookingInfoForm.tsx']),
  entry('AIR-5', 'airport', '무엇을 알려 드려야 하나요?', '편명, 터미널, 도착 시각, 인원, 짐 개수와 크기, 호텔 이름이나 주소입니다.',
    'For an airport pickup please send: flight number, terminal, arrival time, number of passengers, number and size of bags, and the hotel name or address.', ['src/components/booking/BookingInfoForm.tsx']),

  // ── 공연 밴 ──
  entry('SHOW-1', 'concert', '공연 밴은 어떤 서비스인가요?', '서울 호텔과 공연장을 오가는 전용 차입니다. 공연 뒤 귀가만, 또는 왕복. 1명이든 7명이든 차 1대 값이 같습니다. 가격은 사이트에서 공연을 고르면 나옵니다.',
    'The Concert Private Van is a private van between your hotel in Seoul and the concert venue: return after the show, or round trip. The price is per van, the same for 1 to 7 people, and appears on cocotripkr.com/charter after you choose the concert.', ['src/i18n/locales/en.json', 'api/_pricing_spec.json']),
  entry('SHOW-2', 'concert', '공연 표도 파나요?', '아니요, 차만 됩니다.', 'No. This is the ride only; we do not sell concert tickets.', ['src/i18n/locales/en.json']),
  entry('SHOW-3', 'concert', '공연 밴 가격에 무엇이 들어 있나요?', '통행료, 주차비, 공연이 끝날 때까지 기다리는 값이 들어 있습니다.',
    'Tolls, parking and waiting until the show ends are included.', ['src/i18n/locales/en.json']),
  entry('SHOW-4', 'concert', '공연 밴은 언제까지 예약하고 취소하나요?', '왕복은 호텔 픽업 {num:cutoff.concert}시간 전, 귀가만은 공연 시작 {num:cutoff.concert}시간 전에 예약과 무료 취소가 함께 끝납니다.',
    'Booking and free cancellation both end {num:cutoff.concert} hours before the hotel pickup (round trip) or {num:cutoff.concert} hours before the show starts (return after the show).', ['src/i18n/locales/en.json', 'api/_shared/booking-cutoff.js']),
  entry('SHOW-5', 'concert', '공연이 취소되면요?', '공연이 취소되거나 날짜가 바뀌면 전액 환불하거나 새 날짜로 옮깁니다.',
    'If the concert is cancelled or moved to another date, you get a full refund or we move your booking to the new date.', ['src/i18n/locales/en.json']),

  // ── 차와 짐 ──
  entry('CAR-1', 'vehicle', '차에 몇 명까지 타나요?', '스타리아 7인승(캡틴시트)은 손님 6명, 스타리아 9인승은 7명, 스프린터는 15명까지입니다. 더 많으면 버스로 따로 견적합니다.',
    'Passengers per vehicle, not counting the driver: Staria 7-seat with captain seats up to 6, Staria 9-seat up to 7, Sprinter up to 15. Larger groups take a bus, quoted individually.', ['src/components/charter/vehicleInfo.ts']),
  entry('CAR-2', 'vehicle', '캡틴시트는 더 비싼가요?', '7인승 캡틴시트는 {krw:vehicles.staria.captain_premium_krw}이 더해집니다. 9인승은 추가가 없습니다.',
    'The Staria 7-seat with captain seats adds {krw:vehicles.staria.captain_premium_krw} to a charter or airport transfer. The Staria 9-seat has no such extra.', ['api/_pricing_spec.json']),
  entry('CAR-3', 'vehicle', '짐은 얼마나 실을 수 있나요?', '스타리아 1대에 캐리어 7개까지가 기준이고, 8개부터는 2대를 권합니다. 사람이 많고 짐도 많으면 좁으니 개수와 인치를 먼저 받고 담당자가 확인합니다.',
    'As a guide, one Staria takes up to 7 suitcases; from 8 we recommend two vehicles. With a full group and many bags it can be tight, so please send the number and size in inches of your suitcases and our team will check.', ['src/lib/luggageVehicle.ts']),
  entry('CAR-4', 'vehicle', '카시트가 있나요?', '예약할 때 추가할 수 있고 한 번 이용에 {krw:extra_charges.child_seat_per_trip}입니다. 아이 나이를 받아 담당자가 맞는 것을 확인합니다.',
    'A child seat can be added when booking for {krw:extra_charges.child_seat_per_trip} per trip. Please tell us the age of the child so our team can check the right type.', ['api/_pricing_spec.json', 'src/components/booking/BookingInfoForm.tsx']),
  entry('CAR-5', 'vehicle', '버스는 어떻게 예약하나요?', '인원과 일정에 맞춰 따로 견적합니다. 신청할 때 결제되지 않습니다.',
    'Buses are quoted individually for your party size and schedule. Nothing is charged when you send the request.', ['src/components/charter/vehicleInfo.ts']),
  entry('CAR-6', 'vehicle', '휠체어, 반려동물, 의료기기도 되나요?', '된다고도 안 된다고도 하지 않습니다. 종류와 크기를 여쭙고 담당자에게 넘깁니다.',
    'For a wheelchair, a pet or medical equipment, please tell us the type and the size, and our team will check whether it is possible.', ['운영자 결정 2026-12-23']),
  entry('CAR-7', 'vehicle', '차 안에서 먹거나 담배를 피워도 되나요?', '물과 뚜껑 있는 음료는 됩니다. 음식은 쉬는 곳에서 드시고, 담배는 안 됩니다.',
    'Water and drinks with a lid are fine in the vehicle. Please eat food at the stops. Smoking is not allowed in the vehicle.', ['운영자 결정 2026-12-23']),

  // ── 결제 ──
  entry('PAY-1', 'payment', '어떻게 결제하나요?', '사이트에서 PayPal 로 결제합니다. PayPal 화면에서 카드도 쓸 수 있습니다. 카드 정보는 우리 서버에 남지 않습니다.',
    'You pay on our website through PayPal, and cards are accepted there. Card details are never stored on our servers.', ['src/components/charter/CharterSeoInfo.tsx']),
  entry('PAY-2', 'payment', '원화인가요, 달러인가요?', '가격은 원화로 정하고, 달러는 1달러 = {num:charter_usd_fix_rate}원 고정으로 보여 줍니다. 화면 금액과 결제 금액이 같습니다.',
    'Prices are set in Korean won. US dollar amounts use a fixed rate of 1 USD = {num:charter_usd_fix_rate} KRW, and the amount shown is the amount charged.', ['api/_pricing_spec.json', 'src/components/charter/CharterSeoInfo.tsx']),
  entry('PAY-3', 'payment', '팁을 줘야 하나요?', '아니요, 한국은 팁 문화가 없고 기사에게도 안 주셔도 됩니다.',
    'No. Tipping is not customary in Korea and is not expected for your driver.', ['api/chat.js', 'src/components/booking/BookingInfoForm.tsx']),
  entry('PAY-4', 'payment', '결제하면 무엇을 받나요?', '예약 확인 메일과 PDF 바우처를 받습니다. 투어 날 기사에게 보여 주면 됩니다.',
    'After payment you receive a confirmation email with a PDF voucher. Show it to your driver on the day.', ['api/_send-email.js']),
  entry('PAY-5', 'payment', '쿠폰이 있나요?', '가입하면 받은 차터·투어 5% 쿠폰이 마이페이지 쿠폰에 있습니다. 그 밖의 할인은 약속하지 않습니다.',
    'Members find their 5% discount coupon codes for charters and tours in My Page under Coupons.', ['src/components/booking/BookingInfoForm.tsx']),

  // ── 취소와 환불 ──
  entry('CXL-1', 'cancel', '취소하면 환불되나요?', '시작 24시간 이상 전에 취소하면 전액 환불입니다. 24시간 안이거나 나오지 않으면 환불이 없습니다. 한국 시각 기준이고 모든 손님이 같습니다.',
    'Cancel 24 hours or more before the start (Korea time) for a full (100%) refund. Within 24 hours of the start, or for a no-show, there is no refund. This is the same for all customers.', ['api/_refund-policy.js', 'src/pages/Terms.tsx']),
  entry('CXL-2', 'cancel', '어떻게 취소하나요?', '예약 확인 메일의 "Manage booking" 링크나 마이페이지에서 취소합니다.',
    'You can cancel with the "Manage booking" link in your confirmation email, or in My Page.', ['api/_send-email.js', 'src/pages/BookingManagePage.tsx']),
  entry('CXL-3', 'cancel', '환불은 언제 들어오나요?', '결제한 PayPal 로 7~10영업일 안에 돌아갑니다.',
    'Refunds go back to the original PayPal account within 7 to 10 business days.', ['src/components/tours/refundPolicyData.ts']),
  entry('CXL-4', 'cancel', '차를 못 구하면요?', '차나 기사를 배정하지 못하면 예약이 자동 취소되고 전액 환불됩니다.',
    'If we cannot assign a vehicle or driver, the booking is cancelled automatically and refunded in full.', ['src/components/tours/TourBookingDialog.tsx']),

  // ── 예약 변경 ──
  entry('CHG-1', 'change', '날짜를 바꿀 수 있나요?', '시작 24시간 전까지 무료입니다. 상품, 시간, 인원이 같아야 하고, 새 날짜도 24시간 넘게 남아 있고 자리가 있어야 합니다. 공연 밴은 안 됩니다.',
    'You can change the date free of charge until 24 hours before the start, for the same product, time and party size, if the new date is also more than 24 hours away and available. This does not apply to the Concert Private Van.', ['api/modifyBooking.js', 'src/i18n/locales/en.json']),
  entry('CHG-2', 'change', '어디서 바꾸나요?', '예약 확인 메일의 "Manage booking" 링크나 마이페이지에서 바꿉니다.',
    'Use the "Manage booking" link in your confirmation email, or My Page.', ['src/pages/BookingManagePage.tsx']),
  entry('CHG-3', 'change', '인원이나 타는 곳을 바꾸려면요?', '사이트에서는 바꿀 수 없습니다. 바꿀 내용을 받아 담당자가 확인합니다.',
    'Party size and pickup place cannot be changed online. Please tell us the change and our team will check it.', ['api/modifyBooking.js']),

  // ── 만나는 곳 ──
  entry('MEET-1', 'meeting', '호텔에서는 어디서 만나나요?', '호텔 로비에서 기사가 이름을 들고 기다립니다. 10분 전까지 준비해 주세요. 약속 시각부터 20분은 무료로 기다리고, 더 늦으면 전화로 정합니다.',
    'Your driver meets you in the hotel lobby with a name sign. Please be ready 10 minutes before the pickup time. The driver waits free of charge for 20 minutes after the pickup time; if you need longer, we arrange it with you by phone.', ['api/_send-email.js', '운영자 결정 2026-12-23']),
  entry('MEET-2', 'meeting', '나이트투어는 어디서 만나나요?', '명동역 3번 출구 옆 작은 공원에서 오후 6시에 만납니다. 10분 전까지 와 주세요. 호텔 픽업은 없습니다.',
    'The Seoul Night Tour meets at 6 PM at the small park beside Myeongdong Station Exit 3. Please arrive 10 minutes early. There is no hotel pickup.', ['api/_shared/booking-details.js']),
  entry('MEET-3', 'meeting', '기사 정보는 언제 알려 주나요?', '출발 3일 전부터 배정하고, 정해지면 기사 이름, 연락처, 차 정보를 WhatsApp 이나 LINE 으로 보냅니다.',
    'Your driver and vehicle are assigned within 3 days before departure. We send the driver name, contact number and vehicle details by WhatsApp or LINE once assigned.', ['src/i18n/locales/en.json', 'api/_send-email.js']),

  // ── 음식 ──
  entry('FOOD-1', 'food', '식사가 들어 있나요?', '투어와 차터에 식사는 들어 있지 않습니다. 현장에서 직접 내십니다.',
    'Meals are not included in tours or charters; you pay at the restaurant.', ['src/data/tours.ts']),
  entry('FOOD-2', 'food', '할랄이나 비건 식당을 안내하나요?', '필요한 식단을 알려 주시면 담당자가 확인합니다. 식당이 인증을 받았는지, 먹어도 되는지는 약속하지 않습니다. 가기 전에 식당에 직접 확인해 주세요.',
    'Please tell us your dietary needs and our team will check options with you. We cannot promise that a restaurant is certified or suitable, so please confirm directly with the restaurant.', ['src/sections/home/homeCopy.ts', '.claude/rules/dietary-safety.md']),

  // ── AI 플래너 ──
  // 정했지만 아직 안내하지 않는 것(2026-12-23): 차터를 예약하면 플래너 최대 5일 무료. 사이트에 올라간 뒤 항목으로 넣고 MANUAL_HANDOFF 의 줄을 지운다.
  entry('PLAN-1', 'planner', 'AI 플래너는 무엇인가요?', '날짜, 도시, 취향을 적으면 하루하루 일정을 만들어 줍니다. 짧은 무료 미리보기가 있고, 산 뒤 무료로 2번 고칠 수 있습니다. 가격은 cocotripkr.com/planner 에 있습니다.',
    'The trip planner at cocotripkr.com/planner writes a day-by-day Korea itinerary from your dates, cities and preferences. There is a free short preview, and a purchase includes 2 free revisions. The price is on that page.', ['src/i18n/locales/en.json', 'api/chat.js']),
  entry('PLAN-2', 'planner', '플래너도 환불되나요?', '바로 받는 디지털 상품이라 환불되지 않습니다.',
    'Planner itineraries are digital products delivered immediately and are non-refundable.', ['src/i18n/locales/en.json']),

  // ── 연락과 회사 ──
  entry('INFO-1', 'contact', '언제 답을 받을 수 있나요?', '사람이 답하는 시간은 평일 10:00~18:00, 점심 12:00~13:00 입니다(한국 시각).',
    'Our team replies on weekdays 10:00 to 18:00 Korea time, with a lunch break from 12:00 to 13:00.', ['src/i18n/locales/en.json']),
  entry('INFO-2', 'contact', '따로 견적을 받고 싶어요', '날짜, 타는 곳, 내리는 곳, 인원, 짐 개수를 받습니다. 1영업일 안에 답합니다.',
    'For a custom quote please send the date, pickup place, drop-off place, number of passengers and number of bags. We reply within 1 business day.', ['src/i18n/locales/en.json']),
  entry('INFO-3', 'contact', '믿을 수 있는 회사인가요?', '한국에 등록된 여행사 주식회사 코코트립입니다. 관광사업 등록번호 2024-000012. 등록 정보는 사이트 맨 아래에 있습니다.',
    'We are CocoTrip (주식회사 코코트립), a registered Korean tour operator, registration number 2024-000012. Our registration details are at the bottom of every page on cocotripkr.com.', ['src/i18n/locales/en.json']),
  entry('INFO-4', 'contact', '비자나 K-ETA 가 필요한가요?', '나라마다 다르고 바뀝니다. 공식 K-ETA 사이트 www.k-eta.go.kr 에서 확인하시도록 안내합니다.',
    'Entry rules depend on your nationality and change. Please check the official K-ETA website, www.k-eta.go.kr.', ['K-ETA 공식 사이트']),
  entry('INFO-5', 'contact', 'AI 가 답하나요?', 'WhatsApp 과 메일의 답 초안은 AI 도움을 받아 쓰고, 직원이 읽고 확인한 뒤 보냅니다.',
    'Our WhatsApp and email replies are drafted with the help of AI, and a staff member reads and checks each one before it is sent.', ['api/_shared/whatsapp-draft-suggest.js']),
  entry('INFO-6', 'contact', '사고가 났거나 몸이 아파요', '급하면 먼저 119(구급·화재)나 112(경찰)에 전화하시라고 안내하고, 담당자에게 넘깁니다.',
    'In an emergency in Korea, call 119 (ambulance and fire) or 112 (police) first. Our team will contact you.', ['한국 긴급 전화번호']),
];

/** 매뉴얼로 답하지 않고 사람에게 넘기는 일. 사실이 아니라 제목만 적는다. */
export const MANUAL_HANDOFF = [
  'confirming a booking, a payment or live availability for a date',
  'a refund decision, a refund exception or a dispute about one booking',
  'discounts, price matching, or any price that is not in PRICE FACTS or the manual',
  'whether the trip planner is free or cheaper with a tour or charter booking',
  'deposits, paying in cash or on the day, bank transfer',
  'invoices, tax receipts and company documents',
  'accidents, illness, emergencies, lost items, complaints, legal claims',
  'whether any food is halal, vegan or safe for an allergy',
  'the exact airport exit number',
  'whether a wheelchair, a pet, medical equipment or very large luggage is possible (ask for the type and size)',
  'WiFi and chargers in the vehicle',
  'insurance cover',
  'hanbok rental price',
  'whether the Nami Island ferry ticket is included',
  'the Seoul-Gyeongju-Busan 3-day tour: price, hotel and what is included',
  'whether the Seoul Night Tour is shared with other guests or needs a minimum number',
  'exact start and end times of a tour',
  'cancellation because of weather, strikes, a cancelled flight or a natural disaster',
  'personal details of a driver, a staff member or another customer',
  'anything else that the manual does not say',
];

const CUTOFF = { tour: TOUR_CUTOFF_HOURS, charter: CHARTER_VEHICLE_CUTOFF_HOURS, concert: CONCERT_VAN_CUTOFF_HOURS };

function readValue(path, spec) {
  const keys = path.split('.');
  let value = keys[0] === 'cutoff' ? CUTOFF[keys[1]] : keys.reduce((node, key) => (node === undefined || node === null ? undefined : node[key]), spec);
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 칸을 가격표 값으로 채운다. 값이 없으면 null: 그 항목은 통째로 빠지고, AI 는 모르는 일로 넘긴다. */
export function fillManualText(text, spec) {
  let missing = false;
  const filled = text.replace(/\{(krw|usd|num):([a-z0-9_.]+)\}/g, (_match, kind, path) => {
    const value = readValue(path, spec);
    if (value === null) { missing = true; return ''; }
    return kind === 'krw' ? `₩${value.toLocaleString('en-US')}` : kind === 'usd' ? String(value) : value.toLocaleString('en-US');
  });
  return missing ? null : filled;
}

/** @returns {Array<{id: string, topic: string, q: string, en: string, ko: string, src: string[]}>} */
export function loadSupportManual(spec = loadInquiryPricingSpec()) {
  return SUPPORT_MANUAL.flatMap(item => {
    const en = fillManualText(item.en, spec);
    const ko = fillManualText(item.ko, spec);
    return en && ko ? [{ ...item, en, ko }] : [];
  });
}
