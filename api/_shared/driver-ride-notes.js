/**
 * 수락한 기사님께 보여 주는 운행 정보 (2026-12-23, Astra 검토 뒤 다시 짬).
 *
 * 예약 메모에는 손님이 자유롭게 적은 글이 섞여 있다(낸 금액, 사정, 다른 연락처…). 글을 걸러 내는 대신 **정해진 꼴만 골라 우리 말로 다시 적는다**.
 * 표에 없는 조각은 내용을 보내지 않고, 요청 글이 있다는 것만 알려 운영자에게 묻게 한다. 새 조각은 이 표에 넣기 전에는 나가지 않는다.
 * 조각 꼴은 TourBookingDialog fullMemo · charterGuestMemo · charterCartItem 이 쓰는 것과 같다.
 */
import { airportDetails, memoHasCustomerRequest } from './booking-details.js';
import { bookingGuestName, cleanContactName, cleanPickupText } from './booking-contact.js';

const FLIGHT = /^[A-Z0-9]{2,3}[ -]?\d{1,4}[A-Z]?$/i;
const VEHICLES = { sedan: '세단', suv: 'SUV', staria: '스타리아', carnival: '카니발', solati: '쏠라티', sprinter: '스프린터', minibus: '미니버스', bus: '버스' };
const LANGS = { EN: '영어', KO: '한국어', JA: '일본어', ZH: '중국어' };
const ADD_ONS = {
  japanese_driver: '일본어 가능 기사', chinese_driver: '중국어 가능 기사', private_guide: '가이드 동행', licensed_guide: '가이드 동행',
  child_booster_seat: '카시트(부스터)', child_seat: '카시트', airport_picket: '이름 팻말', hanbok_rental: '한복 대여',
};
const STAYS = { Seoul: '서울', 'at the destination': '여행지', 'back to Seoul every day': '매일 서울로 돌아옴' };
const pick = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : '');

// [꼴, 우리 말 줄]. 줄이 '' 이면 말없이 뺀다.
const RIDE_PARTS = [
  [/^Vehicle: ([a-z]{1,20})$/i, (v) => (pick(VEHICLES, v.toLowerCase()) ? `차: ${pick(VEHICLES, v.toLowerCase())}` : '')],
  [/^(EN|KO|JA|ZH) driver$/, (v) => `손님 언어: ${LANGS[v]}`],
  [/^Add-ons: ([a-z_, ]{1,200})$/, (v) => {
    const names = v.split(', ').map((id) => pick(ADD_ONS, id)).filter(Boolean);
    return names.length ? `추가: ${names.join(', ')}` : '';
  }],
  [/^Hanbok: ([1-9]\d?) pax$/, (v) => `한복: ${v}명`],
  [/^Stay: (Seoul|at the destination|back to Seoul every day)$/, (v) => `숙소: ${STAYS[v]}`],
  [/^Flight arrives: ([01]\d:[0-5]\d|2[0-3]:[0-5]\d)$/, (v) => `비행기 도착: ${v}`],
];

const KNOWN_PART = /^(Tour|Charter|Name|Phone|Messenger|Pickup|Pickup address|Drop-off address|Vehicle|Date|Last day|Stay|Terminal|Flight|Flight arrives|Luggage|Time|Slot|Add-ons|Hanbok|Driver lang|Notes|Terms agreed|Marketing|Child under 14|Guardian consent):|^✈|^\d{1,3} pax$|^(EN|KO|JA|ZH)(\/[A-Z]{2})* driver$/;

/** @returns {string[]} */
export function rideNotes(booking) {
  const memo = typeof booking.memo === 'string' ? booking.memo : '';
  const lines = memo.split(' | ').map((part) => {
    for (const [re, line] of RIDE_PARTS) { const m = re.exec(part.trim()); if (m) return line(m[1]); }
    return '';
  }).filter(Boolean);
  // 아는 머리가 아니면(운영자나 다른 창이 적은 메모) 요청일 수 있다
  const loose = memo.split(' | ').some((p) => p.trim() && !KNOWN_PART.test(p.trim()));
  return [...new Set(lines), ...(memoHasRequestText(memo) || loose ? ['손님 요청이나 메모가 있어요. 내용은 운영자에게 확인해 주세요.'] : [])];
}
const memoHasRequestText = (memo) => memoHasCustomerRequest(memo.split(' | ').filter((p) => !/^(Add-ons|Hanbok): /.test(p)).join(' | '));

/** 공항 칸: 터미널 1·2, 편명 꼴, 짐 개수만. */
export function rideFlight(booking) {
  const air = airportDetails(booking.airport) || {};
  const terminal = /^T?([12])$/i.exec(String(air.terminal || '').trim());
  const flight = String(air.flightNumber || '').trim();
  const bags = Object.values(air.luggage || {}).reduce((sum, n) => sum + n, 0);
  return [terminal ? `${terminal[1]}터미널` : '', FLIGHT.test(flight) ? flight.toUpperCase() : '', bags > 0 && bags < 100 ? `짐 ${bags}개` : ''].filter(Boolean).join(' · ');
}

const phoneText = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  const digits = text.replace(/\D/g, '');
  return /^\+?[\d ()-]+$/.test(text) && digits.length >= 8 && digits.length <= 15 ? text : '';
};
const memoValue = (booking, name) => {
  const part = String(booking.memo || '').split(' | ').find((p) => p.startsWith(`${name}: `));
  return part ? part.slice(name.length + 2).trim() : '';
};
export const rideGuest = (booking) => bookingGuestName(booking) || cleanContactName(memoValue(booking, 'Name'));
/** 차터 바로 결제는 호텔 주소가 메모에만 있고 장소 칸은 지역 코드다. 장소 칸과 같은 정리를 거친 주소를 뒤에 붙인다. */
export const rideAddress = (booking, side) => cleanPickupText(memoValue(booking, side === 'pickup' ? 'Pickup address' : 'Drop-off address'));
export const ridePhone = (booking) => phoneText(booking.customerPhone) || phoneText(memoValue(booking, 'Phone'));

/** 예약창의 메신저 칸은 '앱: 아이디' 꼴이다. 아이디 꼴이 아니면(문장, 금액) 앱 이름만. */
export function rideMessenger(booking) {
  const m = /^(WhatsApp|KakaoTalk|LINE|WeChat)(?:: ?(.*))?$/i.exec(memoValue(booking, 'Messenger'));
  if (!m) return '';
  const id = (m[2] || '').trim();
  return phoneText(id) || /^(?=.*[a-z])[\w.@-]{2,40}$/i.test(id) ? `${m[1]}: ${id}` : m[1];
}
