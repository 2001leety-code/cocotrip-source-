/**
 * 수락한 기사님께 보여 주는 운행 정보 (2026-12-23, Astra 검토 뒤 다시 짬).
 *
 * 예약 메모에는 손님이 자유롭게 적은 글이 섞여 있다(낸 금액, 사정, 다른 연락처…). 글을 걸러 내는 대신 **정해진 꼴만 골라 우리 말로 다시 적는다**.
 * 표에 없는 조각은 내용을 보내지 않고, 요청 글이 있다는 것만 알려 운영자에게 묻게 한다. 새 조각은 이 표에 넣기 전에는 나가지 않는다.
 * 조각 꼴은 TourBookingDialog fullMemo · charterGuestMemo · charterCartItem 이 쓰는 것과 같다.
 */
import { airportDetails, memoHasCustomerRequest, productCode } from './booking-details.js';
import { customerServiceLabel } from './customer-labels.js';
import { dispatchArea } from './dispatch-area.js';
import { customerDropoffLabel } from './place-labels.js';
import { bookingGuestName, cleanContactName, cleanPickupText } from './booking-contact.js';

// 편명은 한국에 오는 항공사 코드로 시작할 때만 읽는다. 글자 꼴만 보면 "AED 451"·"USD 451" 같은 결제금액이 편명으로 나간다.
// 표에 없는 항공사는 보이지 않고 운영자에게 묻게 된다 → 그때 표에 더한다.
const AIRLINES = 'KE OZ 7C LJ TW BX RS ZE YP RF WE KAL AAR JJA JNA TWB ABL ASV ESR APZ EOK '
  + 'NH JL MM GK NU IJ ZG JW CX HX UO HB NX CI BR IT JX AE CA MU CZ HU ZH MF SC FM 3U HO 9C KN TV GS JD QW PN EU G5 8L GJ DZ '
  + 'SQ TR VN VJ QH VU TG FD XJ SL VZ PG MH AK D7 OD PR 5J Z2 GA QZ BI QV K6 8M AI OM M0 HY KC DV S7 SU HZ '
  + 'EK EY QR TK ET AF KL LH LX OS BA VS AY LO AZ SK IB UX DE DL UA AA AC WS TS HA AS QF NZ JQ FJ SB';
const FLIGHT = new RegExp(`^(?:${AIRLINES.replace(/ /g, '|')})[ -]?\\d{1,4}[A-Z]?$`, 'i');

const CURRENCY = 'KRW|USD|EUR|JPY|CNY|RMB|TWD|HKD|SGD|GBP|AUD|CAD|NZD|CHF|THB|MYR|VND|IDR|PHP|INR|AED|SAR|QAR';
// 우리 말 단위는 숫자 뒤에 올 때만 돈이다 — "대공원 123", "수원 12" 는 주소다
const MONEY = new RegExp(`[₩￦$€£¥]\\s*\\d|\\d\\s*[₩￦$€£¥]|(?:^|[^a-z])(?:${CURRENCY})[\\s:.]*\\d|\\d[\\d,.]*\\s*(?:${CURRENCY}|won|dollars?|bucks|yen|yuan|[만천]?\\s*원|달러|엔|위안|元|円)(?![a-z가-힣-])`, 'i');
/** 이 예약에서 손님이 낸 금액(칸 이름으로 찾는다): 654321, 451.26. 세 자리 이하 정수는 번지수와 가릴 수 없어 돈 단위가 붙었을 때만 막는다. */
const paidAmounts = (booking) => Object.entries(booking)
  .filter(([key, value]) => /amount|price|paid|total|deposit|balance|krw|usd/i.test(key) && Number(value) > 0)
  .flatMap(([, value]) => { const n = Number(value); return [n.toFixed(2), ...(n >= 1000 || !Number.isInteger(n) ? [String(n)] : [])]; });
