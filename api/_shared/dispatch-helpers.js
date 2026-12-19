/**
 * Dispatch helpers — driver bot 배차 메시지 발송 공통 로직.
 *
 * 기존 admin /dispatch 핸들러 (telegram-webhook-admin.js) 의 로직을 추출해
 * booking-processor (결제 직후 자동 배차) 에서도 재사용할 수 있게 함.
 *
 * 흐름 (기존 admin /dispatch 와 동일):
 *   1. driver bot 으로 [✓ 수락] / [✗ 거절] 인라인 키보드 메시지 발송
 *   2. dispatch_messages/{orderID}_{driverChatId} 로그 기록 (status='sent', expiresAt=+10분)
 *   3. bookings/{orderID} 에 dispatchedAt / dispatchedTo 기록
 *
 * 콜백 처리는 telegram-webhook-driver.js 의 handleAccept / handleReject 가 담당.
 *
 * 호출처:
 *   - api/telegram-webhook-admin.js (/dispatch 명령) — 직접 인라인 (legacy)
 *   - api/booking-processor.js (자동 배차 broadcast, 옵션) — broadcastDispatchToDrivers
 */
import { callBot } from './telegram-bot.js';
import { escapeTelegram as esc } from './escape.js';
import { isPreviewSuppressed, operatorSuppressedReceipt } from './preview-notification-policy.js';
import { initAdminDb } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { computeExpiryDate } from './dispatch-sweep.js';
import { bookingPickupTime } from './pickup-time.js';
import { isAirportBooking, isMeetingPointBooking, isNoRideBooking, MEETING_POINT, MEETING_POINT_TIME, memoDetails, memoWithoutAirportNote, memoWithoutPickup, productCode } from './booking-details.js';
import { bookingGuestName } from './booking-contact.js';
import { customerServiceLabel } from './customer-labels.js';
import { customerDropoffLabel, customerPickupLabel } from './place-labels.js';
import { loadPricingSpec } from './pricing.js';

/**
 * 처리방침 제3·7조 "렌터카 회사·기사에게 준 정보 = 운행 끝난 뒤 1개월".
 * 회사·기사 기기는 우리가 지울 수 없어 배차 글마다 부탁한다(자동 배차·수동 /dispatch·수락 뒤 글 공용).
 */
export const DISPATCH_RETENTION_NOTICE = '운행이 끝나면 1개월 안에 이 예약 정보를 지워 주세요.';

/**
 * 배차 메시지 텍스트 빌드 — admin /dispatch 와 동일한 포맷.
 */
function buildDispatchText(orderID, booking) {
  const productLabel = booking.product || booking.productType || '-';
  // 손님 바우처·메일에 찍히는 시각과 같은 값(처리기 예약·bookings 문서 둘 다). HH:MM 꼴만 통과, 없으면 줄 없음.
  const pickupTime = bookingPickupTime(booking);
  // 집합 장소 상품: 메모의 'Pickup: 손님 호텔' 조각은 기사 글에서 뺀다(저장 메모는 그대로).
  const memo = isMeetingPointBooking(booking) ? memoWithoutPickup(booking.memo) : booking.memo;
  // 2026-10-26: parse_mode HTML 직접 발송 — 동적 값은 escapeTelegram (고객 메모의 '<'·'&' 로 발송 실패 방지).
  return (
    `<b>새 배차 요청</b>\n` +
    `예약번호: <code>${esc(orderID)}</code>\n` +
    `상품: ${esc(productLabel)}\n` +
    `날짜: ${esc(booking.tourDate || '-')}\n` +
    (pickupTime ? `시간: ${pickupTime}\n` : '') +
    `인원: ${esc(booking.paxCount || '?')}명\n` +
    // 집합 장소 상품(서울 나이트투어): 손님 메일·바우처와 같은 집합 장소·시각 — 손님 호텔로 가지 않게(2026-12-14).
    (isMeetingPointBooking(booking)
      ? `집합: ${MEETING_POINT.ko.place} (${MEETING_POINT_TIME})\n`
      : `픽업: ${esc(booking.pickupLocation || '-')}\n`) +
    (booking.dropoffLocation ? `드롭오프: ${esc(booking.dropoffLocation)}\n` : '') +
    (memo ? `\n메모: ${esc(memo)}\n` : '') +
    `\n10분 내 응답 부탁드립니다.\n${DISPATCH_RETENTION_NOTICE}`
  );
}

