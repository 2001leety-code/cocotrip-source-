/**
 * 배차 글에 붙는 "가는 곳마다 알아 둘 것" (2026-12-23).
 *
 * 한 예약이 들르는 곳을 찾아(투어 이름, 손님이 고르거나 적은 곳) 공용 표(stop-notes-data.js)와 운영자가 고친 말(Firestore stop_notes)을 붙인다.
 * 표에 없는 곳은 줄을 만들지 않는다. 짐작하지 않는다.
 * 읽는 곳: dispatch-helpers.js(배차 글), telegram-webhook-driver.js(수락 뒤), admin-stop-notes.js(관리자 화면).
 */
import { STOP_NOTES, CHECKED_ON } from './stop-notes-data.js';
import { isStopClosed } from './closed-days.js';
import { productCode } from './booking-details.js';
import { LODGING } from './dispatch-area.js';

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
 * 투어가 들르는 곳(하루에 한 줄). 이름은 사이트 투어의 영어 제목 = 예약 메모의 'Tour: …'.
 * 사이트 일정(src/data/tours.ts)이 바뀌었는데 여기가 그대로면 시험(stop-notes-20261223)이 막는다.
 */
export const TOUR_STOPS = Object.freeze({
  'Seoul City Full-Day Tour': [['gyeongbokgung', 'bukchon', 'insadong', 'myeongdong', 'n-seoul-tower', 'gwangjang-market', 'banpo-hangang']],
  'Seoul Night Tour': [['palgakjeong', 'banpo-hangang', 'haebangchon']],
  'Danyang Nature Day Tour': [['dodamsambong', 'danyang-jando', 'mancheonha', 'gosu-cave']],
  'Incheon & Ganghwa Island Tour': [['jeondeungsa', 'gwangseongbo', 'dongmak-beach']],
  'DMZ & Paju Day Tour': [['imjingak', 'third-tunnel', 'dora-observatory', 'dorasan-station', 'tongilchon']],
  'Nami Island & Chuncheon Tour': [['nami-island', 'petite-france', 'chuncheon-dakgalbi']],
  'Gyeongju History Day Tour': [['bulguksa', 'seokguram', 'daereungwon', 'wolji']],
  'Busan City Day Tour': [['gamcheon', 'jagalchi', 'yongdusan', 'gwangalli', 'haeundae']],
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)': [
    ['gyeongbokgung', 'bukchon', 'insadong'], ['hahoe', 'bulguksa', 'seokguram'], ['gamcheon', 'jagalchi', 'gwangalli'],
  ],
});

/** 상품 코드만으로 가는 곳이 정해지는 것. 나머지 전세는 손님이 정하므로 코드로 짐작하지 않는다. */
const PRODUCT_STOPS = Object.freeze({
  tour_seoul_night: TOUR_STOPS['Seoul Night Tour'],
  charter_dmz: [['imjingak', 'third-tunnel', 'dora-observatory']],
  combo_airport_dmz: [['imjingak', 'third-tunnel', 'dora-observatory']],
});

const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);
const clean = (value, max = FIELD_MAX) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayLabel = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}(${'일월화수목금토'[new Date(`${day}T00:00:00Z`).getUTCDay()]})`;

/** 운영자가 고친 것을 표 위에 얹는다. 고친 칸만 바뀌고, 빈 글자는 "일부러 비움"이다. */
export function mergeStopNotes(overrides = {}) {
  const merged = {};
  for (const [id, note] of Object.entries(STOP_NOTES)) merged[id] = { ...note, id, tell: '', checkedOn: CHECKED_ON };
  for (const [id, saved] of Object.entries(overrides || {})) {
    if (!saved || typeof saved !== 'object') continue;
    const base = own(merged, id) || { id, name: '', aliases: [], van: 'unknown', ask: [], src: [], tell: '', added: true };
    const next = { ...base, edited: [] };
    for (const [key] of NOTE_FIELDS) {
      if (typeof saved[key] === 'string') { next[key] = clean(saved[key]); next.edited.push(key); }
    }
    if (VAN_STATES.includes(saved.van)) { next.van = saved.van; next.edited.push('van'); }
    if (saved.shut !== undefined) { next.shut = saved.shut && (isDay(saved.shut.from) || isDay(saved.shut.to)) ? { ...saved.shut } : null; next.edited.push('shut'); }
    if (base.added) {
      next.name = clean(saved.name, 60);
      next.aliases = (Array.isArray(saved.aliases) ? saved.aliases : []).map((a) => clean(a, 60)).filter((a) => a.length > 1);
      if (!next.name) continue;
    }
    if (typeof saved.savedOn === 'string') next.savedOn = saved.savedOn;
    merged[id] = next;
  }
  return merged;
}

/** 저장된 고친 말을 읽는다. 못 읽으면 표만 쓰고 stale=true 로 알린다(배차를 막지는 않는다). */
export async function loadStopNotes(db) {
  try {
    const snap = await db.collection(STOP_NOTES_COLLECTION).get();
    const overrides = {};
    for (const doc of snap.docs || []) overrides[doc.id] = doc.data();
    return { notes: mergeStopNotes(overrides), stale: false };
  } catch (err) {
    console.warn('[stop-notes] 고친 말을 읽지 못함(기본 표로 진행):', err.message);
    return { notes: mergeStopNotes(), stale: true };
  }
}

const HAS_CJK = /[^\u0000-\u024f]/;
const plain = (text) => String(text || '').toLowerCase().replace(/[-'’.·_]/g, ' ').replace(/\s+/g, ' ').trim();
const joined = (text) => plain(text).replace(/ /g, '');
/** 영어는 낱말 단위로, 한글·한자는 띄어쓰기를 무시하고 찾는다. */
function mentions(text, alias) {
  if (HAS_CJK.test(alias)) return joined(text).includes(joined(alias));
  const word = plain(alias).replace(/[^a-z0-9 ]/g, '\\$&');
  return !!word && new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`).test(plain(text));
}

