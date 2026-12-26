/**
 * 바깥 AI 없이 번호 보기 내기 (운영자 2026-12-26 "이런것도 가능하자나"). 연락처 낌새가 있어 AI 에 보내지 않는 글(whatsapp-message-korean.js leavesContact)에는
 * 우리 코드가 낱말로 떠올린 매뉴얼 답의 제목을 번호로 보여 준다. 손님이 번호를 보내면 그 답이 바로 나간다. 글은 서버를 떠나지 않고, 처리방침대로 담당자에게도 그대로 알린다.
 *
 * - 답을 짐작해서 바로 보내지 않는다. 낱말만 보고 고른 답은 여덟 번의 검사에서 매번 다른 문장에 틀렸다(8명에게 7인승 값, 그친 눈). 고르는 일은 손님이 한다.
 * - 보기도 내지 않는다: 돈을 돌려받는 일, 취소, 연락처, 불만, 위험한 말. 지금처럼 사람이 답한다.
 * 모르는 낱말이 하나라도 있으면 보기도 내지 않는다(STOP_EN, FILLER): 병이나 사고를 말하는 모든 말을 적을 수는 없어서, 아는 말로만 된 글에만 낸다.
 * 건강·장애·식사·종교 글은 여기 오지 않는다(whatsapp-auto-reply.js askManual). 낱말표 = whatsapp-local-words.js.
 */
import { composeChatReply, loadChatEntries, personalMatterReply } from './support-chat.js';
import { CONCEPTS, FILLER, INTENTS, KNOWN_PHRASE, MORE, STOP_EN, TITLES } from './whatsapp-local-words.js';