// 손님이 쓴 글에 섞인 이메일·전화번호 꼴을 가린다(전각 숫자와 일본 입력기 줄표는 먼저 반각으로). 날짜·시각은 먼저 집어
// 그대로 두고, 괄호 안 우편번호 "(05551)" 앞과 "1203호" 앞에서는 끊는다. 숫자 9개 이상, 또는 국가번호 없는 홍콩·싱가포르 꼴 8개를 전화로 본다.
// ponytail: 꼴만 본다 — 글자로 된 이름·메신저 아이디는 못 거른다. 그래서 화면이 "다 잡지는 못합니다"라고 말한다.
const DATE_OR_TIME = /(?:19|20)\d{2}(?:[-./]\d{1,2}[-./]\d{1,2}|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d|[-.]\d{3})|(?:0?[1-9]|[12]\d|3[01])[-./](?:0?[1-9]|[12]\d|3[01])[-./](?:19|20)\d{2}(?!\d|[-.]\d{3})|\d{1,2}:\d{2}(?!\d)/;
const CONTACT = new RegExp(`(${DATE_OR_TIME.source})|\\+?\\d(?:[\\d\\s).-]|\\((?!\\d{5}\\))){7,}\\d(?!\\d|호(?!텔|스))|(?<!\\d)[2-9]\\d{3}[ -]?\\d{4}(?!\\d)`, 'g');
const maskContact = (text) => String(text || '').slice(0, 2000).normalize('NFKC')
  .replace(/(?<=\d)\s?[\u2010-\u2015\u2212\u30FC\u30FB]+\s?(?=\d)/g, '-')
  .replace(/[^\s@|]+@[^\s@|]+\.[^\s@|]+/g, '(연락처 생략)')
  .replace(CONTACT, (m, dateOrTime) => (dateOrTime || m.replace(/\D/g, '').length < 8 || (m.replace(/\D/g, '').length === 8 && !/^[2-9]\d{3}[ -]?\d{4}$/.test(m)) ? m : '(연락처 생략)'))
  .trim();

const VEHICLE_KO = { staria: '스타리아', staria_9: '스타리아 9인승', sprinter: '스프린터', bus: '버스' };
const DRIVER_LANG_KO = { EN: '영어', JA: '일본어', ZH: '중국어', KO: '한국어' };
// 전세에서 돈을 낸 선택 항목(charterAddOnMemo 가 메모에 남긴 이름).
const CHARTER_ADDON_KO = { licensed_guide: '면허 가이드', airport_picket: '이름 피켓', child_seat: '카시트' };
// 손님이 쓰는 칸(이름·요청사항) 앞 조각만 본다 — 요청 칸에 '| Add-ons: …' 나 '| Charter: …' 를 적어 꾸밀 수 없게.
const systemParts = (memo) => {
  const parts = String(memo || '').split(' | ');
  const end = parts.findIndex((p) => /^(?:Name|Phone|Messenger|Notes): /.test(p));
  return end < 0 ? parts : parts.slice(0, end);
};
const charterAddOns = (memo) => (systemParts(memo).find((p) => /^Add-ons: [a-z_]+(?:, [a-z_]+)*$/.test(p)) || '')
  .replace('Add-ons: ', '').split(', ').filter((id) => CHARTER_ADDON_KO[id]);