/** 글 한 조각에서 아는 곳을 찾는다. 동네 이름(area)은 그 말만 적혔을 때만. */
function stopsInText(text, notes) {
  return Object.values(notes)
    .filter((note) => (note.aliases || []).some((a) => mentions(text, a)) || (note.area || []).some((a) => joined(a) === joined(text)))
    .map((note) => note.id);
}

const memoParts = (memo) => String(memo || '').split(' | ').map((part) => part.trim());
const partValue = (parts, name) => { const p = parts.find((x) => x.startsWith(`${name}: `)); return p ? p.slice(name.length + 2).trim() : ''; };

/** 손님이 내 예약에서 까닭을 적어 고치면 메모가 통째로 바뀐다(modifyBooking). 그때는 수정 이력에 남은 처음 메모도 본다. */
function memosOf(booking) {
  const first = (Array.isArray(booking.modifications) ? booking.modifications : [])
    .map((m) => m && m.changes && m.changes.memo && m.changes.memo.from).find((from) => typeof from === 'string' && from.trim());
  return [booking.memo, first].filter((memo) => typeof memo === 'string' && memo);
}

/**
 * 이 예약이 들르는 곳. from: tour(투어 일정) · picked(손님이 고른 곳) · typed(손님이나 운영자가 적은 글에 나온 곳)
 * days: 그곳에 가는 날. 여러 날 여행에서 어느 날인지 모르면 여행 날짜 전부.
 * @returns {{id: string, from: string, days: string[]}[]}
 */
export function bookingStops(booking, notes) {
  if (!booking) return [];
  const start = isDay(String(booking.tourDate || '').slice(0, 10)) ? String(booking.tourDate).slice(0, 10) : '';
  const memos = memosOf(booking).map(memoParts);
  const tour = memos.map((parts) => own(TOUR_STOPS, partValue(parts.slice(0, 1), 'Tour'))).find(Boolean);
  const byDay = tour || own(PRODUCT_STOPS, productCode(booking));
  const found = new Map();
  const add = (id, from, days) => { if (own(notes, id) && !found.has(id)) found.set(id, { id, from, days }); };

  (byDay || []).forEach((ids, i) => ids.forEach((id) => add(id, 'tour', start ? [addDays(start, i)] : [])));

  // endDate inclusive: 메모의 Last day 는 마지막 날 자체다. 1박 2일이면 이틀, 2박 3일이면 사흘을 본다.
  const last = memos.map((parts) => partValue(parts, 'Last day')).find(isDay) || '';
  const span = start && last > start ? Math.min(30, Math.round((Date.parse(last) - Date.parse(start)) / 86400000)) : 0;
  const days = start ? Array.from({ length: (byDay ? byDay.length - 1 : span) + 1 }, (_, i) => addDays(start, i)) : [];
  // 타는 곳(호텔)은 보지 않는다. 내리는 곳과 'Charter: 출발 → 도착' 의 도착, 경유지, 적은 글만 본다.
  const picked = [...memos.flatMap((parts) => [...partValue(parts, 'Stops').split(', '), partValue(parts, 'Charter').split(' → ')[1]]), booking.dropoffLocation];
  // 숙소 이름에 든 관광지("경복궁 게스트하우스")는 들르는 곳이 아니다. 쉬는 날 되묻기도 잘못 걸린다.
  for (const text of picked.filter((name) => !LODGING.test(name || ''))) for (const id of stopsInText(text, notes)) add(id, 'picked', days);
  const typed = [...memos.map((parts) => { const at = parts.findIndex((p) => p.startsWith('Notes: ')); return at < 0 ? '' : parts[at].slice(7); }), booking.dispatchMemo];
  for (const text of typed) for (const id of stopsInText(text, notes)) add(id, 'typed', days);
  return [...found.values()];
}

