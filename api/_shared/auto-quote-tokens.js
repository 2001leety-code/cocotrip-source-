/**
 * AI 에 글을 보내는 마지막 문 (운영자 2026-12-31 "개인정보 원문 외부전송 금지", 네 번째 검수 전).
 *
 * auto-quote-hide.js 는 연락처로 보이는 것을 찾아 가린다. 찾는 일은 새 꼴을 놓칠 수 있다. 그래서 여기서는 찾지 않고, 정해 둔 것만 내보낸다:
 *   - 낱말은 auto-quote-known-words.js 와 가격표의 곳 이름에 있는 것만
 *   - 숫자는 날짜, 시각, 사람, 짐, 나이, 금액으로 알아본 것과 두 자리까지만. 편명도 번호표로 바꾼다
 * 나머지는 [w1], [n1], [f1] 같은 번호표가 된다. AI 는 번호표째 옮겨 적고, 여기서 제 글자로 되돌린다. 짝을 적은 표는 우리 서버를 떠나지 않는다.
 */
import { KNOWN_PLACES } from './auto-quote.js';
import { knownNumbers, plain } from './auto-quote-read.js';
import { CJK_WORDS, EN_WORDS, KO_WORDS, PLACE_WORDS } from './auto-quote-known-words.js';

/** 가린 표시([phone] …)와 글 밖의 부호는 그대로 둔다. */
const TAG = /\[(?:email|phone|contact|name|link|more)\]/g;
const LATIN = /[\p{Script=Latin}\p{M}]+(?:'[\p{Script=Latin}]+)*/gu;
const OTHER_LETTERS = /(?:(?!\p{Script=Latin})[\p{L}\p{M}\u30fc])+/gu;
const DIGITS = /\p{N}+/gu;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CJK_KNOWN = new RegExp([...CJK_WORDS, ...KO_WORDS].map(escape).join('|'), 'gu');
const ENDINGS = ["'s", "'", 's', 'es', 'ed', 'd', 'ing', 'ly', 'er', 'ers'];

function isKnownLatin(word) {
  const low = word.toLowerCase();
  const has = (one) => EN_WORDS.has(one) || PLACE_WORDS.has(one);
  if (has(low) || has(low.replace(/'/g, ''))) return true;
  return ENDINGS.some((end) => low.length > end.length + 2 && low.endsWith(end) && (has(low.slice(0, -end.length)) || has(`${low.slice(0, -end.length)}e`) || (/(.)\1$/.test(low.slice(0, -end.length)) && has(low.slice(0, -end.length - 1)))));
}

/**
 * @param {string} shown 연락처를 가린 글(hideContacts)
 * @param {string} today
 * @returns {{ text: string, back: (words: string) => string, hides: (words: string) => boolean, share: number }}
 *   text = 내보낼 글, back = 번호표를 제 글자로, hides = 번호표가 들었는가, share = 모르는 라틴 낱말의 몫(0~1, 영어가 아닌 글을 알아보는 데 쓴다)
 */
export function onlyKnown(shown, today) {
  const text = plain(shown);
  const open = new Uint8Array(text.length); // 그대로 나가도 되는 글자
  const kind = new Array(text.length).fill('w');
  const mark = (at, end) => open.fill(1, at, end);
  const each = (form, run) => { for (const found of text.matchAll(form)) run(found[0], found.index, found.index + found[0].length); };

  const numbers = knownNumbers(text, today);
  const sure = new Uint8Array(text.length);
  for (const { at, end, firm } of numbers) if (firm) sure.fill(1, at, end);
  each(DIGITS, (run, at, end) => {
    kind.fill('n', at, end);
    if (/^\d{1,2}$/.test(run) || /^20[2-4]\d$/.test(run) || (/^\d+$/.test(run) && sure.subarray(at, end).every(Boolean))) mark(at, end);
  });
  let latin = 0;
  let strange = 0;
  each(LATIN, (run, at, end) => { latin += 1; if (isKnownLatin(run)) mark(at, end); else if (run === run.toLowerCase()) strange += 1; });
  each(OTHER_LETTERS, (run, at) => { for (const found of run.matchAll(CJK_KNOWN)) mark(at + found.index, at + found.index + found[0].length); });
  for (const places of KNOWN_PLACES) each(new RegExp(places.source, 'giu'), (_run, at, end) => mark(at, end));
  for (const { at, end, firm } of numbers) if (!firm && !sure.subarray(at, end).some(Boolean)) { open.fill(0, at, end); kind.fill('f', at, end); }
  each(TAG, (_run, at, end) => mark(at, end));

  // 글자나 숫자이면서 열리지 않은 것을 이어진 대로 번호표 하나로. "Blue Lantern" 처럼 빈칸 하나로 이어진 모르는 낱말도 하나다.
  const closed = (i) => i < text.length && !open[i] && /[\p{L}\p{M}\p{N}]/u.test(text[i]) || (i < text.length && !open[i] && /[\uD800-\uDFFF]/.test(text[i]));
  const table = new Map();
  const ids = new Map();
  let out = '';
  for (let i = 0; i < text.length;) {
    if (!closed(i)) { out += text[i]; i += 1; continue; }
    let end = i;
    while (closed(end) || (/[ '’&.-]/.test(text[end] || '') && closed(end + 1) && kind[end + 1] === kind[i] && kind[i] === 'w' && !/\n/.test(text[end]))) end += 1;
    const own = text.slice(i, end);
    if (!ids.has(own)) { const id = `[${kind[i]}${ids.size + 1}]`; ids.set(own, id); table.set(id, own); }
    out += ids.get(own);
    i = end;
  }
  return {
    text: out,
    back: (words) => String(words || '').replace(/\[[wnf]\d+\]/g, (id) => table.get(id) ?? id),
    hides: (words) => /\[[wnf]\d+\]/.test(String(words || '')),
    share: latin >= 8 ? strange / latin : 0,
  };
}

/** AI 가 번호표째 옮겨 적은 것(parseReading)을 제 글자로. 번호표가 든 곳은 AI 가 이름을 모르고 지은 한국어를 버린다. */
export function backToWords(reading, { back, hides }) {
  const row = (item) => item && { ...item, words: back(item.words) };
  const place = (item) => ({ ...item, words: back(item.words), korean: hides(item.words) || hides(item.korean) ? '' : item.korean });
  return {
    ...reading, tourWords: back(reading.tourWords),
    trips: reading.trips.map((trip) => ({ ...trip, date: row(trip.date), time: row(trip.time), from: place(trip.from), to: place(trip.to), stops: trip.stops.map(place) })),
    people: { adults: reading.people.adults.map(row), children: reading.people.children.map(row), total: row(reading.people.total) },
    bags: reading.bags.map(row), childSeats: row(reading.childSeats),
  };
}