// 운영자가 손으로 넣은 예약(관리자 달력 · 봇 빠른 예약, 1월에 봇과 같이 없앤다) — 메모·상품 칸이 운영자 글이고 확인 메일이 안 나간다.
const isManual = (b) => b.createdBy === 'admin' || b.paymentMethod === 'admin-quick-book';
const wantsPicket = (b) => b.requirePicket === true || charterAddOns(b.memo).includes('airport_picket');
// 기사가 이름 피켓을 드는 예약 = 피켓을 산 공항 예약, 그리고 확인 메일이 "호텔 로비에서 이름 피켓을 들고 대기"라고 약속한 예약
// (_send-email.js noteSign 과 같은 조건). 처리방침 제7조: 이때만 피켓에 적을 이름을 맡은 기사에게 준다(운영자 2026-12-19).
const holdsNameSign = (b) => wantsPicket(b) || (!isManual(b) && !isNoRideBooking(b) && !isMeetingPointBooking(b) && !isAirportBooking(b));
const signName = (b) => {
  const name = maskContact(bookingGuestName(b));
  if (!name || name === '-' || name === 'Guest' || name.includes('연락처 생략')) return '(이름)';
  return b.bookerName || b.customerName || isManual(b) ? name : `${name} (결제자 이름)`; // 폼 이름이 없는 예약 — 여행자와 다를 수 있다
};
// 내릴 곳: 장바구니로 산 전세·공항 예약은 칸이 없고 메모의 'Charter: A → B'(charterCartItem.ts)에만 있다.
const dropoffOf = (b) => String(b.dropoffLocation || '').trim()
  || (/^Charter: .+ → (.+)$/.exec(systemParts(b.memo).find((p) => p.startsWith('Charter: ')) || '') || [])[1] || '';
// 하루 전세는 내릴 곳 칸에 장소가 아니라 상품 코드(seoul-city 들)가 온다.
const isDayTourCode = (place) => Boolean((loadPricingSpec()?.daily_tour_prices || {})[place]);
const needsDropoff = (b) => /^(?:airport|charter|combo)_/.test(productCode(b)) && !memoDetails(b.memo)?.tourName;
// 예약 창이 요청사항('Notes: …') 뒤에 잇는 조각 — 여기서 손님 글이 끝난다.
const AFTER_NOTES = /^(?:Terms agreed|Marketing|Child under 14|Guardian consent|Slot): /;

// 처리기가 메모 앞에 붙이는 공항 줄("✈ …")을 떼야 'Tour:' 가 다시 첫 조각이 된다(확인 메일과 같은 길).
const withoutAirportNote = (booking) => ({ ...booking, memo: memoWithoutAirportNote(booking?.memo, booking?.airport) || '', airport: booking?.airport || flatAirport(booking) });
// 봇 빠른 예약은 공항 칸이 납작하다(terminal·flightNumber·luggageSmall …).
const flatAirport = (b) => (b?.terminal || b?.flightNumber || b?.luggageTotal
  ? { terminal: b.terminal, flightNumber: b.flightNumber, luggage: { small: b.luggageSmall, medium: b.luggageMedium, large: b.luggageLarge } } : undefined);

/**
 * 예약 메모에서 기사에게 필요한 것만 고른다. 뺄 것이 아니라 남길 것을 정해 두어, 메모에 섞인 손님 이름·전화·메신저·
 * 보호자 동의 줄(charterCartItem.ts·TourBookingDialog.tsx)과 앞으로 새로 생길 조각은 저절로 빠진다.
 * 운영자가 손으로 넣은 예약(isManual)의 메모는 운영자가 쓴 글이라 통째로 요청사항으로 본다.
 */