// The longest wording first, so that a short one does not eat the start of a long one.
function longestFirst(source) {
  const parts = []; let depth = 0, cls = false, from = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') { i += 1; continue; }
    if (cls) { if (ch === ']') cls = false; continue; }
    if (ch === '[') cls = true; else if (ch === '(') depth += 1; else if (ch === ')') depth -= 1;
    else if (ch === '|' && depth === 0) { parts.push(source.slice(from, i)); from = i + 1; }
  }
  parts.push(source.slice(from));
  return parts.filter(Boolean).sort((a, b) => b.length - a.length).join('|');
}
// "T1 ... T2" also matches what stands in between. Those free parts are captured, so that they explain nothing: "friend at T1 is on a drip, I am at T2".
const GAP = /\(\?:\(\?![^()]*\)\.\)\{\d+,\d+\}|(?<!\\)\.\{\d+,?\d*\}[?]?|\\S(?:\{\d+,\d+\}|[*+])[?]?|(?:\\w|\[\\w-\])\+/g;
const COMPILED = CONCEPTS.map(c => ({ ...c, re: new RegExp(longestFirst(MORE[c.name] ? `${c.source}|${MORE[c.name]}` : c.source).replace(GAP, '($&)'), 'dgiu') }));
const KIND = new Map(CONCEPTS.map(c => [c.name, c.kind]));
// A long wording hides a shorter one inside it, but never a word that stops the list ("T1改到T2" is a change, not two terminals). The one real exception:
const BLOCK_INSIDE = { CHANGE: 'MONEYCHANGE' };
// These say what kind of day or question it is, so they count also inside a longer wording ("heavy snow", "T1 instead of T2").
const ALWAYS = new Set(['SNOW', 'RAINFALL', 'INSTEAD', 'REPORT', 'ICN', 'AIRPORT2', 'INKOREA', 'FAR', 'PICKUP', 'JEJU', 'DROPW', 'FROM_AIRPORT']);
// A way to reach somebody, by its shape: no list, a person reads it.
const CONTACT_SHAPE = /@|https?:|\bwww\.|[a-z0-9]_[a-z0-9]|\d(?:[\s().-]{0,2}\d){6,}|\b[a-z]{2,}\d{2,}\b|\b\d{3,}[a-z]{2,}\b|\b[a-z]+[.-][a-z]+\b(?<!wi-fi|e-arrival|k-eta|t-money|e-sim|check-in|drop-off|pick-up|full-day|day-trip|one-time|one-off|auto-renew)/iu;
const FILL = Object.fromEntries(Object.entries(FILLER).map(([lang, re]) => [lang, new RegExp(longestFirst(re.source), 'gu')]));
const WORD_END = /^(?:'?s|es|e?d|ing|e?rs?|ly)?$/;
/** Is there a word that neither a concept nor the list of harmless words explains? */
function hasUnknown(t, raw, lang, spans) {
  const covered = new Uint8Array(t.length);
  for (const s of spans) {
    let at = s.from;
    for (const [from, to] of s.gaps) { if (from > at) covered.fill(1, at, from); at = Math.max(at, to); }
    if (s.to > at) covered.fill(1, at, s.to);
  }
  if (raw.length === t.length) for (const m of raw.matchAll(KNOWN_PHRASE)) covered.fill(1, m.index, m.index + m[0].length);
  // A bare number of the size of a body temperature ("it is 39 now") that no wording explains.
  for (const m of t.matchAll(/\d+/g)) if (/^(?:3[6-9]|4[0-3]|9[89]|10[0-6])$/.test(m[0]) && !covered[m.index]) return true;
  for (const m of t.matchAll(/[a-z][a-z']*/g)) {
    const word = m[0].replace(/'s$|'$/g, '').replace(/'/g, '');
    if (!word || m[0] === "i'll" || STOP_EN.has(word)) continue;
    let end = m[0].length - 1;
    while (end >= 0 && !covered[m.index + end]) end -= 1;
    // "refunds" is explained by "refund", "reduced" is not explained by "red".
    if (!covered[m.index] || !WORD_END.test(m[0].slice(end + 1))) return true;
  }
  let rest = '';
  for (let i = 0; i < t.length; i += 1) rest += covered[i] ? ' ' : t[i];
  if (lang !== 'en') rest = rest.replace(FILL[lang], ' ');
  return /(?![a-z])\p{L}/u.test(rest);
}
const languageOf = t => (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t) ? 'ja' : /\p{Script=Hangul}/u.test(t) ? 'ko' : /\p{Script=Han}/u.test(t) ? 'zh' : 'en');

function analyse(text) {
  const raw = String(text || '').normalize('NFKC');
  const t = raw.toLowerCase().replace(/[\u2019\u0060\u2018]/g, "'");
  const spans = [];
  for (const c of COMPILED) for (const m of t.matchAll(c.re)) if (m[0]) spans.push({ name: c.name, from: m.index, to: m.index + m[0].length, gaps: m.indices.slice(1).filter(Boolean).sort((a, b) => a[0] - b[0]) });
  // The longer wording wins: "night tour" is not "night", "transport card" is not a "card". The same words can be two concepts.
  spans.sort((a, b) => (b.to - b.from) - (a.to - a.from));
  const kept = [];
  for (const s of spans) if (!kept.some(k => k.from <= s.from && k.to >= s.to && (k.to - k.from) > (s.to - s.from))) kept.push(s);
  const found = new Set(kept.map(s => s.name));
  for (const s of spans) if (ALWAYS.has(s.name) || (KIND.get(s.name) === 'b' && !kept.some(k => k.name === BLOCK_INSIDE[s.name] && k.from <= s.from && k.to >= s.to))) found.add(s.name);
  // A long number that no wording explains can be a number to reach somebody.
  const number = [...t.matchAll(/\d+/g)].some(m => m[0].length > 2 && !/^20\d\d$/.test(m[0]) && !kept.some(k => k.from <= m.index && k.to > m.index));
  const lang = languageOf(t);
  return { lang, found, contact: CONTACT_SHAPE.test(t) || number, unknown: hasUnknown(t, raw, lang, spans) };
}

/** Also what the guest wrote just before must hold known words only: "we had an accident" and then "how do I call a taxi?". */
export const onlyKnownWords = text => !analyse(text).unknown;

const fires = (intent, found) => intent.all.every(n => found.has(n)) && (!intent.any.length || intent.any.some(n => found.has(n))) && !intent.none.some(n => found.has(n));

// Beside something live, a report ("your WiFi doesn't work") or a comparison a list reads as if nobody had listened. Only the lines made for it stay.
const QUIET = ['LIVE', 'REPORT', 'INSTEAD'];
const MAX_LINES = 3;
/** @returns {{ why: string, lang: string, ids: string[] }} ids = the lines of the list. None: a person reads the message, and nothing is offered */
export function decide(text) {
  const { lang, found, contact, unknown } = analyse(text);
  const none = why => ({ why, lang, ids: [] });
  const blocks = [...found].filter(n => KIND.get(n) === 'b');
  if (blocks.length) return none(`block:${blocks.join(',')}`);
  if (contact) return none('contact');
  if (unknown) return none('unknown-word');
  const quiet = QUIET.filter(n => found.has(n));
  const fired = INTENTS.filter(i => fires(i, found));
  const ids = [...new Set(fired.filter(i => quiet.every(n => i.also.includes(n))).flatMap(i => i.ids))];
  // A price needs the number of people and the vehicle: the line leads to the booking page, never to the price of one tour.
  if (!quiet.length && (found.has('PRICEQ') || found.has('BOOKREQ')) && (!fired.length || found.has('BOOKREQ') || found.has('TOURW'))) ids.splice(MAX_LINES - 1, 0, 'QUOTE-1');
  return ids.length ? { why: 'list', lang, ids: ids.slice(0, MAX_LINES) } : none(quiet.length ? `quiet:${quiet.join(',')}` : 'nothing-fired');
}

const MENU_HEAD = { en: 'If your question is one of these, send its number and I will answer right away:', ko: '혹시 아래 중에 궁금하신 것이 있으면 번호를 보내 주세요. 바로 답해 드립니다.',
  ja: '以下の中にご質問があれば、番号を送ってください。すぐにお答えします。', zh: '如果您的问题在下面，请发送对应的数字，我会马上回答：' };
const MENU_TAIL = { en: 'If it is none of these, you do not need to do anything: our team reads your message.', ko: '해당하는 것이 없으면 그대로 두셔도 됩니다. 담당자가 글을 읽습니다.',
  ja: '当てはまるものがなければ、そのままで結構です。担当者がメッセージを読みます。', zh: '如果都不是，无需操作，工作人员会阅读您的留言。' };
function menuText(options, language) {
  const col = ['en', 'ko', 'ja', 'zh'].indexOf(language);
  return [MENU_HEAD[language], ...options.map((id, n) => `${n + 1}. ${TITLES[id][col]}`), MENU_TAIL[language]].join('\n');
}
/** The guest's answer to a menu: a number alone, also as a keycap emoji. Anything else is a new question. */
export function menuChoice(text, options) {
  const found = String(text || '').normalize('NFKC').trim().match(/^(?:no\.? ?|#)?([1-9])\uFE0F?\u20E3?[.)번番]?$/iu);
  return (found && options[Number(found[1]) - 1]) || '';
}

const line = (status, language, ids) => `CHECK | status=${status} | lang=${language} | money=no | entries=${ids.join(',') || 'none'}`;

/** The answer that the guest chose from the menu. No AI, and no hand-over but the one that the answer itself asks for. */
export function menuReply({ id, language, earlier = [] }) {
  return { ...composeChatReply({ raw: line('answer', language, [id]), entries: loadChatEntries(), customerText: '', earlier }) };
}

/** For a message that no AI may read because of a sign of a contact. escalate is always true: the policy says that our team reads it. */
export function localReply({ question, earlier = [], list = true }) {
  const base = { ...personalMatterReply({ customerText: question, earlier }), personal: true, gap: false, menu: [] };
  const entries = loadChatEntries();
  // An answer can be past its last day (INFO-9). Then it is no line of the list.
  const ids = !list ? [] : decide(question).ids.filter(id => entries.some(item => item.id === id));
  if (!ids.length) return base;
  return { ...base, reply: `${base.reply}\n\n${menuText(ids, base.language)}`, korean: `${base.korean}\n\n${menuText(ids, 'ko')}`, menu: ids };
}
