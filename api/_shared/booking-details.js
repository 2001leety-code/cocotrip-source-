// Booking facts read from closed-format fields only (2026-12-13).
// Moved verbatim from the former api/_ai-employees.js (removed 2026-12-14, web-10-12) (airportForAi, TOUR_NAMES, memoDetailsForAi) so the
// AI allow-list keeps its parser; the confirmation mail reads only the tour name (closed list) and
// productCode / isNoRideBooking / memoWithoutAirportNote from here.
import { loadPricingSpec } from './pricing.js';
import { planCardHead } from './pickup-time.js';

// 공항 칸: 터미널·편명(글자)과 짐 수(0 이상 숫자)만. 남는 칸이 없으면 airport 열쇠를 아예 넣지 않는다
// (프롬프트가 "airport 칸이 있으면"으로 가르므로 빈 칸을 주면 빈 항공편 안내를 쓸 수 있다).
export function airportDetails(airport) {
  if (!airport || typeof airport !== 'object') return null;
  const out = {};
  if (typeof airport.terminal === 'string' && airport.terminal) out.terminal = airport.terminal;
  if (typeof airport.flightNumber === 'string' && airport.flightNumber) out.flightNumber = airport.flightNumber;
  const lug = airport.luggage && typeof airport.luggage === 'object' ? airport.luggage : {};
  const luggage = {};
  for (const size of ['small', 'medium', 'large']) {
    const n = lug[size];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) luggage[size] = n;
  }
  if (Object.keys(luggage).length) out.luggage = luggage;
  return Object.keys(out).length ? out : null;
}

// 투어 예약창 memo 의 'Tour: <이름>' 은 이 목록에 있을 때만 넘긴다(손님 자유 메모가 투어 이름 꼴로 새지 않게).
// 시험이 src/data/tours.ts 의 title.en 과 같은지 잠근다.
// ponytail: 정적 투어 이름만 — 어드민이 Firestore 에만 올린 투어는 이름이 빠진다(다른 칸은 그대로). 늘면 발행된 투어 이름을 서버에서 읽는다.
export const TOUR_NAMES = new Set([
  'Seoul City Full-Day Tour',
  'Seoul Night Tour',
  'Danyang Nature Day Tour',
  'Incheon & Ganghwa Island Tour',
  'DMZ & Paju Day Tour',
  'Nami Island & Chuncheon Tour',
  'Gyeongju History Day Tour',
  'Busan City Day Tour',
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)',
  'Seoraksan & Sokcho Day Tour',
  'Gyeongju Day Tour from Busan',
  'Suwon Hwaseong & Korean Folk Village Tour',
  'Winter Snow Park & Starlight Garden Tour',
  'Majang Lake Bridge & North Korea View Tour',
]);