function driverRequestLines(b) {
  const memo = String(b.memo || '');
  const parts = memo.split(' | ');
  const from = parts.findIndex((p) => p.startsWith('Notes: '));
  const rest = from < 0 ? [] : parts.slice(from);
  const end = rest.findIndex((p) => AFTER_NOTES.test(p));
  const notes = isManual(b) ? memo : (end < 0 ? rest : rest.slice(0, end)).join(' | ').slice('Notes: '.length);
  const { tourName, driverLanguage, addOns = [], hanbokCount } = memoDetails(memo) || {};
  const addOnNames = [...addOns.map((id) => loadPricingSpec().addons.items.find((a) => a.id === id).labels.ko), ...charterAddOns(memo).map((id) => CHARTER_ADDON_KO[id])];
  const asked = [maskContact(notes), b.requireCarSeat && '카시트', b.requirePicket && '이름 피켓'].filter(Boolean).join(' · ');
  return [
    tourName && `투어: ${tourName}`,
    driverLanguage && `기사 언어: ${DRIVER_LANG_KO[driverLanguage]}`,
    addOnNames.length > 0 && `추가 선택: ${addOnNames.join(', ')}`,
    hanbokCount && `한복: ${hanbokCount}명`,
    asked && `요청사항: ${asked}`,
  ];
}

/**
 * 맡은 기사에게만 보내는 배차 글(평문). 손님 연락처·메신저 ID 는 넣지 않고, 이름은 기사가 피켓을 드는 예약에만 넣는다 —
 * 줄을 더하려면 처리방침 제7조 제공 항목(예약 번호·상품·차종·이용 날짜와 시각·인원·장소·편명/터미널/짐·요청사항·피켓에 적을 이름)부터 본다.
 * dispatchMemo 는 운영자가 직접 쓴 글이라 그대로 둔다.
 */
export function buildDispatchShareText(orderID, booking, dispatchMemo) {
  const b = withoutAirportNote(booking);
  const pickupTime = bookingPickupTime(b);
  const meeting = isMeetingPointBooking(b);
  const { terminal, flightNumber, luggage } = (b.airport && typeof b.airport === 'object') ? b.airport : {};
  const bags = ['small', 'medium', 'large'].reduce((n, k) => n + (Number(luggage?.[k]) || 0), 0);
  const airport = [terminal && `터미널 ${maskContact(terminal)}`, flightNumber && `편명 ${maskContact(flightNumber)}`, bags && `짐 ${bags}개`].filter(Boolean).join(' · ');
  const dropoff = maskContact(customerDropoffLabel(dropoffOf(b), 'ko'));
  return [
    '새 배차 요청',
    `예약번호: ${b.bookingRef || orderID}`,
    `상품: ${customerServiceLabel(b, 'ko')}`,
    b.vehicleType && `차종: ${VEHICLE_KO[b.vehicleType] || b.vehicleType}`,
    `날짜: ${b.tourDate || '-'}`,
    pickupTime && `시간: ${pickupTime}`,
    `인원: ${b.paxCount || '?'}명`,
    meeting ? `집합: ${MEETING_POINT.ko.place} (${MEETING_POINT_TIME})` : `픽업: ${maskContact(customerPickupLabel(b.pickupLocation, 'ko')) || '(픽업 장소)'}`,
    (dropoff || needsDropoff(b)) && `드롭오프: ${dropoff || '(내릴 곳)'}`,
    holdsNameSign(b) && `피켓 이름: ${signName(b)}`,
    airport && `공항: ${airport}`,
    ...driverRequestLines(b),
    dispatchMemo && `전달 사항: ${dispatchMemo}`,
    `\n${DISPATCH_RETENTION_NOTICE}`,
  ].filter(Boolean).join('\n');
}

// ── 단체방 글 ──
const AIRPORT_KO = [['인공', /^ICN$|인천 ?(?:국제)?공항|incheon (?:int\S* )?airport|仁川.{0,2}(?:空港|机场|機場)/i], ['김공', /^GMP$|김포 ?(?:국제)?공항|gimpo (?:int\S* )?airport|金浦.{0,2}(?:空港|机场|機場)/i],
  ['부산공항', /^PUS$|김해 ?(?:국제)?공항|gimhae (?:int\S* )?airport/i], ['제주공항', /^CJU$|제주 ?(?:국제)?공항|jeju (?:int\S* )?airport/i]];