// 닫는 기간도 endDate inclusive: 적은 끝 날까지 닫혀 있다.
const isShut = (note, day) => !!note.shut && (!note.shut.from || day >= note.shut.from) && (!note.shut.to || day <= note.shut.to);

/** 배차 글과 관리자 화면이 같이 쓰는 한 벌. */
export function stopReport(booking, notes) {
  return bookingStops(booking, notes).map(({ id, from, days }) => {
    const note = notes[id];
    const shutDays = days.filter((day) => isShut(note, day));
    const offDays = days.filter((day) => isStopClosed(id, day) || shutDays.includes(day));
    return {
      id, from, name: note.name, note,
      // 가는 날이 하나로 정해졌고 그 날 쉬면 closed. 여러 날 가운데 며칠만 쉬면 알려만 준다.
      closed: days.length > 0 && offDays.length === days.length,
      offDays,
      why: !offDays.length ? '' : shutDays.length ? '지금 닫혀 있어요' : `${offDays.slice(0, 4).map(dayLabel).join(', ')} 쉬는 날`,
    };
  });
}

/** 수락 전: 곳마다 많아야 한 줄. 별일 없는 곳은 적지 않는다. @returns {string[]} */
export function stopBriefLines(report) {
  return report.map(({ name, note, why, closed }) => {
    const says = [
      why ? `${closed ? '⚠️ ' : ''}${why}` : '',
      note.tell || (note.van === 'no' || note.van === 'tight' ? note.vanWhy : ''),
      note.tell ? '' : note.works,
    ].filter(Boolean);
    return says.length ? `• ${name}: ${says.join(' / ')}` : '';
  }).filter(Boolean);
}

/** 수락 뒤: 곳마다 아는 것을 모두. @returns {string[]} 곳마다 한 덩어리 */
export function stopFullBlocks(report) {
  return report.map(({ name, note, why }, i) => {
    const lines = [`${i + 1}. ${name}`, why ? `⚠️ ${why}` : ''];
    for (const [key, , head] of NOTE_FIELDS) if (note[key]) lines.push(head ? `${head}: ${note[key]}` : note[key]);
    if (note.van === 'unknown' && !note.vanWhy) lines.push('큰 차: 댈 수 있는지 확인 못 했어요. 스프린터는 먼저 알아봐 주세요.');
    return lines.filter(Boolean).join('\n');
  });
}

/** 저장할 값 다듬기. 모르는 칸은 버린다. 값이 이상하면 { error }. */
export function stopNoteInput(id, input) {
  const known = !!own(STOP_NOTES, id);
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,59}$/.test(id) || !input || typeof input !== 'object') return { error: '어느 곳인지 알 수 없어요.' };
  const out = {};
  for (const [key, label] of NOTE_FIELDS) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string') return { error: `${label} 칸을 읽을 수 없어요.` };
    if (input[key].trim().length > FIELD_MAX) return { error: `${label}: ${FIELD_MAX}자까지 적을 수 있어요.` };
    out[key] = clean(input[key]);
  }
  if (input.van !== undefined) {
    if (!VAN_STATES.includes(input.van)) return { error: '큰 차 자리를 다시 골라 주세요.' };
    out.van = input.van;
  }
  if (input.shut !== undefined) {
    const { from = '', to = '' } = input.shut || {};
    if ((from && !isDay(from)) || (to && !isDay(to)) || (from && to && from > to)) return { error: '닫혀 있는 날짜를 다시 봐 주세요.' };
    out.shut = from || to ? { ...(from ? { from } : {}), ...(to ? { to } : {}) } : null;
  }
  if (!known) {
    out.name = clean(input.name, 60);
    if (!out.name) return { error: '장소 이름을 적어 주세요.' };
    const aliases = Array.isArray(input.aliases) ? input.aliases : [];
    out.aliases = [...new Set([out.name, ...aliases.map((a) => clean(a, 60))])].filter((a) => a.length > 1).slice(0, 12);
    if (!out.aliases.length) return { error: '장소 이름은 두 글자부터 적을 수 있어요.' };
  }
  return { value: out };
}