/** 손님이 직접 적은 칸(이름·장소·숙소·메신저)에 돈으로 보이는 글이나 이 예약의 결제금액이 있으면 그 칸을 통째로 비운다. 빈 칸은 '정보가 없어요'로 알린다. */
export function noMoney(booking, text) {
  const typed = typeof text === 'string' ? text : '';
  const digits = typed.replace(/(\d),(?=\d{3})/g, '$1');
  return MONEY.test(typed) || paidAmounts(booking).some((n) => new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}(?!\\d)`).test(digits)) ? '' : typed;
}
const VEHICLES = { staria: '스타리아', staria_9: '스타리아 9인승', sprinter: '스프린터', bus: '버스' };
const LANGS = { EN: '영어', KO: '한국어', JA: '일본어', ZH: '중국어' };
const ADD_ONS = {
  japanese_driver: '일본어 가능 기사', chinese_driver: '중국어 가능 기사', private_guide: '가이드 동행', licensed_guide: '가이드 동행',
  child_booster_seat: '카시트(부스터)', child_seat: '카시트', airport_picket: '이름 팻말', hanbok_rental: '한복 대여', attraction_pass: '입장권',
};
// 텔레그램 빠른 예약의 옵션 코드(quick-book-form.js)
const OPTIONS = { childseat: '카시트', picket: '이름 팻말', guide: '가이드 동행' };
const STAYS = { Seoul: '서울', 'at the destination': '여행지', 'back to Seoul every day': '매일 서울로 돌아옴' };
// 투어와 차터의 가는 곳은 장소 칸이 비고 상품에만 있다. 이름은 닫힌 목록에서만 읽는다(customer-labels.js 의 투어 제목·상품 코드).
const TRIP_AREAS = [
  [/서울·경주·부산/, '서울·경주·부산'], [/단양/, '단양'], [/강화/, '인천 강화도'], [/DMZ/, '파주 DMZ'], [/춘천/, '가평·춘천'], [/남이섬/, '가평 남이섬'],
  [/경주·전주/, '경주·전주'], [/경주/, '경주'], [/부산/, '부산'], [/강원/, '강원'], [/스키/, '스키장'], [/서울 근교/, '서울 근교'], [/서울/, '서울'],
];
const NO_LABEL = new Set(['코코트립 서비스', '여러 건 예약']);
const pick = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : '');

// [꼴, 우리 말 줄]. 줄이 '' 이면 말없이 뺀다.
const RIDE_PARTS = [
  [/^Vehicle: ([a-z0-9_]{1,20})$/i, (v) => (pick(VEHICLES, v.toLowerCase()) ? `차: ${pick(VEHICLES, v.toLowerCase())}` : '')],
  [/^(EN|KO|JA|ZH) driver$/, (v) => `손님 언어: ${LANGS[v]}`],
  [/^Driver lang: (EN|KO|JA|ZH)$/, (v) => `손님 언어: ${LANGS[v]}`],
  [/^Add-ons: ([a-z_, ]{1,200})$/, (v) => {
    const names = v.split(', ').map((id) => pick(ADD_ONS, id)).filter(Boolean);
    return names.length ? `추가: ${names.join(', ')}` : '';
  }],
  [/^Hanbok: ([1-9]\d?) pax$/, (v) => `한복: ${v}명`],
  [/^Stay: (Seoul|at the destination|back to Seoul every day)$/, (v) => `숙소: ${STAYS[v]}`],
  [/^Flight arrives: ([01]\d:[0-5]\d|2[0-3]:[0-5]\d)$/, (v) => `비행기 도착: ${v}`],
];

const KNOWN_PART = /^(Tour|Charter|Name|Phone|Messenger|Pickup|Pickup address|Drop-off address|Vehicle|Date|Last day|Stay|Terminal|Flight|Flight arrives|Luggage|Time|Slot|Add-ons|Hanbok|Driver lang|Notes|Terms agreed|Marketing|Child under 14|Guardian consent):|^Inline booking from plan |^✈|^\d{1,3} pax$|^(EN|KO|JA|ZH)(\/[A-Z]{2})* driver$/;

/** @returns {string[]} */
export function rideNotes(booking) {
  const memo = typeof booking.memo === 'string' ? booking.memo : '';
  const lines = memo.split(' | ').map((part) => {
    for (const [re, line] of RIDE_PARTS) { const m = re.exec(part.trim()); if (m) return line(m[1]); }
    return '';
  }).filter(Boolean);
  // 아는 머리가 아니면(운영자나 다른 창이 적은 메모) 요청일 수 있다
  const loose = memo.split(' | ').some((p) => p.trim() && !KNOWN_PART.test(p.trim()));
  const options = [
    ...(Array.isArray(booking.options) ? booking.options : []),
    booking.requireCarSeat === true ? 'childseat' : '', booking.requirePicket === true ? 'picket' : '',
  ];
  const extras = [...new Set(options.map((o) => pick(OPTIONS, String(o))).filter(Boolean))];
  // 어느 쪽 주소인지 예약에 안 적혀 있다. 타는 곳이나 내리는 곳에 붙이면 틀릴 수 있어 따로 적는다.
  const hotel = noMoney(booking, cleanPickupText(booking.hotelAddress));
  if (hotel) lines.push(`숙소: ${hotel}`);
  if (extras.length) lines.push(`준비: ${extras.join(', ')}`);
  // 적혔는데 꼴이 달라 못 보여 주는 편명·메신저·옵션
  const typedFlight = airField(booking, 'flightNumber', 'Flight');
  const lost = (typedFlight && !FLIGHT.test(typedFlight)) || (memoValue(booking, 'Messenger') && !rideMessenger(booking).includes(': '))
    || (cleanPickupText(booking.hotelAddress) && !hotel)
    || (typeof booking.dispatchMemo === 'string' && booking.dispatchMemo.trim()) // 운영자가 배차하며 적은 말
    || options.some((o) => o && !pick(OPTIONS, String(o)));
  return [...new Set(lines), ...(memoHasRequestText(memo) || loose || lost ? ['손님 요청이나 메모가 있어요. 내용은 운영자에게 확인해 주세요.'] : [])];
}
const memoHasRequestText = (memo) => memoHasCustomerRequest(memo.split(' | ').filter((p) => !/^(Add-ons|Hanbok): /.test(p)).join(' | '));

/** 상품 이름. 닫힌 목록에 없으면 '' (적힌 글을 그대로 내보내지 않는다). */
export function rideProduct(booking) {
  const code = productCode(booking);
  const label = customerServiceLabel({ productType: code, memo: booking.memo }, 'ko').replace(' (정산 대기)', '');
  return label === code || label.replace(/-/g, '_') === code || NO_LABEL.has(label) ? '' : label;
}
/** 내리는 곳 칸이 빈 예약의 가는 지역: 장바구니 차터는 'Charter: 출발 → 도착' 에서, 투어는 상품 이름에서. 공항 이동은 추측하지 않는다. */
export function tripArea(booking) {
  const cart = /^Charter: [^|]* → ([^|]+?)(?: \| |$)/.exec(String(booking.memo || ''));
  const area = cart ? dispatchArea(cart[1]) : '';
  if (area || isAirportRide(booking)) return area;
  // 운영자가 달력에 적은 상품 이름("서울 출발 강릉 투어")은 어느 쪽이 가는 곳인지 몰라 읽지 않는다. 닫힌 상품 이름만 본다.
  const found = TRIP_AREAS.find(([re]) => re.test(rideProduct(booking)));
  return found ? found[1] : '';
}

export const isMultiDay = (booking) => /multi_?day/.test(productCode(booking));
const isAirportRide = (booking) => /^airport(?:_|$)/.test(productCode(booking));
/** 공항 칸 → 빠른 예약의 바깥 자리 → 메모 차례로 읽는다. */
const airField = (booking, key, memoName) => String((booking.airport && booking.airport[key]) || booking[key] || memoValue(booking, memoName) || '').trim();

const TERMINALS = { GMP_DOM: '국내선', GMP_INT: '국제선', 국내선: '국내선', 국제선: '국제선' };
function terminalText(booking) {
  const typed = airField(booking, 'terminal', 'Terminal');
  const m = /^(?:인천(?:국제)?공항\s*)?(?:제\s*)?T?(?:erminal\s*)?([12])\s*(?:여객\s*)?(?:터미널)?$/i.exec(typed);
  return m ? `${m[1]}터미널` : pick(TERMINALS, typed);
}

/** 터미널, 편명 꼴, 짐 개수만. */
export function rideFlight(booking) {
  const flight = airField(booking, 'flightNumber', 'Flight');
  const quick = { luggage: { small: booking.luggageSmall, medium: booking.luggageMedium, large: booking.luggageLarge } };
  const { luggage } = { ...airportDetails(quick), ...airportDetails(booking.airport) };
  const bags = Object.values(luggage || {}).reduce((sum, n) => sum + n, 0);
  return [terminalText(booking), FLIGHT.test(flight) ? flight.toUpperCase() : '', bags > 0 && bags < 100 ? `짐 ${bags}개` : ''].filter(Boolean).join(' · ');
}

/** 플랜 화면의 공항 상품은 이름에 공항이 들어 있다(pricing_spec: PUS·CJU·GMP pickup). 나머지는 손님이 고른 터미널로만 안다. */
function planAirport(booking) {
  const fixed = /^airport_(busan_metro|jeju_metro|gimpo)/.exec(productCode(booking));
  if (fixed) return { busan_metro: 'PUS', jeju_metro: 'CJU', gimpo: 'GMP' }[fixed[1]];
  const terminal = airField(booking, 'terminal', 'Terminal');
  return /^T[12]$/.test(terminal) ? 'ICN' : /^GMP_/.test(terminal) ? 'GMP' : '';
}

/**
 * 예약을 기사님께 맞게 읽는다.
 * 1) 손님이 내 예약에서 고친 까닭을 적으면 메모가 통째로 바뀐다(modifyBooking). 처음 메모는 수정 이력에 있어서 그것으로 읽고, 새 글은 요청이 있다고만 알린다.
 * 2) 플랜 화면의 예약(InlineBookingCard)은 '타는 곳' 칸을 믿을 수 없다. 공항 픽업은 그 칸에 내릴 지역 이름이 들어 있다. 어느 공항인지 모르면 비워 운영자에게 묻게 한다.
 */
export function rideView(source) {
  if (!source) return source;
  const raw = { ...source, pickupLocation: noMoney(source, source.pickupLocation), dropoffLocation: noMoney(source, source.dropoffLocation) };
  const edits = Array.isArray(raw.modifications) ? raw.modifications : [];
  const first = edits.map((m) => m && m.changes && m.changes.memo).find((c) => c && typeof c.from === 'string' && c.from.trim());
  const booking = first && raw.memo !== first.from ? { ...raw, memo: `${first.from} | Notes: 고침` } : raw;
  if (booking.dropoffLocation || !/^Inline booking from plan /.test(String(booking.memo || ''))) return booking;
  // 차터·콤보 카드는 손님이 주소를 비우면 타는 곳 칸에 상품 이름이 들어간다
  if (!isAirportRide(booking)) return memoValue(booking, 'Pickup') ? booking : { ...booking, pickupLocation: '' };
  return { ...booking, pickupLocation: planAirport(booking), dropoffLocation: booking.pickupLocation, dropoffIsRegion: true };
}

/** 예약에 저장되지 않아 일의 크기를 잘못 알 수 있는 상품. 금액을 보고 정하기 전에 알려야 해서 수락 전에도 보인다. */
export function rideAsk(booking) {
  const code = productCode(booking);
  if (code === 'charter_transfer') return ['왕복인지 편도인지 운영자에게 확인해 주세요.'];
  if (/^combo(?:_|$)/.test(code)) return ['공항 픽업이 들어 있는 상품이에요. 처음 타는 곳을 운영자에게 확인해 주세요.'];
  return [];
}

/** 표에 없는 공항(대구·청주…)도 적힌 글로 안다. 공항대로·공항동 같은 길 이름과 공항 이름이 붙은 호텔은 공항이 아니다. */
const isAirport = (value) => {
  const typed = typeof value === 'string' ? value : '';
  if (/호텔|hotel|hostel|호스텔|게스트하우스|guest ?house|리조트|resort|ホテル|酒店/i.test(typed)) return false;
  return /공항(?!\s*(?:\d*\s*대로|동(?=[\s\d]*\d|$)|철도|버스|로\s*\d))|airport(?!-)|空港|机场/i.test(`${typed} ${customerDropoffLabel(typed, 'ko')}`);
};

/** 비었거나 지역 이름·지역 코드뿐인 장소. 공항은 터미널로 따로 본다. */
function regionOnly(value) {
  const typed = typeof value === 'string' ? value.trim() : '';
  const area = dispatchArea(typed);
  if (isAirport(typed)) return false;
  if (/^[a-z-]+$/i.test(typed) && area) return true; // 'Myeongdong' 처럼 지역 이름 한 낱말
  return !typed || customerDropoffLabel(typed, 'ko') !== typed || area === typed || area.endsWith(` ${typed}`);
}

/** 기사님이 꼭 알아야 하는데 예약에 없는 것. 말없이 비우지 않고 운영자에게 묻게 한다. */
export function rideMissing(booking, { guest, phone, flight, fixedPlace }) {
  // 공항에서 타면 상품이 무엇이든(투어·도시 간 이동) 터미널과 편명이 있어야 만난다
  const arrival = isAirport(booking.pickupLocation);
  const air = arrival || /^(?:combo_)?airport(?:_|$)/.test(productCode(booking));
  const icn = /인천/.test(dispatchArea(booking.pickupLocation) + dispatchArea(booking.dropoffLocation));
  return [
    guest ? '' : '손님 이름', phone ? '' : '손님 전화번호',
    !fixedPlace && regionOnly(booking.pickupLocation) && !rideAddress(booking, 'pickup') ? '타는 곳 주소' : '',
    !fixedPlace && (isAirportRide(booking) || productCode(booking) === 'charter_transfer') && (booking.dropoffIsRegion || regionOnly(booking.dropoffLocation)) && !rideAddress(booking, 'dropoff') ? '내리는 곳 주소' : '',
    air && icn && !/터미널/.test(flight + dispatchArea(booking.pickupLocation) + dispatchArea(booking.dropoffLocation)) ? '터미널' : '',
    arrival && !FLIGHT.test(airField(booking, 'flightNumber', 'Flight')) ? '편명' : '',
  ].filter(Boolean);
}

const phoneText = (value) => {
  // 번호 꼴만 꺼낸다: "010-0000-0000 (카톡)" → 번호만
  const typed = typeof value === 'string' ? value : '';
  // 국내 휴대폰은 자릿수가 정해져 있다. 뒤에 "2명"이 붙어 있어도 번호까지만 읽는다.
  const m = /(?<!\d|\+[\d ()-]*)(?:\+?82[ -]?(?:\(0\)|0)?|0)1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/.exec(typed) || /(?:\+ ?)?\(?\d[\d ()./-]{6,}\d/.exec(typed);
  const digits = m ? m[0].replace(/\D/g, '') : '';
  return digits.length >= 8 && digits.length <= 15 ? m[0] : '';
};
const memoValue = (booking, name) => {
  const part = String(booking.memo || '').split(' | ').find((p) => p.startsWith(`${name}: `));
  return part ? part.slice(name.length + 2).trim() : '';
};
export const rideGuest = (booking) => noMoney(booking, bookingGuestName(booking).replace(/^-+$/, '') || cleanContactName(memoValue(booking, 'Name')));
/** 차터 바로 결제는 호텔 주소가 메모에만 있고 장소 칸은 지역 코드다. 장소 칸과 같은 정리를 거친 주소를 뒤에 붙인다. */
export function rideAddress(booking, side) {
  return noMoney(booking, cleanPickupText(memoValue(booking, side === 'pickup' ? 'Pickup address' : 'Drop-off address')));
}
export const ridePhone = (booking) => phoneText(booking.customerPhone) || phoneText(memoValue(booking, 'Phone'));

/** 예약창의 메신저 칸은 '앱: 아이디' 꼴이다. 아이디 꼴이 아니면(문장, 금액) 앱 이름만. */
export function rideMessenger(booking) {
  const m = /^(WhatsApp|KakaoTalk|LINE|WeChat)(?:: ?(.*))?$/i.exec(memoValue(booking, 'Messenger'));
  if (!m) return '';
  const id = noMoney(booking, (m[2] || '').trim());
  return phoneText(id) === id && id || /^(?=.*[a-z])[\w.@-]{2,40}$/i.test(id) ? `${m[1]}: ${id}` : m[1];
}