// 앞에서부터 처음 맞는 동네. 서울 밖이 먼저(춘천 명동은 춘천), 그다음 좁은 동네(명동 롯데호텔은 을지로에 있다).
const AREA_KO = [
  ['남이섬', /남이섬|nami ?(?:island|seom)/i], ['가평', /가평|gapyeong/i], ['춘천', /춘천|chuncheon/i], ['수원', /수원|suwon/i], ['파주', /파주|paju|\bDMZ\b/i], ['평창', /평창|pyeongchang/i],
  ['강릉', /강릉|gangneung/i], ['속초', /속초|sokcho/i], ['인천', /인천|incheon/i], ['부산', /부산|busan/i], ['경주', /경주|gyeongju/i], ['전주', /전주|jeonju/i],
  ['명동', /명동|myeong-?dong|明洞/i], ['홍대', /홍대|hongdae|hongik|弘大/i], ['강남', /강남|gangnam|江南/i], ['잠실', /잠실|jamsil|蚕室|蠶室/i],
  ['동대문', /동대문|dongdaemun|东大门|東大門/i], ['인사동', /인사동|insa-?dong|仁寺洞/i], ['을지로', /을지로|euljiro|eulji-ro/i], ['종로', /종로|jongno|钟路|鍾路/i],
  ['신촌', /신촌|sinchon|新村/i], ['이태원', /이태원|itaewon|梨泰院/i], ['용산', /용산|yongsan|龙山|龍山/i], ['여의도', /여의도|yeouido/i], ['마포', /마포|mapo/i], ['서초', /서초|seocho/i], ['송파', /송파|songpa/i], ['서울역', /서울역|seoul station/i],
  // 예약 창의 지역 코드
  ['서울', /^(?:SEOUL|SEL_METRO|서울)$/i], ['부산', /^BUS_METRO$/], ['제주', /^JEJU/i]];
// 서울 구 이름만(“3번 출구”·“입구”·사람 이름이 구 이름으로 나가지 않게).
const SEOUL_GU = /(?:^|\s)((?:강남|강동|강북|강서|관악|광진|구로|금천|노원|도봉|동대문|동작|마포|서대문|서초|성동|성북|송파|양천|영등포|용산|은평|종로|중|중랑)구)(?=\s|$)/;
const ROOM_AREA = '(지역)';
const ROOM_PRICE = '(가격)';

/** 장소 → 단체방에 적는 짧은 이름. 모르면 '(지역)' — 화면이 채우기 전에는 못 보내게 막는다. 주소·호텔 이름을 그대로 올리지 않는다. */
function roomPlace(place) {
  const s = String(place || '').trim();
  if (!s) return '';
  const hit = [...AIRPORT_KO, ...AREA_KO].find(([, re]) => re.test(s));
  if (hit) return hit[0];
  const zone = (loadPricingSpec()?.airport_transfer_prices || {})[s]; // 하차가 지역 코드로 남은 예약(seoul-central)
  if (zone && zone.name_ko) return zone.name_ko.split(' (')[0];
  const gu = SEOUL_GU.exec(s);
  return gu ? gu[1] : ROOM_AREA;
}

/** 상품 코드만 이름으로 바꾼다. 손으로 쓴 글(손님 이름이 섞일 수 있다)과 모르는 코드는 빈자리로 막는다. */
function roomProduct(b) {
  const name = /^[a-z0-9_]+$/i.test(productCode(b)) ? customerServiceLabel(b, 'ko') : '';
  return !name || name === customerServiceLabel({}, 'ko') ? '(상품)' : name;
}

/**
 * 기사 단체방에 올리는 짧은 글 — 대표님이 카톡에 쓰는 꼴(2026-12-19):
 *   12/19 인공픽업 / 피켓
 *   오전 10:30 픽업
 *   인공 > 명동
 *   3명 / 5캐리어 / 80k무
 * 예약번호·호텔 이름·주소·편명·요청사항은 넣지 않는다(맡은 기사님께만 buildDispatchShareText 로). 무 = 수수료 없음.
 * 가격은 사람이 적는다: 같은 동네라도 시각·차종에 따라 달라 코드가 정하지 않는다.
 */