// memo 에서 정해진 꼴 조각만 고른다(2026-12-10 총괄 검토: 투어 이름·추가 선택·한복·기사 언어가 memo 에만 있다. 시각은 pickupTime 칸).
// 손님이 쓴 조각(전화·픽업·메신저·메모·동의·보호자 줄)은 꼴이 달라 지나가지 못하고, 값은 언어 코드·숫자와
// 닫힌 목록(투어 이름, 가격표 추가 선택 id)만 통과한다 → 손님 글 칸에 ' | Add-ons: …' 를 꾸며 넣어도 목록 밖 값은 못 나간다.
const tourAddOnIds = () => new Set(((loadPricingSpec() || {}).addons?.items || []).map((a) => a.id));
export function memoDetails(memo) {
  if (typeof memo !== 'string' || !memo) return null;
  const parts = memo.split(' | ');
  const out = {};
  // 투어 예약창(TourBookingDialog): 맨 앞 세 조각 = 'Tour: <이름>' · '<n> pax' · '<XX> driver'
  const tour = /^Tour: (.+)$/.exec(parts[0]);
  const driver = /^(EN|JA|ZH|KO) driver$/.exec(parts[2] || '');
  if (tour && /^\d{1,2} pax$/.test(parts[1] || '') && driver) {
    if (TOUR_NAMES.has(tour[1])) out.tourName = tour[1];
    out.driverLanguage = driver[1];
    const addOnLine = parts.find((p) => p.startsWith('Add-ons: '));
    if (addOnLine) {
      const known = tourAddOnIds();
      const ids = addOnLine.slice('Add-ons: '.length).split(', ').filter((id) => known.has(id));
      if (ids.length) out.addOns = ids;
    }
    const hanbok = parts.map((p) => /^Hanbok: (\d{1,2}) pax$/.exec(p)).find(Boolean);
    if (hanbok && Number(hanbok[1]) > 0) out.hanbokCount = Number(hanbok[1]);
    return out;
  }
  // 플랜 상세 결제 카드(InlineBookingCard): 'Inline booking from plan … | Time: HH:MM | … | Driver lang: XX'
  // (투어 꼴이면 위에서 끝난다 — 손님 Notes 에 꾸민 플랜 카드 줄이 투어 예약 값을 덮지 못하게.
  //  머리는 첫 조각일 때만 — 장바구니 /charter Notes 에 꾸민 머리도 막는다, planCardHead)
  const head = planCardHead(parts);
  if (head >= 0) {
    const lang = parts.slice(head).map((p) => /^Driver lang: (EN|JA|ZH|KO)$/.exec(p)).find(Boolean);
    if (lang) out.driverLanguage = lang[1];
  }
  return Object.keys(out).length ? out : null;
}

// 손님이 요청을 남겼는가(참/거짓만 — 글은 밖으로 안 나간다, 2026-12-14 운영자 결정 B).
// 요청 = 추가 옵션 1개 이상('Add-ons: …', 투어 예약창 — 일·중 기사도 여기 들어옴) · 한복 1명 이상('Hanbok: n pax')
//        · 요청사항 글('Notes: …' — 투어 예약창·/charter 세 곳). 기사 언어 칸은 투어 memo 에 늘 있어 요청으로 안 본다.
// 손님 글 칸에 ' | Notes: x' 를 꾸며 넣어도 나가는 건 글 없는 한 줄뿐이다.
// ponytail: 빈말 목록은 짧은 고정 목록 — "없음"을 다른 말로 쓰면 줄이 나간다(해 없음). 늘면 목록에 더한다.
const NO_REQUEST = new Set(['none', 'no', 'nope', 'n/a', 'na', 'nil', 'nothing', 'no request', 'no requests', 'x', '-', '.',
  'no special request', 'no special requests', 'nothing special', 'none needed', 'not applicable',
  '없음', '없어요', '없습니다', '없다', '무', '해당 없음', '해당없음', '특별히 없음', '요청 없음', '요청없음', '요청사항 없음', '요청사항없음', '요청 사항 없음',
  'なし', '無し', '特になし', '特にありません', 'ありません', 'ない', '无', '没有', '無', '暂无', '没有特别要求', '无特别要求', '没有要求']);
export function memoHasCustomerRequest(memo) {
  if (typeof memo !== 'string' || !memo) return false;
  return memo.split(' | ').some((p) => {
    const addOns = /^Add-ons: (.*)$/.exec(p);
    if (addOns) return addOns[1].split(', ').some((id) => id.trim() && id.trim().toLowerCase() !== 'none');
    const hanbok = /^Hanbok: (\d{1,2}) pax$/.exec(p);
    if (hanbok) return Number(hanbok[1]) > 0;
    const notes = /^Notes:(.*)$/s.exec(p);
    if (!notes) return false;
    const text = notes[1].trim().toLowerCase().replace(/[\s.!?。！？~]+$/u, '').replace(/\s+/gu, ' ');
    return text.length > 0 && !NO_REQUEST.has(text);
  });
}

