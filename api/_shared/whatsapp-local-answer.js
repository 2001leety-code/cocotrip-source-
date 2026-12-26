/**
 * 바깥 AI 없이 답하기 (운영자 2026-12-26 "이런것도 가능하자나"). 연락처 낌새가 있어 AI 에 보내지 않는 글(whatsapp-message-korean.js leavesContact)도,
 * 뜻이 분명하면 우리 코드 안에서 매뉴얼 답을 고른다. 글은 서버를 떠나지 않고, 처리방침대로 담당자에게도 그대로 알린다.
 *
 * - 답한다: 글의 모든 낱말이 설명될 때만. 모르는 낱말이 하나라도 남으면 답하지 않는다.
 * - 번호를 보여 준다: 답은 떠올랐지만 남는 낱말이 있을 때. 손님이 번호를 보내면 그 답이 나간다.
 * - 아무것도 하지 않는다: 돈을 돌려받는 일, 취소, 연락처, 불만, 위험한 말. 지금처럼 사람이 답한다.
 * 건강·장애·식사·종교 글은 여기 오지 않는다(whatsapp-auto-reply.js askManual). 낱말표 = whatsapp-local-words.js.
 */
import { composeChatReply, loadChatEntries, personalMatterReply } from './support-chat.js';
import { CONCEPTS, FILLER, INTENTS, MORE, NOT_A_DAY_TOUR, PRICE_TOURS, STOP_EN, TITLES } from './whatsapp-local-words.js';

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
const COMPILED = CONCEPTS.map(c => ({ ...c, re: new RegExp(longestFirst(MORE[c.name] ? `${c.source}|${MORE[c.name]}` : c.source), 'giu') }));
const FILL = Object.fromEntries(Object.entries(FILLER).map(([lang, re]) => [lang, new RegExp(longestFirst(re.source), 'gu')]));
// A long wording hides a shorter one inside it, but never a word that stops an answer ("T1改到T2" is a change, not two terminals). The one real exception:
const BLOCK_INSIDE = { CHANGE: 'MONEYCHANGE' };
const ALWAYS = new Set(['SNOW', 'RAINFALL', 'INSTEAD', 'REPORT', 'CORRECTION', 'MULTIDAY', 'AHEAD', 'OUTBOUND', 'TO_SHOW', 'OTHER_SIDE', 'ADVICE', 'WHYQ', 'WHEREIS', 'AFTER_TOUR', 'WE_LATE', 'INKOREA', 'FAR', 'PICKUP', 'JEJU', 'DROPW', 'FROM_AIRPORT', 'DRIVER_LATE', 'OUR_PHONE']);
const KIND = new Map(CONCEPTS.map(c => [c.name, c.kind]));
// A way to reach somebody, by its shape: no answer and no menu, a person reads it.
const CONTACT_SHAPE = /@|https?:|\bwww\.|[a-z0-9]_[a-z0-9]|\d(?:[\s().-]{0,2}\d){6,}|\b[a-z]{2,}\d{2,}\b|\b\d{3,}[a-z]{2,}\b|\b[a-z]+[.-][a-z]+\b(?<!wi-fi|e-arrival|k-eta|t-money|e-sim|check-in|drop-off|pick-up|full-day|day-trip|one-time|one-off|auto-renew)/iu;
const WORD_END = /^(?:'?s|es|e?d|ing|e?rs?|ly|'s)?$/;
const PARTY = /\b(?:family|group|party) of (\d{1,2})\b(?! ?(?:people|adults?|guests?|friends?))|\b(?:for |are |were )?(\d{1,2}) ?(?:people|persons?|adults?|pax|guests?|of us|girls|boys|friends|ppl)\b|(?:大人|성인|어른)? ?(\d{1,2}) ?(?:명|인(?!승)|名|人|位|个人|個人)/giu;
const CJK_LETTER = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const OTHER_LETTER = /(?![\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}a-z])\p{L}/gu;
// The fixed price of a day tour is for one Staria with up to 7 guests. A large number, a larger vehicle or a number that nobody explains: the booking page and our team.
const BIG_PARTY = /\b(?:eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|eighteen|twenty|thirty|dozen|sprinters?|solati|minibus|mini ?bus|bus(?:es)?|coach|(?:two|2|three|3) (?:vans?|cars?|vehicles?))\b|스프린터|쏠라티|버스|여덟|아홉|열 ?\S{0,2} ?(?:명|분|사람)|스무|단체|スプリンター|バス|団体|[八九十百]\S? ?(?:人|名|位|个|個)|大巴|中巴|巴士|团体|團體/u;
// A second group of people ("6 people and two more guests"): the sum is a person's work.
const COUNT_WORD = /\b(?:one|two|three|four|five|six|seven)\b|(?:[한두세네]|다섯|여섯|일곱) ?(?:명|분|사람)|[一二两兩三四五六七] ?(?:人|名|位|个人|個人)/gu;
// With a number of people in the message, any other word for people can mean more of them: "6 friends and the two of us", "6명하고 부모님".
const OTHER_PEOPLE = /\b(?:more|plus|another|extra|additional|us|me|myself|ourselves|people|persons?|adults?|kids?|child\w*|bab(?:y|ies)|toddlers?|infants?|guests?|friends?|parents|couples?|wife|husband|partner|spouse|girlfriend|boyfriend|seniors?|famil(?:y|ies)|brothers?|sisters?|siblings|cousins?|aunts?|uncles?|teen\w*|mother|father|mom|mum|dad|son|sons|daughters?|grand\w+|colleagues?|others|years? old|year-olds?|strollers?|(?:car|booster|baby) seats?)\b|유모차|카시트|\d ?(?:살|세|개월)|\d ?(?:歳|才|か月|岁|歲|个月|個月)|ベビーカー|チャイルドシート|婴儿|嬰兒|座椅|[+&]|(?:명|분|인) ?(?:더|하고|이랑|랑|과|와|에다|이서)|추가|친구|부모|엄마|아빠|어머니|아버지|아이|아기|가족|남편|아내|동생|언니|오빠|누나|もう|さらに|追加|名(?:と|に|、)|人と|私|友達|友人|家族|両親|子ども|子供|夫|妻|再加|另外|还有|還有|加上|[和跟带帶加连連]我|我[和跟]|朋友|父母|家人|家庭|孩子|小孩|老公|老婆|太太/u;
const COUNTED = /\b(?:one|two|three|four|five|six|seven) (?:people|persons?|adults?|guests?|friends?|of us)\b/u;
const ONLY_TALK = /\b(?:tell|let|give|send|show|help|quote|email|inform) (?:us|me)\b|\bfor (?:us|me)\b(?! (?:and|plus))/gu;
// One vehicle takes seven, and guests leave themselves or a baby out of the number ("나하고 성인 7명", "7 adults and a 2 year old").
// So a price goes out by itself only for up to five: with the one or two who were forgotten they still fit. Six and seven get the booking page and our team.
const SURE_PARTY = 5;
const SIX_OR_SEVEN = /\b(?:six|seven)\b|여섯|일곱|[六七] ?(?:人|名|位|个|個)/u;
// "No heavy snow today, just rain", "비는 안 와요": what the weather is not. No answer about weather then.
const NO_WEATHER = /\b(?:no|not|never|without|isn't|won't|doesn't|stopped|instead|unless)\b|없|아니|않|안 ?(?:오|와|옵|올|내)|그쳤|그치|멈|ない|なく|ません|止ん|やん|没|沒|不(?=下|是|大|会|會)|停(?:了|雨|雪)/u;
// A fixed answer belongs under a question. "We go by taxi", "支付宝付款了", "my charger is in the van" tell us something: a person reads that.
const ASKS = {
  en: /\?|(?:^|[.,!;:\n]\s*|\b(?:and|so|or|also|hi|hello|hey|please|thanks)\s+)(?:is|are|do|does|can|could|may|shall|should|will|would|any|must)\b|\b(?:how|what|which|where|who)\b|\bwhen (?:do|does|is|are|will|can|should|to)\b|\b(?:tell me|let me know|like to know|want to know|wondering|wonder if|please (?:confirm|advise|explain))\b/u,
  ko: /\?|나요|까요|(?:인|은|는|한|던|된|될|할|건)가요|인지|는지|은지|을지|ㄹ지|할지|될지|되는지|습니까|합니까|됩니까|입니까|얼마|언제|어디|어느|어떤|어떻게|무엇|뭐|몇|알려|궁금|문의|여쭤/u,
  ja: /[?？]|か(?:[。、！!\s]|ね|な|$)|いくら|どこ|いつ|何|どう|どの|どれ|どちら|教えて|知りたい|お聞き|伺い/u,
  zh: /[?？]|吗|嗎|呢|么$|多少|几|幾|什么|什麼|怎么|怎麼|怎样|怎樣|哪|多久|多远|多長|多长|能不能|可不可以|会不会|會不會|有没有|有沒有|是不是|要不要|需不需要|包不包|是否|请问|請問|想问|想問|告诉|告訴/u,
};
const languageOf = t => (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t) ? 'ja' : /\p{Script=Hangul}/u.test(t) ? 'ko' : /\p{Script=Han}/u.test(t) ? 'zh' : 'en');

