// Booking facts read from closed-format fields only (2026-12-13).
// Moved verbatim from api/_ai-employees.js (airportForAi, TOUR_NAMES, memoDetailsForAi) so the
// confirmation mail template and the AI allow-list read the same parser.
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
]);

// memo 에서 정해진 꼴 조각만 고른다(2026-12-10 총괄 검토: 투어 이름·추가 선택·한복·기사 언어가 memo 에만 있다. 시각은 pickupTime 칸).
// 손님이 쓴 조각(전화·픽업·메신저·메모·동의·보호자 줄)은 꼴이 달라 지나가지 못하고, 값은 언어 코드·숫자와
// 닫힌 목록(투어 이름, 가격표 추가 선택 id)만 통과한다 → 손님 글 칸에 ' | Add-ons: …' 를 꾸며 넣어도 목록 밖 값은 못 나간다.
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
      const known = new Set(((loadPricingSpec() || {}).addons?.items || []).map((a) => a.id));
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

// 메일 쪽만(2026-12-13 Fable r2 꼭): 진짜 투어 memo(TourBookingDialog fullMemo)에는 'Add-ons: ' 조각이 정확히 1개,
// 'Hanbok: ' 조각이 많아야 1개이고, 손님이 적는 픽업·메신저 칸 뒤에 온다. 둘 중 하나라도 2개 이상 = 손님 글 칸에 꾸민 줄
// → 추가 선택·한복·기사 언어를 하나도 안 낸다(공항 안내 줄은 memoWithoutAirportNote 로 먼저 뗀 memo 를 받는다).
// AI 알림 쪽 memoDetails 는 그대로(그쪽 시험이 Notes 뒤 꾸민 줄을 첫 줄 규칙으로 견딘다).
export function memoDetailsForMail(memo) {
  const out = memoDetails(memo);
  if (!out) return null;
  // '|' 하나로 자르고 다듬어 센다 — ' | | ' 처럼 구분자를 겹쳐 쓴 꾸민 줄도 한 조각으로 잡힌다(Astra r3).
  const parts = memo.split('|').map((p) => p.trim());
  const many = (head) => parts.filter((p) => p.startsWith(head)).length > 1;
  return many('Add-ons: ') || many('Hanbok: ') ? null : out;
}

// 상품 코드(처리기 booking.product, 예약 문서는 productType). 메일·PDF 바우처가 같이 읽는다.
export function productCode(booking) {
  const s = (v) => (typeof v === 'string' ? v : '');
  return (s(booking && booking.product) || s(booking && booking.productType)).trim().replace(/-/g, '_');
}

// 차·기사가 없는 상품(AI 플래너) — 처리기 ensurePaidAiBenefits 와 같은 판정. 메일·PDF 바우처가 같이 쓴다.
export const isNoRideBooking = (booking) => /^ai_planner/.test(productCode(booking));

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

// Add-on name in the customer's language, from the price list (no new translations). Unknown id = null.
export function addOnLabel(id, language) {
  const item = ((loadPricingSpec() || {}).addons?.items || []).find((a) => a.id === id);
  if (!item || !item.labels) return null;
  return item.labels[language] || item.labels.en || null;
}