// 상품 코드(처리기 booking.product, 예약 문서는 productType). 메일·PDF 바우처가 같이 읽는다.
export function productCode(booking) {
  const s = (v) => (typeof v === 'string' ? v : '');
  return (s(booking && booking.product) || s(booking && booking.productType)).trim().replace(/-/g, '_');
}

// 차·기사가 없는 상품(AI 플래너) — 처리기 ensurePaidAiBenefits 와 같은 판정. 메일·PDF 바우처가 같이 쓴다.
export const isNoRideBooking = (booking) => /^ai_planner/.test(productCode(booking));

// 공항 예약 = 상품 코드(airport_·combo_airport_) 또는 공항 칸이 온 예약 또는 픽업이 공항 코드(ICN 같은 대문자 3자 — 인천공항에서 바로 강릉).
// 손님이 적은 편명 등이 없어도 공항이다.
// 메일·PDF 바우처가 같이 쓴다: 빈 픽업을 "호텔 로비"로 안 채우고, 호텔 로비 이름표 안내를 안 낸다(운영자 기본값 2026-12-13).
export const isAirportBooking = (booking) => /^(?:combo_)?airport(?:_|$)/.test(productCode(booking))
  || (!!booking && !!booking.airport && typeof booking.airport === 'object' && !Array.isArray(booking.airport))
  || /^[A-Z]{3}$/.test(String((booking && booking.pickupLocation) || '').trim());

// 정해진 집합 장소에서 만나는 상품(서울 나이트투어 = 명동역 3번 출구 작은 공원, src/data/tours.ts 집합 정류지).
// 메일·PDF 바우처가 손님 호텔 픽업·호텔 로비 이름표 대신 집합 장소를 보여 준다(2026-12-14 운영자 문구 승인).
export const isMeetingPointBooking = (booking) => productCode(booking) === 'tour_seoul_night';

// 집합 장소 상품 손님 글 4개 언어 [이름, 장소, 안내 문장] — 한 곳에만 둔다. 확인 메일·날짜 변경 메일·무료 취소
// 마감 알림 메일·PDF 바우처·기사 배차 글이 같이 쓴다(본문과 첨부 바우처가 서로 다른 곳을 말하지 않게).
// 운영자 승인 문구 2026-12-14("그렇게해 고칠거없어", 시각 = "6시 넣기").
// 시각은 사이트 집합 정류지(src/data/tours.ts 'tour-seoul-night' 첫 정류지 time)와 같아야 한다 — 시험이 잠근다.
export const MEETING_POINT_TIME = '18:00';
export const MEETING_POINT = {
  en: {
    label: 'Meeting point',
    place: 'Myeongdong Station Exit 3 Small Park',
    note: 'We meet at 6 PM at the small park beside Myeongdong Station Exit 3. Exit 3 is on the Namsan side, not the Myeongdong Cathedral side.',
  },
  ko: {
    label: '집합 장소',
    place: '명동역 3번 출구 작은 공원',
    note: '오후 6시, 명동역 3번 출구 옆 작은 공원에서 만나 출발합니다. 3번 출구는 명동성당 쪽이 아니라 남산 쪽입니다.',
  },
  ja: {
    label: '集合場所',
    place: '明洞駅3番出口の小さな公園',
    note: '18時に明洞駅3番出口横の小さな公園で合流して出発します。3番出口は明洞聖堂側ではなく、南山側です。',
  },
  zh: {
    label: '集合地点',
    place: '明洞站3号出口的小公园',
    note: '18:00在明洞站3号出口旁的小公园会合后出发。3号出口在南山一侧，不在明洞圣堂一侧。',
  },
};
// 집합 장소 상품: 기사에게 보여 주는 메모에서 'Pickup: <손님 호텔>' 조각만 뺀다(저장된 메모는 그대로).
// 예약 창(TourBookingDialog fullMemo)이 ' | ' 로 잇는 조각 중 'Pickup: ' 으로 시작하는 것 — 기사가 호텔로 가지 않게.
export const memoWithoutPickup = (memo) => String(memo || '').split(' | ').filter((part) => !/^Pickup: /.test(part)).join(' | ');

