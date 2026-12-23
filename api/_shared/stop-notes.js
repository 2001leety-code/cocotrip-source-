/**
 * 배차 글에 붙는 "가는 곳마다 알아 둘 것" (2026-12-23).
 *
 * 한 예약이 들르는 곳을 찾아 공용 표(stop-notes-data.js)와 운영자가 고친 말(Firestore stop_notes)을 붙인다.
 * - 찾는 법: 투어 이름, 상품 코드, 그리고 손님이 고른 장소 이름이 표의 이름과 **똑같을 때만**. 적은 글(요청, 메모)에서 짐작하지 않는다.
 * - 수락 전 글은 활성 기사 모두가 본다. 우리 표의 글자만 나가고, 운영자가 적은 말과 새로 넣은 장소는 수락한 기사 한 명에게만 간다.
 * - 고친 곳은 고친 글이 통째로 대신한다. 우리 글과 섞지 않는다.
 * - 덤이다. 못 읽거나 늦으면 안내 없이 배차한다. 배차와 알림을 막지 않는다.
 * - 가는 날에 쉬는 곳이 있으면 배차하는 운영자에게 알린다(closedNotice). 우리 표만 보므로 고친 말을 못 읽어도 알린다. 배차는 막지 않는다.
 * 읽는 곳: dispatch-helpers.js(배차 글), telegram-webhook-driver.js(수락 뒤), admin-stop-notes.js(관리자 화면).
 */
import { STOP_NOTES, CHECKED_ON } from './stop-notes-data.js';
import { productCode } from './booking-details.js';
import { isStopClosed } from './closed-days.js';

export const STOP_NOTES_COLLECTION = 'stop_notes';
/** 운영자가 고칠 수 있는 글 칸 [열쇠, 이름, 기사님 글에 쓰는 머리]. 순서대로 보인다. */
export const NOTE_FIELDS = Object.freeze([
  ['tell', '기사님께 꼭 알릴 말', ''],
  ['parking', '주차', '주차'],
  ['vanWhy', '큰 차', '큰 차'],
  ['dropoff', '내려 줄 곳', '내려 줄 곳'],
  ['closed', '쉬는 날과 시간', '쉬는 날·시간'],
  ['works', '공사', '공사'],
  ['limits', '그 밖에', '그 밖에'],
]);
export const VAN_STATES = Object.freeze(['ok', 'tight', 'no', 'unknown']);
const FIELD_MAX = 300;

/**
 * 투어가 들르는 곳. 이름은 사이트 투어의 영어 제목 = 예약 메모의 'Tour: …'.
 * 사이트 일정(src/data/tours.ts)이 바뀌었는데 여기가 그대로면 시험(stop-notes-20261223)이 막는다.
 */
export const TOUR_STOPS = Object.freeze({
  'Seoul City Full-Day Tour': ['gyeongbokgung', 'bukchon', 'insadong', 'myeongdong', 'n-seoul-tower', 'gwangjang-market', 'banpo-hangang'],
  'Seoul Night Tour': ['palgakjeong', 'banpo-hangang', 'haebangchon'],
  'Danyang Nature Day Tour': ['dodamsambong', 'danyang-jando', 'mancheonha', 'gosu-cave'],
  'Incheon & Ganghwa Island Tour': ['jeondeungsa', 'gwangseongbo', 'dongmak-beach'],
  'DMZ & Paju Day Tour': ['imjingak', 'third-tunnel', 'dora-observatory', 'dorasan-station', 'tongilchon'],
  'Nami Island & Chuncheon Tour': ['nami-island', 'petite-france', 'chuncheon-dakgalbi'],
  'Gyeongju History Day Tour': ['bulguksa', 'seokguram', 'daereungwon', 'wolji'],
  'Busan City Day Tour': ['gamcheon', 'jagalchi', 'yongdusan', 'gwangalli', 'haeundae'],
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)': ['gyeongbokgung', 'bukchon', 'insadong', 'hahoe', 'bulguksa', 'seokguram', 'gamcheon', 'jagalchi', 'gwangalli'],
});

/** 상품 코드만으로 가는 곳이 정해지는 것. 나머지 전세는 손님이 정하므로 코드로 짐작하지 않는다. */
const PRODUCT_STOPS = Object.freeze({
  tour_seoul_night: TOUR_STOPS['Seoul Night Tour'],
  charter_dmz: ['imjingak', 'third-tunnel', 'dora-observatory'],
  combo_airport_dmz: ['imjingak', 'third-tunnel', 'dora-observatory'],
});

