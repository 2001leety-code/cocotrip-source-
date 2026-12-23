/**
 * 배차 글에 붙는 "가는 곳마다 알아 둘 것" (2026-12-23).
 *
 * 한 예약이 들르는 곳을 찾아(투어 이름, 손님이 고르거나 적은 곳) 공용 표(stop-notes-data.js)와 운영자가 고친 말(Firestore stop_notes)을 붙인다.
 * 표에 없는 곳은 줄을 만들지 않는다. 짐작하지 않는다.
 * 이 안내는 덤이다. 못 읽거나 늦어도, 가는 날 쉬는 곳이 있어도 배차와 알림은 그대로 나간다. 운영자에게 알리기만 한다(stopNotice).
 * 읽는 곳: dispatch-helpers.js(배차 글), telegram-webhook-driver.js(수락 뒤), admin-stop-notes.js(관리자 화면).
 */
import { STOP_NOTES, CHECKED_ON } from './stop-notes-data.js';
import { hasClosedRule, isStopClosed, stopClosedText } from './closed-days.js';
import { productCode } from './booking-details.js';
import { dispatchArea, LODGING } from './dispatch-area.js';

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
  for (const [id, note] of Object.entries(STOP_NOTES)) merged[id] = { ...note, id, closed: stopClosedText(id) || note.closed, tell: '', checkedOn: CHECKED_ON, dated: hasClosedRule(id) };
  for (const [id, saved] of Object.entries(overrides || {})) {
    if (!saved || typeof saved !== 'object') continue;
    const base = own(merged, id) || { id, name: '', aliases: [], van: 'unknown', ask: [], src: [], tell: '', added: true };
    const next = { ...base, edited: [] };
    for (const [key] of NOTE_FIELDS) {
      if (typeof saved[key] === 'string') { next[key] = clean(saved[key]); next.edited.push(key); }
    }
    // 쉬는 날을 직접 고쳤으면 우리 요일 규칙은 더 맞지 않는다. 틀린 "쉬는 날"이 나가지 않게 적은 말만 쓴다.
    if (next.closed !== base.closed) next.dated = false;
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

/** 저장된 고친 말을 읽는다. 못 읽으면 던진다: 고치기 전 말이 기사님께 나가느니 안내 없이 보내고 운영자에게 알린다. */
export async function loadStopNotes(db) {
  const snap = await db.collection(STOP_NOTES_COLLECTION).get();
  const overrides = {};
  for (const doc of snap.docs || []) overrides[doc.id] = doc.data();
  return mergeStopNotes(overrides);
}

/** ms 안에 안 끝나면 late. 안내를 기다리느라 배차나 알림이 늦지 않게. */
export function withTimeout(ms, promise, late) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(late), ms); })]).finally(() => clearTimeout(timer));
}