// 수락 전 배차 글(활성 기사 전원이 받는다)에 남기는 메모 조각. 손님이 자유롭게 적는 글(이름·연락처·주소·요청 글·변경 사유)은 무엇이 적혔을지
// 알 수 없어 **운행에 필요한 정해진 꼴만** 남긴다 — 새 조각은 여기 넣기 전에는 나가지 않는다. 저장된 메모·운영자 화면·시트는 그대로이고,
// 수락한 기사 한 명은 수락 뒤 글에서 전체 메모를 받는다(dispatch-helpers.js acceptedBookingLines). 2026-12-23
// 조각 꼴은 TourBookingDialog fullMemo · charterGuestMemo · charterCartItem · 예약 처리기의 공항 줄이 쓰는 것과 같아야 한다(시험이 잠금).
// 편명과 비행기 도착 시각은 없다: 손님이 편명 칸에 예약 조회번호나 금액을 적어도 꼴로는 가릴 수 없고, 수락 전 기사가 정하는 데 필요하지 않다(링크 화면도 수락 전에는 안 보인다). 2026-12-26
const OFFER_PARTS = [
  /^\d{1,3} pax$/, /^(EN|KO|JA|ZH)(\/[A-Z]{2})* driver$/, /^Vehicle: (staria|staria_9|sprinter|bus|vip)$/, /^(Date|Last day): \d{4}-\d{2}-\d{2}$/,
  /^Stay: (Seoul|at the destination|back to Seoul every day)$/, /^Terminal: T[12]$/, /^Time: \d{2}:\d{2}$/,
  /^Luggage:( [SML]\d{1,2})+$/,
  /^Hanbok: \d{1,3} pax$/, /^Slot: [\w-]+ @ \d{2}:\d{2}$/,
];
// 요청 글이 아니라 다른 칸을 옮겨 적은 조각 — 말없이 뺀다. 그 밖의 모르는 조각은 손님(또는 운영자)이 적은 글로 본다.
const COPIED_PART = /^(Tour|Charter|Name|Phone|Messenger|Pickup|Pickup address|Drop-off address|Stay|Flight|Slot|Terms agreed|Marketing|Child under 14|Guardian consent|Course on \d{4}-\d{2}-\d{2})\b|^✈|^Notes:$/;
// 추가 선택은 우리가 파는 것만(투어 = 가격표, 차터 = src/lib/charterExtras.ts charterAddOnMemo) — 꼴만 보면 숫자(전화번호)도 지나간다.
const CHARTER_ADDONS = ['licensed_guide', 'airport_picket', 'child_seat', 'none'];
function isSoldAddOns(part) {
  if (!part.startsWith('Add-ons: ')) return false;
  const sold = tourAddOnIds();
  return part.slice('Add-ons: '.length).split(', ').every((id) => CHARTER_ADDONS.includes(id) || sold.has(id));
}
// 여기부터는 손님이 적은 글이다: 예약 창은 모두 요청 글(Notes)을 뒤에 적고, 내 예약의 변경 사유(Change request)도 뒤에 붙는다(booking-memo-append.js)
const guestTextAt = (parts) => { const at = parts.findIndex((part) => /^\s*(Notes|Change request):/.test(part)); return at < 0 ? parts.length : at; };
/** 처음 메모가 비었던 예약의 메모는 모두 손님의 변경 사유다(booking-memo-append.js 는 그때 머리를 안 붙인다) → 읽을 때 머리를 붙여 예약 창이 적은 조각으로 읽지 않는다. */
export function markGuestMemo(booking) {
  const edits = booking && Array.isArray(booking.modifications) ? booking.modifications : [];
  const first = edits.map((m) => m && m.changes && m.changes.memo).find(Boolean);
  const blank = first && !(typeof first.from === 'string' && first.from.trim());
  return blank && booking.memo && guestTextAt(String(booking.memo).split(' | ')) > 0 ? { ...booking, memo: `Change request: ${booking.memo}` } : booking;
}
/** 메모를 [예약 창이 적은 조각, 손님이 적은 글] 로 나눈다. */
export function splitGuestText(memo) {
  const parts = String(memo || '').split(' | ');
  const at = guestTextAt(parts);
  return [parts.slice(0, at).join(' | '), parts.slice(at).join(' | ')];
}
/** 처리기가 맨 앞에 붙이는 공항 줄에서 터미널과 짐만. */
function offerAirportLine(part) {
  const known = part.slice(1).split(' · ').map((v) => v.trim()).filter((v) => /^(터미널 T[12]|수하물 \d{1,2}개\(S\d{1,2}·M\d{1,2}·L\d{1,2}\))$/.test(v));
  return known.length ? [`✈ ${known.join(' · ')}`] : [];
}
/** @returns {string} 정해진 꼴의 조각만. 요청 글이 있으면 있다는 것만 알린다. */
export function memoForDriverOffer(memo) {
  const parts = String(memo || '').split(' | ').map((part) => part.trim()).filter(Boolean);
  const notes = guestTextAt(parts);
  // 투어 이름은 우리 목록에 있는 것만 — 상품 코드가 같은 단양·강화·남이섬을 기사가 구별한다.
  const known = parts.map((part, i) => (OFFER_PARTS.some((re) => re.test(part.normalize('NFKC'))) && !(i > notes && /^(Terminal|Luggage):/.test(part)))
    || isSoldAddOns(part) || (part.startsWith('Tour: ') && TOUR_NAMES.has(part.slice(6))));
  const kept = parts.flatMap((part, i) => (known[i] ? [part] : i === 0 && part.startsWith('✈') ? offerAirportLine(part) : []));
  const note = parts.some((part, i) => !known[i] && !COPIED_PART.test(part));
  return [...kept, ...(note ? ['손님 요청 글 있음 (수락하면 보입니다)'] : [])].join(' | ');
}