export function buildDispatchRoomText(booking) {
  const b = withoutAirportNote(booking);
  const meeting = isMeetingPointBooking(b);
  const from = roomPlace(meeting ? MEETING_POINT.ko.place : b.pickupLocation);
  const place = dropoffOf(b);
  const to = isDayTourCode(place) ? '' : roomPlace(place) || (needsDropoff(b) ? ROOM_AREA : '');
  const isAirport = (p) => AIRPORT_KO.some(([name]) => name === p);
  const day = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(b.tourDate || ''));
  const kind = isAirport(from) ? `${from}픽업` : isAirport(to) ? `${to}샌딩` : roomProduct(b);
  const time = meeting ? MEETING_POINT_TIME : bookingPickupTime(b);
  const hour = Number(String(time || '').slice(0, 2));
  const luggage = (b.airport && b.airport.luggage) || {};
  const bags = ['small', 'medium', 'large'].reduce((n, k) => n + (Number(luggage[k]) || 0), 0);
  return [
    [`${day ? `${Number(day[1])}/${Number(day[2])}` : '(날짜)'} ${kind}`, wantsPicket(b) && '피켓', b.vehicleType !== 'staria' && VEHICLE_KO[b.vehicleType]].filter(Boolean).join(' / '),
    time ? `${hour < 6 ? '새벽' : hour < 12 ? '오전' : '오후'} ${time} ${isAirport(from) ? '픽업' : '출발'}` : '(시간)',
    [from || ROOM_AREA, to].filter(Boolean).join(' > '),
    [`${b.paxCount || '(인원)'}명`, bags && `${bags}캐리어`, `${ROOM_PRICE}k무`].filter(Boolean).join(' / '),
  ].join('\n');
}

/**
 * 단일 기사에게 인라인 키보드 배차 발송 + dispatch_messages 기록.
 *
 * @param {object} opts
 * @param {string} opts.orderID — bookings 도큐먼트 ID
 * @param {object} opts.booking — booking 데이터 (product/tourDate/paxCount/pickupLocation/...)
 * @param {string|number} opts.driverChatId — 기사 chat_id
 * @param {object} [opts.driver] — drivers/{chatId} 도큐먼트 데이터 (name/vehicle). 없으면 fetch.
 * @param {string} [opts.driverBotToken] — 기사봇 토큰 (없으면 env)
 * @returns {Promise<{ ok: boolean, messageId?: number, error?: string }>}
 */
export async function sendDispatchToDriver(opts) {
  // Preview guard: runs before opts access, DB init, formatter or token lookup.
  if (isPreviewSuppressed('telegram')) {
    return operatorSuppressedReceipt('telegram', 'driverDispatch');
  }
  const {
    orderID,
    booking,
    driverChatId,
    driver: driverHint,
    driverBotToken: tokenOverride,
  } = opts;

  if (!orderID || !booking || !driverChatId) {
    return { ok: false, error: 'orderID/booking/driverChatId required' };
  }

  const driverBotToken = tokenOverride || process.env.TELEGRAM_DRIVER_BOT_TOKEN;
  if (!driverBotToken) {
    return { ok: false, error: 'TELEGRAM_DRIVER_BOT_TOKEN missing' };
  }

  const db = initAdminDb('dispatch-helpers');
  if (!db) return { ok: false, error: 'firestore unavailable' };

  // driver 정보 — hint 없으면 fetch (active=false 기사는 발송 스킵)
  let driver = driverHint;
  if (!driver) {
    const snap = await db.collection('drivers').doc(String(driverChatId)).get();
    if (!snap.exists) return { ok: false, error: `driver not registered: ${driverChatId}` };
    driver = snap.data();
  }
  if (driver.active === false) {
    return { ok: false, error: `driver inactive: ${driverChatId}` };
  }

  // 1. 인라인 키보드 메시지 발송
  const text = buildDispatchText(orderID, booking);
  let sent;
  try {
    sent = await callBot(driverBotToken, 'sendMessage', {
      chat_id: Number(driverChatId),
      text,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[
          { text: '✓ 수락', callback_data: `accept:${orderID}` },
          { text: '✗ 거절', callback_data: `reject:${orderID}` },
        ]],
      },
    });
  } catch (err) {
    return { ok: false, error: `sendMessage failed: ${err.message}` };
  }

  // 2. dispatch_messages 로그
  const msgKey = `${orderID}_${driverChatId}`;
  const sentAt = new Date();
  await db.collection('dispatch_messages').doc(msgKey).set({
    orderID,
    driverChatId: Number(driverChatId),
    driverName: driver.name || '',
    driverVehicle: driver.vehicle || '',
    status: 'sent',
    telegramMessageId: sent.result?.message_id || null,
    sentAt: FieldValue.serverTimestamp(),
    expiresAt: computeExpiryDate(sentAt),
  });

  return { ok: true, messageId: sent.result?.message_id || null };
}

