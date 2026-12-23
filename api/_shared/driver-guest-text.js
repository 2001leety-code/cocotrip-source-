/**
 * 손님이 직접 적은 글은 운영자가 확인한 것만 기사님께 보인다 (2026-12-23, Astra 일곱 번째 검토 뒤 다시 짬).
 *
 * 손님이 낸 금액은 기사님께 보이면 안 되는데, 손님은 어느 칸에든 무엇이든 적을 수 있다. 글에서 금액을 가려내는 방법은 고칠 때마다 새 틈이 나왔다.
 * 그래서 가려내지 않는다. 운영자가 링크를 만들 때 이 글들을 보고, 보여도 되는 것만 고른다(key 를 createDriverOffers 의 shown 으로 보낸다).
 *   - 고르지 않은 글은 나가지 않는다. 장소는 지역 이름(닫힌 표)만, 나머지는 "운영자에게 확인"으로 나간다.
 *   - key 는 글의 해시다. 링크를 만든 뒤 손님이 글을 바꾸면 맞지 않아 저절로 가려진다. 글 자체는 링크 기록에 저장하지 않는다.
 *   - 날짜·시간·인원·짐·터미널·편명·차·카시트 같은 것은 정해진 칸이라 확인 없이 보인다(driver-ride-notes.js).
 */
import { createHash } from 'node:crypto';
import { bookingGuestName, cleanContactName, cleanPickupText } from './booking-contact.js';
import { isMeetingPointBooking } from './booking-details.js';
import { concertVanDriverLines } from './concert-van.js';
import { dispatchArea } from './dispatch-area.js';
import { customerDropoffLabel } from './place-labels.js';

const plain = (value) => (typeof value === 'string' ? value.normalize('NFC').replace(/\p{C}+/gu, ' ').trim().slice(0, 300) : '');
const keyOf = (field, text) => createHash('sha256').update(JSON.stringify([field, text])).digest('hex').slice(0, 16);

export const memoValue = (booking, name) => {
  const part = String(booking.memo || '').split(' | ').find((p) => p.startsWith(`${name}: `));
  return part ? part.slice(name.length + 2).trim() : '';
};
/** 차터 바로 결제는 호텔 주소가 메모에만 있고 장소 칸은 지역 코드다. */
export const rideAddress = (booking, side) => cleanPickupText(memoValue(booking, side === 'pickup' ? 'Pickup address' : 'Drop-off address'));

/** 장소 칸이 닫힌 표의 이름뿐이면 그 이름("서울 강남·잠실", "인천국제공항"), 손님이 더 적은 것이 있으면 ''. */
function closedPlace(typed) {
  const label = customerDropoffLabel(typed, 'ko');
  if (label !== typed) return label;
  const area = dispatchArea(typed);
  const short = (text) => text.replace('국제공항', '공항');
  if (area && /^[a-z-]+$/i.test(typed)) return area; // 'Myeongdong' 처럼 지역 이름 한 낱말
  return area && (short(area) === short(typed) || area.endsWith(` ${typed}`)) ? typed : '';
}
function placeText(booking, side) {
  const typed = cleanPickupText(side === 'pickup' ? booking.pickupLocation : booking.dropoffLocation);
  const address = rideAddress(booking, side);
  const closed = closedPlace(typed);
  const name = closed || typed;
  return { text: name.includes(address) ? name : [name, address].filter(Boolean).join(' · '), open: !address && (!typed || closed !== ''), area: closed || dispatchArea(typed) || dispatchArea(address) };
}
const MESSENGER = /^(WhatsApp|KakaoTalk|LINE|WeChat)(?:: ?(.*))?$/i;

// 운영자에게 "금액 같아요"라고 알리는 데만 쓴다. 못 알아봐도 운영자가 글을 직접 본다.
const PRICE_WORDS = /[$₩￦€¥£฿]|usd|krw|won\b|dollar|euro|paid|deposit|\d\s*(?:원|만|불|달러)|[십백천만]\s*(?:원|불|달러)|결제|입금|예약금|금액/i;

/**
 * 운영자가 확인할 글. 비었거나 닫힌 표의 이름뿐인 칸은 없다.
 * @returns {{ field: string, label: string, text: string, key: string, price: boolean }[]} price = 금액이 섞인 것 같다
 */
export function guestTexts(booking) {
  const van = [];
  const isVan = concertVanDriverLines(booking, (text) => { van.push(text); return ''; }).length > 0;
  const fixed = isVan || isMeetingPointBooking(booking);
  const [pickup, dropoff] = ['pickup', 'dropoff'].map((side) => placeText(booking, side));
  const app = MESSENGER.exec(memoValue(booking, 'Messenger'));
  const list = [
    ['guest', '손님 이름', cleanContactName(bookingGuestName(booking)) || cleanContactName(memoValue(booking, 'Name'))],
    ['phone', '손님 전화번호', booking.customerPhone || memoValue(booking, 'Phone')],
    ['messenger', '메신저', app && !app[2] ? '' : memoValue(booking, 'Messenger')],
    ['pickup', '타는 곳', fixed || pickup.open ? '' : pickup.text],
    ['dropoff', '내리는 곳', isVan || dropoff.open ? '' : dropoff.text],
    ['van', '호텔', van.join(' · ')],
    ['hotel', '숙소', cleanPickupText(booking.hotelAddress)],
  ];
  return list.map(([field, label, value]) => ({ field, label, text: plain(value) })).filter((item) => item.text)
    .map((item) => ({ ...item, key: keyOf(item.field, item.text), price: PRICE_WORDS.test(item.text.normalize('NFKC')) }));
}

/** 확인한 글과 가린 글. area = 가렸을 때 대신 보일 지역 이름. */
export function shownTexts(booking, shown) {
  const okay = new Set(Array.isArray(shown) ? shown : []);
  const all = guestTexts(booking);
  const text = Object.fromEntries(all.filter((item) => okay.has(item.key)).map((item) => [item.field, item.text]));
  const app = MESSENGER.exec(memoValue(booking, 'Messenger'));
  const place = (side) => { const { text: typed, open, area } = placeText(booking, side); return text[side] || (open ? typed : area); };
  return {
    guest: text.guest || '',
    phone: text.phone || '',
    messenger: text.messenger || (app ? app[1] : ''),
    pickup: place('pickup'),
    dropoff: place('dropoff'),
    van: text.van || '',
    hotel: text.hotel || '',
    has: new Set(all.map((item) => item.field)),
    hidden: all.filter((item) => !okay.has(item.key)).map((item) => item.label),
  };
}

/** 전화 걸기 단추는 칸에 전화번호만 적혀 있을 때만 나온다. */
export function telOf(phone) {
  if (!/^(?:\+|00)?[\d ().-]+$/.test(phone)) return '';
  const digits = phone.replace('(0)', '').replace(/[^\d+]/g, '');
  return /^\+?\d{8,15}$/.test(digits) ? digits : '';
}