// PDF 바우처(영어 한 벌) 안내 줄.
export const MEETING_POINT_VOUCHER_NOTE = 'Meet at 6 PM at the small park beside Myeongdong Station Exit 3 (Exit 3 is on the Namsan side, not the Myeongdong Cathedral side)';

// 집합 장소 상품의 "투어 전에 확인해 주세요" 두 줄 — 픽업이 없으니 "픽업 시간 10분 전 준비"·"픽업 전에 기사 정보" 대신(2026-12-14 총괄).
// 확인 메일(4개 언어)·PDF 바우처(영어)가 읽는다. 다른 상품 글은 각 파일 그대로.
export const MEETING_POINT_NOTES = {
  en: { ready: 'Please arrive at the meeting point 10 minutes early.', driverInfo: "Your assigned driver's details will be sent to you before the tour via WhatsApp/LINE." },
  ko: { ready: '집합 시간 10분 전까지 도착해 주세요.', driverInfo: '배정된 기사 정보는 투어 전에 카카오톡/WhatsApp/LINE으로 보내드립니다.' },
  ja: { ready: '集合時間の10分前までに集合場所へお越しください。', driverInfo: '担当ドライバーの情報は、ツアー前にWhatsApp/LINEでお送りします。' },
  zh: { ready: '请在集合时间前10分钟到达集合地点。', driverInfo: '司机信息将在行程开始前通过WhatsApp/LINE发送给您。' },
};
export const MEETING_POINT_VOUCHER_READY = 'Please arrive at the meeting point 10 minutes early';
export const MEETING_POINT_VOUCHER_DRIVER = "Your assigned driver's details will be sent to you before the tour via KakaoTalk/WhatsApp/LINE.";