const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);
const clean = (value, max = FIELD_MAX) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** 우리 표에 운영자가 고친 곳과 새로 넣은 곳을 얹는다. 고친 곳의 글 칸은 모두 고친 글이다(빈 칸은 "적지 않음"). */
export function mergeStopNotes(saved = {}) {
  const merged = {};
  for (const [id, note] of Object.entries(STOP_NOTES)) merged[id] = { ...note, id, tell: '', checkedOn: CHECKED_ON };
  for (const [id, doc] of Object.entries(saved || {})) {
    if (!doc || typeof doc !== 'object') continue;
    const base = own(merged, id) || { id, name: withoutContact(clean(doc.name, 60), ''), aliases: (Array.isArray(doc.aliases) ? doc.aliases : []).map((a) => clean(a, 60)).filter(Boolean), ask: [], src: [], added: true };
    if (!base.name) continue;
    const texts = Object.fromEntries(NOTE_FIELDS.map(([key]) => [key, clean(doc[key])]).map(([key, text]) => [key, withoutContact(text, knownText(id))]));
    merged[id] = { ...base, ...texts, van: VAN_STATES.includes(doc.van) ? doc.van : 'unknown', edited: true, savedOn: clean(doc.savedOn, 10) };
  }
  return merged;
}

/** 저장된 고친 말을 읽는다. 못 읽으면 던진다: 고치기 전 말이 기사님께 나가느니 안내 없이 보내고 운영자에게 알린다. */
export async function loadStopNotes(db) {
  const snap = await db.collection(STOP_NOTES_COLLECTION).get();
  const saved = {};
  for (const doc of snap.docs || []) saved[doc.id] = doc.data();
  return mergeStopNotes(saved);
}

/** ms 안에 안 끝나면 late. 안내를 기다리느라 배차나 알림이 늦지 않게. */
export function withTimeout(ms, promise, late) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(late), ms); })]).finally(() => clearTimeout(timer));
}

const same = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s/g, '');
/** 장소 이름이 표의 이름과 똑같은 곳. 띄어쓰기와 대소문자만 봐준다. "경복궁역"이나 "남산"(N서울타워가 아니다)은 다른 이름이다. */
function stopNamed(place, notes) {
  const wanted = same(place);
  if (!wanted) return '';
  const all = Object.values(notes);
  // 제 이름이 맞는 곳이 먼저, 그다음 다른 이름. 두 곳이 맞으면 짐작하지 않는다(저장할 때도 겹치는 이름은 막는다: takenName).
  const named = all.filter((note) => same(note.name) === wanted);
  const found = named.length ? named : all.filter((note) => [...(note.aliases || []), ...(note.area || [])].some((name) => same(name) === wanted));
  return found.length === 1 ? found[0].id : '';
}

/** 새 장소의 이름이나 다른 이름을 이미 쓰는 곳. 같은 이름이 둘이면 어느 안내가 갈지 알 수 없다. @returns {{word: string, name: string}|null} */
export function takenName(id, value, notes) {
  for (const word of [value.name, ...value.aliases]) {
    const other = Object.values(notes).find((note) => note.id !== id && [note.name, ...(note.aliases || []), ...(note.area || [])].some((name) => same(name) === same(word)));
    if (other) return { word, name: other.name };
  }
  return null;
}

/** 예약 처리기가 앞에 붙이는 공항 줄(✈ …)은 뺀다. 자동 배차와 수동 배차가 같은 글을 보게. */
const memoParts = (memo) => String(memo || '').split(' | ').map((part) => part.trim()).filter((part, i) => !(i === 0 && part.startsWith('✈ ')));
const partValue = (parts, name) => { const p = parts.find((x) => x.startsWith(`${name}: `)); return p ? p.slice(name.length + 2).trim() : ''; };

/** 손님이 내 예약에서 까닭을 적어 고치면 메모가 통째로 바뀐다(modifyBooking). 그때는 수정 이력에 남은 처음 메모도 본다. */
function memosOf(booking) {
  const first = (Array.isArray(booking.modifications) ? booking.modifications : [])
    .map((m) => m && m.changes && m.changes.memo && m.changes.memo.from).find((from) => typeof from === 'string' && from.trim());
  return [booking.memo, first].filter((memo) => typeof memo === 'string' && memo).map(memoParts);
}