/**
 * 활성 기사 전원에게 배차 broadcast — first-to-accept wins.
 *
 * 두 번째 이후로 응답하는 기사는 driver-webhook의 status guard 에 의해
 * "이미 수락/거절됨" 토스트만 받음 (status !== 'sent' 체크).
 *
 * 부분 실패 허용 — 일부 기사 발송 실패해도 나머지는 계속 발송.
 *
 * @param {object} opts
 * @param {string} opts.orderID
 * @param {object} opts.booking
 * @param {string} [opts.driverBotToken]
 * @returns {Promise<{ ok: boolean, sent: number, failed: number, errors: string[] }>}
 */
export async function broadcastDispatchToDrivers(opts) {
  // Preview guard: runs before opts access and recipient (DB) lookup. No total is reported because recipients were never looked up.
  if (isPreviewSuppressed('telegram')) {
    return {
      ...operatorSuppressedReceipt('telegram', 'driverBroadcast'),
      sent: 0,
      failed: 0,
      errors: [],
      recipientLookup: 'skipped',
    };
  }
  const { orderID, booking, driverBotToken } = opts;
  const db = initAdminDb('dispatch-helpers');
  if (!db) return { ok: false, sent: 0, failed: 0, errors: ['firestore unavailable'] };

  const driversSnap = await db.collection('drivers').where('active', '==', true).get();
  if (driversSnap.empty) {
    // active 필드가 없는 기존 도큐먼트 호환 — 전체 fetch 후 active!==false 만 사용
    const allSnap = await db.collection('drivers').get();
    if (allSnap.empty) return { ok: true, sent: 0, failed: 0, errors: ['no drivers registered'] };
    const docs = allSnap.docs.filter((d) => d.data().active !== false);
    if (!docs.length) return { ok: true, sent: 0, failed: 0, errors: ['no active drivers'] };
    return await broadcastToDocs(orderID, booking, docs, driverBotToken, db);
  }

  return await broadcastToDocs(orderID, booking, driversSnap.docs, driverBotToken, db);
}

async function broadcastToDocs(orderID, booking, docs, driverBotToken, db) {
  let sent = 0;
  let failed = 0;
  const errors = [];

  for (const doc of docs) {
    const driver = doc.data();
    const result = await sendDispatchToDriver({
      orderID,
      booking,
      driverChatId: doc.id,
      driver,
      driverBotToken,
    });
    if (result.ok) sent++;
    else {
      failed++;
      errors.push(`${doc.id}: ${result.error}`);
    }
  }

  // bookings 도큐먼트에 broadcast 시각 기록
  if (sent > 0) {
    try {
      await db.collection('bookings').doc(orderID).update({
        dispatchedAt: FieldValue.serverTimestamp(),
        dispatchBroadcast: { driversNotified: sent, attemptedAt: FieldValue.serverTimestamp() },
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      errors.push(`bookings update: ${err.message}`);
    }
  }

  return { ok: sent > 0, sent, failed, errors };
}