// 호텔 픽업 예약의 글 — 확인 메일(4개 언어)과 "내 예약 보기" 화면(api/booking-view.js)이 같이 읽는다(두 곳이 다른 말을 하지 않게).
export const PICKUP_NOTES = {
  en: { hotelLobby: 'Hotel Lobby', ready: 'Please be ready 10 minutes before pickup time.', sign: 'Your driver will hold a name sign at the hotel lobby.' },
  ko: { hotelLobby: '호텔 로비', ready: '픽업 시간 10분 전까지 준비해 주세요.', sign: '기사가 호텔 로비에서 이름 피켓을 들고 대기합니다.' },
  ja: { hotelLobby: 'ホテルロビー', ready: 'ピックアップ時間の10分前までにご準備ください。', sign: 'ドライバーがホテルロビーでネームボードを持ってお待ちします。' },
  zh: { hotelLobby: '酒店大堂', ready: '请在接送时间前10分钟做好准备。', sign: '司机将在酒店大堂举名牌等候。' },
};

// 처리기(booking-processor.js airportMemoLine)가 memo 앞에 붙이는 공항 안내 줄을 같은 식으로 다시 만들어 떼어 낸다
// (메일이 읽는 쪽만, 2026-12-13 Astra 2). 뗀 뒤에는 'Tour:' 가 다시 첫 조각이고, 손님이 공항 칸에 ' | Tour: …' 를
// 적어도 그 글은 떼어 낸 안내 줄 안에 있어 투어 조각으로 읽히지 않는다. 안 맞으면 memo 그대로(투어 이름 등이 빠질 뿐).
// ponytail: 처리기 식의 사본 — 시험이 처리기 글자를 잠근다. 처리기가 원래 memo 를 메일에 따로 넘기면 이 함수를 지운다.
export function memoWithoutAirportNote(memo, airport) {
  if (typeof memo !== 'string' || !airport || typeof airport !== 'object') return memo;
  const { terminal, flightNumber, luggage } = airport;
  const lug = luggage || {};
  const or0 = (v) => (v === undefined || v === null ? 0 : v); // 처리기 식(없음·null 이면 0)과 같은 값
  const [s, m, l] = [or0(lug.small), or0(lug.medium), or0(lug.large)];
  const total = s + m + l;
  const parts = [];
  if (terminal) parts.push(`터미널 ${terminal}`);
  if (flightNumber) parts.push(`편명 ${flightNumber}`);
  if (total > 0) parts.push(`수하물 ${total}개(S${s}·M${m}·L${l})`);
  if (!parts.length) return memo;
  const note = `✈ ${parts.join(' · ')}`;
  if (memo === note) return '';
  return memo.startsWith(`${note} | `) ? memo.slice(note.length + 3) : memo;
}

// ── 손님이 고친 편명·터미널 ──
// 내 예약에서 고친 값은 booking.airport 에만 적히고 메모는 예약할 때 그대로다(modifyBooking). 기사 글은 메모를 읽어 옛 비행기로 마중 나가게 된다(2026-12-26).
const airText = (v) => (typeof v === 'string' ? Array.from(v.replace(/[\s|<>·]+/g, ' ').trim()).slice(0, 200).join('').trim() : ''); // 새 메모 조각을 만들지 못하게
const airBags = (airport) => airportDetails({ luggage: airport && airport.luggage })?.luggage || {};
const airValue = {
  terminal: (airport) => airText(airport && airport.terminal),
  flightNumber: (airport) => airText(airport && airport.flightNumber),
  luggage: (airport) => { const b = airBags(airport); return [['S', b.small], ['M', b.medium], ['L', b.large]].filter(([, n]) => n > 0).map(([size, n]) => `${size}${n}`).join(' '); },
};
const AIR_PIECES = { terminal: 'Terminal: ', flightNumber: 'Flight: ', luggage: 'Luggage: ' };
const sameTyped = (a, b) => a.replace(/[ -]/g, '').toUpperCase() === b.replace(/[ -]/g, '').toUpperCase();