function analyse(text) {
  const t = String(text || '').normalize('NFKC').toLowerCase().replace(/[\u2019\u0060\u2018]/g, "'");
  const lang = languageOf(t);
  const spans = [];
  for (const c of COMPILED) for (const m of t.matchAll(c.re)) if (m[0]) spans.push({ name: c.name, from: m.index, to: m.index + m[0].length });
  for (const m of t.matchAll(PARTY)) spans.push({ name: 'PARTY', from: m.index, to: m.index + m[0].length, n: Number(m[1] || m[2] || m[3]) });
  // The longer wording wins: "night tour" is not "night", "transport card" is not a "card". The same words can be two concepts.
  spans.sort((a, b) => (b.to - b.from) - (a.to - a.from));
  const kept = [];
  for (const s of spans) if (!kept.some(k => k.from <= s.from && k.to >= s.to && (k.to - k.from) > (s.to - s.from))) kept.push(s);
  const found = new Set(kept.map(s => s.name));
  for (const s of spans) if (KIND.get(s.name) === 'b' && !kept.some(k => k.name === BLOCK_INSIDE[s.name] && k.from <= s.from && k.to >= s.to)) found.add(s.name);
  // These say what kind of day or question it is, so they count also inside a longer wording ("heavy snow", "T1 instead of T2").
  for (const s of spans) if (ALWAYS.has(s.name)) found.add(s.name);
  const covered = new Uint8Array(t.length);
  for (const s of kept) covered.fill(1, s.from, s.to);
  // What nobody explains.
  const left = [];
  for (const m of t.matchAll(/[a-z][a-z']*/g)) {
    const word = m[0].replace(/'s$|'$/g, '').replace(/'/g, '');
    if (!word || STOP_EN.has(word)) continue;
    // "refunds" is explained by "refund", "reduced" is not explained by "red".
    let last = m[0].length - 1;
    while (last >= 0 && !covered[m.index + last]) last -= 1;
    if (last >= 0 && covered[m.index] && WORD_END.test(m[0].slice(last + 1))) continue;
    if (last === m[0].length - 1 && covered[m.index]) continue;
    left.push(word);
  }
  let rest = '';
  for (let i = 0; i < t.length; i += 1) rest += covered[i] ? ' ' : t[i];
  if (lang !== 'en') rest = rest.replace(FILL[lang], ' ');
  // Letters of another script are nobody's words here.
  const cjkLeft = `${(rest.match(CJK_LETTER) || []).join('')}${(rest.match(OTHER_LETTER) || []).join('')}`;
  const numbers = [];
  for (const m of t.matchAll(/\d+/g)) if (!covered[m.index] && !(m[0].length <= 2 || /^20\d\d$/.test(m[0]))) numbers.push(m[0]);
  const parties = kept.filter(s => s.name === 'PARTY');
  const groups = parties.length + (rest.match(COUNT_WORD) || []).length;
  let others = t.replace(ONLY_TALK, ' ').replace(COUNTED, ' ');
  for (const s of parties) others = others.replace(t.slice(s.from, s.to), ' ');
  const smallParty = groups < 2 && (!groups || !OTHER_PEOPLE.test(others)) && parties.every(s => s.n > 0 && s.n <= SURE_PARTY) && !BIG_PARTY.test(t) && !SIX_OR_SEVEN.test(t) && !/\d/.test(rest);
  const people = parties.length > 0 || groups > 0 || OTHER_PEOPLE.test(others) || BIG_PARTY.test(t) || SIX_OR_SEVEN.test(t);
  if (parties.some(s => s.n > 6) || BIG_PARTY.test(t)) found.add('BIG_GROUP');
  return { lang, found, left, cjkLeft, smallParty, people, asks: ASKS[lang].test(t), noWeather: found.has('RAIN') && NO_WEATHER.test(t), contact: CONTACT_SHAPE.test(t) || numbers.length > 0 };
}

const fires = (intent, found) => intent.all.every(n => found.has(n)) && (!intent.any.length || intent.any.some(n => found.has(n))) && !intent.none.some(n => found.has(n));

function priceIntent(found, smallParty) {
  if (!found.has('PRICEQ') && !found.has('BOOKREQ')) return null;
  const tours = PRICE_TOURS.filter(([name]) => found.has(name));
  const other = NOT_A_DAY_TOUR.some(n => found.has(n)) || found.has('GYEONGJU') || found.has('BUSAN') || found.has('PLACE_OTHER') || found.has('NIGHT_TOUR');
  const generic = ['PRICEQ', 'BOOKREQ', 'PARTY', 'PERPERSON', 'TOURW', 'VEHICLE', 'CHARTER', 'ROUTE', 'TRANSFER', 'AIRPORT', 'ICN', 'AIRPORT2', 'DATE', 'MONTH', 'DEST_ICN', 'CONCERT',
    'PLACE_OTHER', 'BUSAN', 'GYEONGJU', 'HOURS', 'LUGGAGE', 'HOWMANY', ...PRICE_TOURS.map(([name]) => name)];
  // Only when the price is all that the message is about: a child, a bag or a second question can hide more people.
  const alone = [...found].every(n => ['PRICEQ', 'PARTY', 'PERPERSON', 'TOURW', 'VEHICLE', tours[0]?.[0]].includes(n));
  if (alone && tours.length === 1 && !other && smallParty && (found.has('TOURW') || found.has('PERPERSON')) && !found.has('BOOKREQ')) {
    return { ids: [tours[0][1], ...(found.has('PERPERSON') ? ['TOUR-1'] : [])], all: ['PRICEQ', tours[0][0]], any: [], none: [], opt: ['PARTY', 'PERPERSON', 'TOURW', 'VEHICLE'], allow: [] };
  }
  // Every other price or booking: the one answer that fits them all, and the team.
  if (['GUIDE', 'HANBOK', 'CHILDSEAT', 'NAMEBOARD', 'SURCHARGE', 'OVERTIME', 'TICKET', 'CABLECAR', 'PLANNER', 'SKI', 'RENT'].some(n => found.has(n))) return null;
  return { ids: ['QUOTE-1'], all: [], any: [], none: [], opt: generic, allow: ['SOON'] };
}

// Three answers, the hand-over and the notes stay below the 4,000 characters of WhatsApp.
const MAX_IDS = 3;
/** @returns {{ decision: 'answer' | 'menu' | 'none', why: string, lang: string, ids: string[] }} ids = the answers, or the options of the menu */
export function decide(text) {
  const a = analyse(text);
  const none = why => ({ decision: 'none', why, lang: a.lang, ids: [] });
  const blocks = [...a.found].filter(n => KIND.get(n) === 'b');
  if (blocks.length) return none(`block:${blocks.join(',')}`);
  if (a.contact) return none('contact');
  const fired = INTENTS.filter(i => fires(i, a.found));
  const priced = a.found.has('PRICEQ') && fired.some(i => [...i.all, ...i.any, ...i.opt].includes('PRICEQ'));
  if (a.noWeather) return none('no-weather');
  const price = priced && !a.found.has('BOOKREQ') ? null : priceIntent(a.found, a.smallParty);
  if (price) fired.push(price);
  const used = new Set(fired.flatMap(i => [...i.all, ...i.any, ...i.opt]));
  const unused = [...a.found].filter(n => KIND.get(n) === 't' && !used.has(n));
  const risks = [...a.found].filter(n => KIND.get(n) === 'r');
  const risky = risks.filter(r => !fired.length || fired.some(i => !i.allow.includes(r)));
  const left = `${a.left.join(' ')}${a.cjkLeft}`;
  const ids = [...new Set(fired.flatMap(i => i.ids))].slice(0, MAX_IDS);
  const told = !a.asks && !fired.every(i => i.said);
  if (fired.length && !unused.length && !risky.length && !left && !told) return { decision: 'answer', why: 'full', lang: a.lang, ids };
  const why = !fired.length ? 'nothing-fired' : unused.length ? `unused:${unused.join(',')}` : risky.length ? `risk:${risky.join(',')}` : left ? `left:${left}` : 'told';
  // Never a menu beside something live, a report ("your WiFi doesn't work") or a comparison. A price is never offered: a person reads what the trip is.
  const quiet = a.found.has('LIVE') || a.found.has('INSTEAD') || (a.found.has('REPORT') && !ids.every(id => id === 'CAR-12'));
  const options = quiet ? [] : ids.filter(id => TITLES[id]);
  return options.length ? { decision: 'menu', why, lang: a.lang, ids: options } : none(why);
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

/** Under every answer that was picked by words. It promises nothing about our team, so it is true also when the alert did not go out. */
export const LOCAL_NOTE = {
  en: 'If this is not what you asked, please write your question in other words or send HUMAN.',
  ko: '물으신 내용과 다르면 다른 말로 다시 적어 주시거나 "담당자"라고 보내 주세요.',
  ja: 'ご質問と違う場合は、別の言葉でもう一度お書きいただくか、「担当者」と送ってください。',
  zh: '如果不是您想问的内容，请换个说法再写一次，或发送“人工”。',
};
const line = (status, language, ids) => `CHECK | status=${status} | lang=${language} | money=no | entries=${ids.join(',') || 'none'}`;

/** The answer that the guest chose from the menu. No AI, and no hand-over but the one that the answer itself asks for. */
export function menuReply({ id, language, earlier = [] }) {
  return { ...composeChatReply({ raw: line('answer', language, [id]), entries: loadChatEntries(), customerText: '', earlier }) };
}

/** For a message that no AI may read because of a sign of a contact. escalate is always true: the policy says that our team reads it. */
export function localReply({ question, earlier = [] }) {
  const found = decide(question);
  // How many they are can stand in an earlier message: then the booking page and our team give the price.
  if (found.ids.some(id => id.startsWith('PRICE-')) && earlier.some(text => analyse(text).people)) found.ids = [...new Set(found.ids.map(id => (id.startsWith('PRICE-') ? 'QUOTE-1' : id)))];
  const entries = loadChatEntries();
  // An answer can be past its last day (INFO-9). Then it is no answer and no line of the menu.
  const known = found.ids.filter(id => entries.some(item => item.id === id));
  if (known.length < found.ids.length) Object.assign(found, { ids: known, decision: found.decision === 'menu' && known.length ? 'menu' : 'none' });
  if (found.decision === 'answer') {
    const answer = composeChatReply({ raw: line('answer', found.lang, found.ids), entries, customerText: question, earlier });
    return { ...answer, reply: `${answer.reply}\n\n${LOCAL_NOTE[answer.language]}`, korean: `${answer.korean}\n\n${LOCAL_NOTE.ko}`, escalate: true, gap: false, menu: [], local: true };
  }
  const base = { ...personalMatterReply({ customerText: question, earlier }), personal: true, gap: false, menu: [] };
  if (found.decision !== 'menu') return base;
  return { ...base, reply: `${base.reply}\n\n${menuText(found.ids, base.language)}`, korean: `${base.korean}\n\n${menuText(found.ids, 'ko')}`, menu: found.ids };
}