const HAS_CJK = /[^\u0000-\u024f]/;
const plain = (text) => String(text || '').toLowerCase().replace(/[-'’.·_]/g, ' ').replace(/\s+/g, ' ').trim();
const joined = (text) => plain(text).replace(/ /g, '');
const escRe = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
/** 영어는 낱말 단위로, 한글·한자는 띄어쓰기를 무시하고 찾는다. 찾은 자리마다 [앞 글, 뒤 글]. */
function mentions(text, alias) {
  const where = plain(text);
  const word = HAS_CJK.test(alias) ? [...joined(alias)].map(escRe).join('\\s*') : `(?<![a-z0-9])${escRe(plain(alias))}(?![a-z0-9])`;
  return joined(alias) ? [...where.matchAll(new RegExp(word, 'g'))].map((m) => [where.slice(0, m.index), where.slice(m.index + m[0].length)]) : [];
}

// 이름만 빌린 다른 곳: "경복궁역", "광장시장 부산점", "Gyeongbokgung Restaurant"
const NAMESAKE = /^\s*(?:역(?![가-힣])|\S{0,8}점(?![가-힣])|\S{0,6}(?:식당|카페|커피)|(?:[a-z]+ )?(?:station|restaurant|cafe|coffee|branch)\b)/;
const JOINER = /^(?:and|or|then|to|after|before|from|go|back|for|with)$/;
/** 적은 글에서 "경복궁 게스트하우스", "경복궁 근처 호텔", "hotel near Gyeongbokgung" 은 숙소 이야기다. */
function isLodgingTalk(before, after) {
  const [first = '', second = ''] = after.trim().split(' ');
  return LODGING.test(first)
    || (/^(?:근처|부근|앞|옆)/.test(first) && LODGING.test(second))
    || (/^[a-z]/.test(first) && !JOINER.test(first) && LODGING.test(`${first} ${second}`))
    || /\b(?:hotel|hostel|motel|guest ?house|airbnb|staying)\b[^.,;]{0,12}\b(?:near|in|at|by|is)(?: the)? $/.test(before);
}

/** 들르는 곳이 있는 도시(dispatchArea 가 돌려주는 말의 앞부분). 같은 이름의 다른 도시 가게를 거른다. */
const CITY_STOPS = Object.freeze({
  서울: ['gyeongbokgung', 'bukchon', 'insadong', 'myeongdong', 'n-seoul-tower', 'gwangjang-market', 'banpo-hangang', 'palgakjeong', 'haebangchon'],
  인천: ['jeondeungsa', 'gwangseongbo', 'dongmak-beach'],
  파주: ['imjingak', 'third-tunnel', 'dora-observatory', 'dorasan-station', 'tongilchon'],
  경주: ['bulguksa', 'seokguram', 'daereungwon', 'cheomseongdae', 'wolji', 'hwangridan', 'woljeonggyo'],
  부산: ['gamcheon', 'jagalchi', 'yongdusan', 'gwangalli', 'haeundae', 'yonggungsa', 'gukje-market'],
});
const cityOf = (id) => Object.keys(CITY_STOPS).find((city) => CITY_STOPS[city].includes(id)) || '';

/** 손님이 고른 장소 이름이나 주소 한 조각에서 아는 곳을 찾는다. 동네 이름(area)은 그 말만 적혔을 때만. */
function stopsInPlace(text, notes) {
  return Object.values(notes).filter((note) => (note.area || []).some((a) => joined(a) === joined(text))
    || (note.aliases || []).some((a) => mentions(text, a).some(([before, after]) => {
      if (NAMESAKE.test(after) || /^\s*(?:근처|부근)/.test(after) || /\bnear\b/.test(before) || LODGING.test(`${before} ${after}`)) return false;
      const city = cityOf(note.id);
      const area = city ? dispatchArea(`${before} ${after}`) : '';
      return !area || area.includes(city) || (city === '파주' && /DMZ/i.test(area));
    }))).map((note) => note.id);
}

/** 자유롭게 적은 글에 나온 아는 곳. */
function stopsInText(text, notes) {
  return Object.values(notes).filter((note) => (note.area || []).some((a) => joined(a) === joined(text))
    || (note.aliases || []).some((a) => mentions(text, a).some(([before, after]) => !NAMESAKE.test(after) && !isLodgingTalk(before, after)))).map((note) => note.id);
}

/** 예약 처리기가 앞에 붙이는 공항 줄(✈ …)은 뺀다. 자동 배차와 수동 배차가 같은 글을 보게. */
const memoParts = (memo) => String(memo || '').split(' | ').map((part) => part.trim()).filter((part, i) => !(i === 0 && part.startsWith('✈ ')));
/** 손님이나 운영자가 자유롭게 적은 글: 'Notes: …' 조각. 정해진 조각이 하나도 없는 메모(봇 빠른 등록, 손님이 고친 메모)는 전부. */
function freeText(parts) {
  const note = parts.find((part) => part.startsWith('Notes: '));
  if (note) return note.slice(7);
  return parts.some((part) => /^[A-Z][A-Za-z -]*:( |$)/.test(part)) ? '' : parts.join(' ');
}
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
  const days = start ? Array.from({ length: Math.max(byDay ? byDay.length - 1 : 0, span) + 1 }, (_, i) => addDays(start, i)) : [];
  // 타는 곳(호텔)은 보지 않는다. 내리는 곳과 'Charter: 출발 → 도착' 의 도착, 경유지, 적은 글만 본다.
  const picked = [...memos.flatMap((parts) => [...partValue(parts, 'Stops').split(', '), partValue(parts, 'Charter').split(' → ')[1]]), booking.dropoffLocation];
  for (const text of picked) for (const id of stopsInPlace(text, notes)) add(id, 'picked', days);
  for (const text of [...memos.map(freeText), booking.dispatchMemo]) for (const id of stopsInText(text, notes)) add(id, 'typed', days);
  return [...found.values()];
}

// 닫는 기간도 endDate inclusive: 적은 끝 날까지 닫혀 있다.
const isShut = (note, day) => !!note.shut && (!note.shut.from || day >= note.shut.from) && (!note.shut.to || day <= note.shut.to);

/** 배차 글과 관리자 화면이 같이 쓰는 한 벌. offDays = 가는 날(어느 날인지 모르면 여행 날짜) 가운데 쉬는 날. */
export function stopReport(booking, notes) {
  return bookingStops(booking, notes).map(({ id, from, days }) => {
    const note = notes[id];
    const offDays = days.filter((day) => (note.dated && isStopClosed(id, day)) || isShut(note, day));
    const more = offDays.length > 4 ? ` 외 ${offDays.length - 4}일` : '';
    // 적은 글에 나온 곳은 정말 들르는지 모른다. 그렇다고 이름에 밝힌다.
    return { id, from, name: from === 'typed' ? `${note.name} (메모에 나온 곳)` : note.name, note, offDays, why: offDays.length ? `${offDays.slice(0, 4).map(dayLabel).join(', ')}${more} 쉬는 날` : '' };
  });
}

/** 배차를 보낸 운영자에게 덧붙일 말. report 가 null 이면 안내를 못 붙인 것. 알릴 것이 없으면 ''. */
export function stopNotice(report) {
  if (!report) return '⚠️ 가는 곳 안내를 못 붙이고 보냈어요. 주차나 쉬는 곳은 기사님께 직접 알려 주세요.';
  const off = report.filter((stop) => stop.why);
  return off.length ? `⚠️ 여행 날짜에 쉬는 곳이 있어요. 일정을 확인해 주세요.\n${off.map((stop) => `• ${stop.name}: ${stop.why}`).join('\n')}` : '';
}

/** 큰 차 한 줄. 운영자가 "못 댐"이나 "됨"만 고르고 글은 안 적어도 그 뜻이 기사님께 간다. */
function vanText({ van, vanWhy, edited = [] }) {
  const chosen = edited.includes('van');
  if (van === 'ok') return chosen && !edited.includes('vanWhy') ? '댈 수 있음' : vanWhy;
  if (van !== 'no' && van !== 'tight') return vanWhy || '댈 수 있는지 확인 못 했어요. 스프린터는 먼저 알아봐 주세요';
  return [chosen || !vanWhy ? (van === 'no' ? '큰 차 못 댐' : '큰 차 자리가 빠듯함') : '', vanWhy].filter(Boolean).join('. ');
}

/**
 * 수락 전: 곳마다 많아야 한 줄. 별일 없는 곳은 적지 않는다. @returns {string[]}
 * 이 글은 활성 기사 모두가 본다. 운영자가 새로 넣은 장소는 손님 호텔일 수 있어 뺀다(수락한 기사에게만 간다).
 */
export function stopBriefLines(report) {
  return report.filter(({ note }) => !note.added).map(({ name, note, why }) => {
    const says = [
      why ? `⚠️ ${why}` : '',
      note.tell,
      (!note.tell || (note.edited || []).includes('van')) && (note.van === 'no' || note.van === 'tight') ? vanText(note) : '',
      note.tell ? '' : note.works,
    ].filter(Boolean);
    return says.length ? `• ${name}: ${says.join(' / ')}` : '';
  }).filter(Boolean);
}

/** 수락 뒤: 곳마다 아는 것을 모두. @returns {string[]} 곳마다 한 덩어리 */
export function stopFullBlocks(report) {
  return report.map(({ name, note, why }, i) => {
    const lines = [`${i + 1}. ${name}`, why ? `⚠️ ${why}` : ''];
    for (const [key, , head] of NOTE_FIELDS) {
      const says = key === 'vanWhy' ? vanText(note) : note[key];
      if (says) lines.push(head ? `${head}: ${says}` : says);
    }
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
    out.shut = from || to ? { from, to } : null; // 저장이 칸을 합치므로(merge) 비운 쪽도 빈 글자로 적어야 옛 날짜가 지워진다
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