/** 이 예약이 들르는 곳. 투어 일정이 먼저, 그다음 손님이 고른 경유지·도착지·내리는 곳. 타는 곳은 보지 않는다. @returns {object[]} notes 의 값 */
export function bookingStops(booking, notes) {
  if (!booking) return [];
  const memos = memosOf(booking);
  const planned = memos.map((parts) => own(TOUR_STOPS, partValue(parts.slice(0, 1), 'Tour'))).find(Boolean) || own(PRODUCT_STOPS, productCode(booking)) || [];
  const picked = [...memos.flatMap((parts) => [...partValue(parts, 'Stops').split(', '), partValue(parts, 'Charter').split(' → ')[1]]), booking.dropoffLocation];
  return [...new Set([...planned, ...picked.map((place) => stopNamed(place, notes))])].map((id) => own(notes, id)).filter(Boolean);
}

/** 여행 날짜 전부. 여러 날이면 메모의 Last day(마지막 날 자체)나 투어 이름의 3D2N 으로 안다. */
function tripDays(booking) {
  const start = Date.parse(`${String(booking.tourDate || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start)) return [];
  const memos = memosOf(booking);
  const last = Date.parse(`${memos.map((parts) => partValue(parts, 'Last day')).find(Boolean) || ''}T00:00:00Z`);
  const named = Number((/(\d)D\d+N/.exec(memos.map((parts) => partValue(parts.slice(0, 1), 'Tour')).join(' ')) || [])[1]) || 1;
  const count = last > start ? Math.min(31, Math.round((last - start) / 86400000) + 1) : named;
  return Array.from({ length: count }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}
const dayLabel = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8))}일 ${'일월화수목금토'[new Date(`${iso}T00:00:00Z`).getUTCDay()]}요일`;

/** 가는 날에 쉬는 곳이 있으면 운영자에게 보여 줄 말, 없으면 ''. 여러 날 여행은 어느 날 가는지 몰라 여행 날짜 가운데 쉬는 날을 다 적는다. */
export function closedNotice(booking) {
  if (!booking) return '';
  const days = tripDays(booking);
  const closed = bookingStops(booking, mergeStopNotes())
    .map((note) => ({ name: note.name, off: days.filter((day) => isStopClosed(note.id, day)) })).filter(({ off }) => off.length)
    .map(({ name, off }) => `${name}(${off.slice(0, 4).map(dayLabel).join(', ')}${off.length > 4 ? ` 외 ${off.length - 4}일` : ''})`);
  return closed.length ? `⚠️ ${days.length > 1 ? '여행 날짜 가운데' : '가는 날에'} 쉬는 곳이 있어요: ${closed.join(', ')}. 손님과 일정을 확인해 주세요.` : '';
}

/** 배차를 보낸 운영자에게 덧붙일 말. stops 가 null 이면 안내를 못 붙인 것. */
export const stopNotice = (stops, booking) => [
  closedNotice(booking), stops ? '' : '⚠️ 가는 곳 안내를 못 붙이고 보냈어요. 주차 같은 주의할 점은 기사님께 직접 알려 주세요.',
].filter(Boolean).join('\n');

const VAN_SAYS = { ok: '댈 수 있음', tight: '자리가 빠듯함', no: '못 댐', unknown: '댈 수 있는지 확인 못 했어요. 스프린터는 먼저 알아봐 주세요' };

/** 수락 전: 우리 표에서 큰 차를 대기 어렵거나 공사 중인 곳만 한 줄씩. 고친 곳은 말이 있다는 것만, 새로 넣은 곳(호텔일 수 있음)은 아예 안 나간다. @returns {string[]} */
export function stopBriefLines(stops) {
  return stops.filter((note) => !note.added).map((note) => {
    const says = note.edited ? ['운영자 안내 있음 (수락하면 보입니다)'] : [note.van === 'no' || note.van === 'tight' ? note.vanWhy : '', note.works].filter(Boolean);
    return says.length ? `• ${note.name}: ${says.join(' / ')}` : '';
  }).filter(Boolean);
}

/** 수락 뒤: 곳마다 아는 것을 모두. @returns {string[]} 곳마다 한 덩어리 */
export function stopFullBlocks(stops) {
  return stops.map((note, i) => {
    const lines = [`${i + 1}. ${note.name}`];
    for (const [key, , head] of NOTE_FIELDS) {
      // 운영자가 고른 "못 댐"·"됨"은 까닭을 안 적어도 나간다. 우리 표는 까닭이 있으면 까닭만 적는다.
      const says = key !== 'vanWhy' ? note[key] : note.edited ? [VAN_SAYS[note.van], note.vanWhy].filter(Boolean).join('. ') : note.vanWhy || (note.van === 'unknown' ? VAN_SAYS.unknown : '');
      if (says) lines.push(head ? `${head}: ${says}` : says);
    }
    return lines.join('\n');
  });
}

/**
 * 안내는 여러 예약이 함께 쓴다. 한 손님의 연락처를 적으면 다른 손님의 기사에게도 간다. 그래서 메일 주소와 전화번호를 받지 않는다.
 * 긴 숫자는 모두 막고, 우리 표의 그 곳에 이미 있는 것만 된다. 이름과 주소는 화면의 안내문이 맡는다.
 */
const LONG_NUMBER = /\+?\d(?:[^\p{L}\d]{0,4}\d){6,}/gu; // 글자 없이 이어진 숫자 일곱 개부터. 사이 기호는 무엇이든
const MAIL = /[^\s@]+\s?@\s?[^\s@]+\.[^\s@]+/g;
const CLOCK = /(?<![\d:])(?:[01]?\d|2[0-4]):[0-5]\d(?![\d:])/g;
const DATE = /(?<!\d)20[2-4]\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!-?\d)/g;
/** 연락처를 뺀 글. 우리 표의 번호와 9:00 같은 시각, 2026-12-01 꼴 날짜는 둔다. 저장할 때는 달라지면 받지 않고, 읽을 때는 그 숫자만 뺀 글을 쓴다. */
function withoutContact(text, known) {
  const kept = [];
  const keep = (found) => `\u{E000}${'가'.repeat(kept.push(found))}\u{E001}`; // 글자로 바꿔 두었다가 되돌린다
  let rest = text.normalize('NFKC');
  for (const number of new Set((known.match(LONG_NUMBER) || []))) rest = rest.replaceAll(number, keep);
  rest = rest.replace(DATE, keep).replace(CLOCK, keep).replace(MAIL, '(메일 뺌)').replace(LONG_NUMBER, '(번호 뺌)');
  return rest.replace(/\u{E000}(가+)\u{E001}/gu, (_, mark) => kept[mark.length - 1]);
}
const personalContact = (text, known) => withoutContact(text, known) !== text.normalize('NFKC');
const knownText = (id) => NOTE_FIELDS.map(([key]) => own(STOP_NOTES, id)?.[key] || '').join('/');

/** 저장할 값 다듬기. 화면에서 본 글을 그대로 저장한다(여기서 몰래 지우지 않는다). 화면에 보이는 글 칸을 모두 받는다(통째로 바꾸므로 빠진 칸이 있으면 받지 않는다). 값이 이상하면 { error }. */
export function stopNoteInput(id, input) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,59}$/.test(id) || !input || typeof input !== 'object') return { error: '어느 곳인지 알 수 없어요.' };
  const out = {};
  for (const [key, label] of NOTE_FIELDS) {
    if (typeof input[key] !== 'string') return { error: `${label} 칸을 읽을 수 없어요. 화면을 새로고침해 주세요.` };
    if (input[key].trim().length > FIELD_MAX) return { error: `${label}: ${FIELD_MAX}자까지 적을 수 있어요.` };
    out[key] = clean(input[key]);
    if (personalContact(out[key], knownText(id))) return { error: `${label}: 전화번호나 메일 주소처럼 긴 숫자는 적을 수 없어요. 다른 손님의 기사님께도 가는 글이에요. 날짜는 12월 1일이나 2026-12-01, 요금은 5천원처럼 적어 주세요.` };
  }
  if (!VAN_STATES.includes(input.van)) return { error: '큰 차 자리를 다시 골라 주세요.' };
  out.van = input.van;
  const base = own(STOP_NOTES, id);
  if (!base) {
    out.name = clean(input.name, 60);
    if (out.name.length < 2) return { error: '장소 이름을 두 글자 넘게 적어 주세요.' };
    if (personalContact([out.name, ...(Array.isArray(input.aliases) ? input.aliases : [])].join('/'), '')) return { error: '장소 이름에는 전화번호나 메일 주소를 적을 수 없어요.' };
    out.aliases = [...new Set((Array.isArray(input.aliases) ? input.aliases : []).map((a) => clean(a, 60)))].filter((a) => a.length > 1 && a !== out.name).slice(0, 12);
  }
  return { value: out };
}