/**
 * 기사 글과 기사 화면이 읽을 예약. 손님이 바꾼 공항 칸만 메모의 옛 조각과 갈아 끼운 사본이고, 바꾼 적이 없으면 받은 예약 그대로다. 저장된 메모는 바꾸지 않는다.
 * flightNow = 바뀐 뒤의 항공편 한 줄. 요청 글에 옛 편명이나 다른 일행의 편명이 있어도 기사가 헷갈리지 않게 따로 보인다. 저장하지 않는다.
 * 손님이 손댄 칸은 수정 기록의 전·후로 안다 — 공항 칸에 못 담아 메모에만 있는 긴 편명(두 편)을 "지웠다"로 읽지 않고, 정말 지웠으면 옛 편명이 되살아나지 않게.
 */
export function withCurrentAirport(stored) {
  const booking = markGuestMemo(stored);
  const edits = (booking && Array.isArray(booking.modifications) ? booking.modifications : [])
    .map((m) => m && m.changes && m.changes.airport).filter((c) => c && c.from !== undefined);
  if (!edits.length) return booking;
  const keys = Object.keys(AIR_PIECES);
  const now = Object.fromEntries(keys.map((key) => [key, airValue[key](booking.airport)]));
  const changed = keys.filter((key) => {
    const read = airValue[key];
    const first = read(edits[0].from);
    if (first && sameTyped(first, now[key])) return false; // 처음 값으로 되돌렸다 → 메모가 맞다
    return edits.some((c) => !sameTyped(read(c.from), read(c.to))) || !sameTyped(first, now[key]);
  });
  if (!changed.length) return booking;

  const parts = memoWithoutAirportNote(typeof booking.memo === 'string' ? booking.memo : '', edits[0].from).split(' | ');
  if (parts[0].startsWith('✈ ')) parts.shift();
  const notes = guestTextAt(parts);
  const kept = parts.flatMap((part, i) => {
    if (i >= notes) return [part]; // 요청 글에는 다른 일행의 편명이 있을 수 있다 — 한 글자도 바꾸지 않는다
    const key = changed.find((k) => part.trim().startsWith(AIR_PIECES[k]));
    if (key) return now[key] ? [`${AIR_PIECES[key]}${now[key]}`] : [];
    // 도착 시각은 옛 비행기의 것이다 — 예약 창(charterGuestMemo)이 쓰는 글과 같게 알린다
    if (changed.includes('flightNumber') && /^Flight arrives: \d{2}:\d{2}$/.test(part.trim())) return [`${part.trim()} (entered before the flight number changed)`];
    return [part];
  });
  const bags = airBags(booking.airport);
  const total = (bags.small || 0) + (bags.medium || 0) + (bags.large || 0);
  const line = [
    now.terminal && `터미널 ${now.terminal}`, now.flightNumber && `편명 ${now.flightNumber}`,
    total > 0 && `수하물 ${total}개(S${bags.small || 0}·M${bags.medium || 0}·L${bags.large || 0})`,
  ].filter(Boolean).join(' · ');
  const say = (key, name) => (now[key] ? `${name} ${now[key]}` : changed.includes(key) ? `${name} 없음(손님이 지움)` : '');
  return {
    ...booking,
    ...(changed.some((key) => key !== 'luggage') ? { flightNow: [say('terminal', '터미널'), say('flightNumber', '편명')].filter(Boolean).join(' · ') } : {}),
    ...(changed.includes('terminal') ? { terminal: now.terminal } : {}),
    ...(changed.includes('flightNumber') ? { flightNumber: now.flightNumber } : {}),
    memo: [line && `✈ ${line}`, ...kept].filter(Boolean).join(' | '),
  };
}
