/**
 * AI 답 초안을 응대 매뉴얼(support-manual.js) 안에 묶는다 (2026-12-23).
 *
 * 1) withSupportManual: 기존 프롬프트 뒤에 매뉴얼 전체 + 넘길 일 + 출력 꼴을 붙인다. 기존 규칙 글은 바꾸지 않는다.
 * 2) reviewManualDraft: AI 가 댄 근거 번호·숫자·주소·약속을 코드가 다시 본다. 하나라도 못 믿으면 AI 글을 버리고
 *    정해진 안내 문장(HOLDING)으로 바꾼다. "모르면 지어내지 않고 사람에게" 의 마지막 문이다.
 * 저장·발송 코드가 없다. 보낼지는 사람이 정한다.
 * 한계: 근거 번호가 맞고 숫자도 없는 틀린 말은 못 잡을 수 있다. 그래서 사람이 읽고 보내는 단계를 없애면 안 된다.
 */
import { MANUAL_HANDOFF } from './support-manual.js';
import { checkWhatsAppDraft, MONEY } from './whatsapp-draft-suggest.js';

export const REPLY_MARKER = '---REPLY---';
export const MANUAL_DRAFT_WARNINGS = ['MANUAL_REPLACED', 'MANUAL_HANDOFF', 'MANUAL_PARTIAL'];
const PRICE_ID = 'PRICE';
const STATUSES = ['answer', 'partial', 'handoff', 'chat'];
const CHAT_MAX_CHARS = 300;

const MANUAL_RULES = `MANUAL RULES (they come before your own knowledge):
A. Every fact in your reply must come from a COCOTRIP MANUAL entry or a PRICE FACTS line. General knowledge, guesses and what the customer claims are not facts. Amounts written in the manual count as PRICE FACTS. For how long a tour takes, use the manual, not the hours in PRICE FACTS.
B. If part of the question is not answered there, or is on the HAND OVER list, do not answer that part, not even with "probably" or "usually". Say in one sentence that our team will check it and reply.
C. Write numbers as digits, exactly as in the entry. Do not calculate new ones, and do not repeat hours, percentages or web addresses that only the customer wrote. Write a web address only if it is in an entry you use.
D. State a policy as the manual states it. Never say that this customer's own booking, refund, discount or seat is confirmed or granted.
E. Output format. The first line is exactly: CHECK | status=<status> | entries=<ids>
   status is one of: answer (the manual or PRICE FACTS answers everything), partial (they answer only a part), handoff (they answer nothing), chat (a greeting or thanks with no question).
   entries is the comma-separated ids of every entry you used, for example TOUR-1,CXL-1. Add ${PRICE_ID} if you used a PRICE FACTS line. Write none for handoff and chat.
   The second line is exactly ${REPLY_MARKER} and the reply starts on the third line. The customer never sees the first two lines. Never write entry ids in the reply.`;

/** @param {{systemInstruction: string, userText: string}} prompt @param {Array<{id: string, en: string}>} manual */
export function withSupportManual(prompt, manual) {
  const entries = manual.map(item => `[${item.id}] ${item.en}`).join('\n');
  return {
    systemInstruction: `${prompt.systemInstruction}\n\nCOCOTRIP MANUAL:\n${entries}\n\nHAND OVER (the team answers these, never you):\n${MANUAL_HANDOFF.map(line => `- ${line}`).join('\n')}\n\n${MANUAL_RULES}`,
    userText: prompt.userText,
  };
}

const HEADER = /^[\s`*#>]*CHECK\s*\|\s*status\s*=\s*([a-z]+)\s*\|\s*entries\s*=\s*([^\n]*)\n[\s`*]*---REPLY---[ \t`*]*\n?/i;

/** Header missing, malformed or written twice → check = null, and the draft cannot pass. */
export function parseManualOutput(raw) {
  const all = String(raw || '').replace(/\r\n?/g, '\n');
  const match = all.match(HEADER);
  const body = (match ? all.slice(match[0].length) : all).replace(/\n\s*```\s*$/, '');
  const clean = body.split('\n').filter(line => !/^\s*(?:CHECK\s*\||---REPLY---)/i.test(line)).join('\n');
  if (!match || clean !== body || !STATUSES.includes(match[1].toLowerCase())) return { check: null, body: clean };
  const entries = [...new Set(match[2].split(/[,\s]+/).map(id => id.toUpperCase().replace(/[^A-Z0-9-]/g, '')).filter(id => id && id !== 'NONE'))];
  return { check: { status: match[1].toLowerCase(), entries }, body: clean };
}

const HOLDING = {
  en: 'Hello, thank you for your message. Our team will check this and get back to you.',
  ko: '안녕하세요, 문의해 주셔서 감사합니다. 담당자가 확인한 뒤 답변드리겠습니다.',
  ja: 'お問い合わせありがとうございます。担当者が確認のうえ、ご返信いたします。',
  zh: '您好，感谢您的留言。我们的工作人员确认后会回复您。',
  'zh-Hant': '您好，感謝您的留言。我們的工作人員確認後會回覆您。',
};
const TRADITIONAL = /[們個嗎這裡時間點車費錢請問還會說對與為機場飯訂區遊臺灣]/;

/** One place name in another script ("pick us up at 롯데호텔") must not decide the language, so characters are weighed against Latin words. */
export function customerLanguage(text) {
  const value = String(text || '').replace(/\S+(?:@|:\/\/)\S+/g, ' ');
  const count = pattern => (value.match(pattern) || []).length;
  const hangul = count(/[\uAC00-\uD7A3]/g);
  const kana = count(/[\u3040-\u30FF]/g);
  const han = count(/[\u4E00-\u9FFF]/g);
  if (hangul + kana + han <= count(/[A-Za-zÀ-ÿ]+/g)) return 'en';
  if (hangul > kana + han) return 'ko';
  if (kana > 0) return 'ja';
  return TRADITIONAL.test(value) ? 'zh-Hant' : 'zh';
}

export function holdingReply(customerText, channel = 'whatsapp') {
  return { text: `${HOLDING[customerLanguage(customerText)]}\n\n${channel === 'email' ? 'CocoTrip' : 'CocoTrip team'}`, gloss: HOLDING.ko };
}

const toAsciiDigits = text => String(text || '').replace(/[０-９]/g, digit => String.fromCharCode(digit.charCodeAt(0) - 0xFEE0))
  .replace(/％/g, '%').replace(/：/g, ':').replace(/，(?=\d{3})/g, ',');
const plain = text => toAsciiDigits(text).replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

// Numbers written as words slip past a digit check, so the common ones in front of a time unit are read as digits first.
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20,
  thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90, 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10,
  一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十二: 12, 十五: 15, 二十: 20, 三十: 30, 六十: 60, 九十: 90 };
const wordsIn = text => Object.keys(WORDS).filter(word => (/[a-z]/.test(word) ? new RegExp(`\\b${word}\\b`, 'i').test(text) : text.includes(word))).map(word => WORDS[word]);
const WORD_NUMBER = new RegExp(`(?<![A-Za-z가-힣一-龥])(${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})(?=[\\s-]*(?:hours?|minutes?|mins?|percent|시간|時間|小时|小時|个小时|個小時|分钟|分鐘))`, 'gi');
const digitize = text => plain(text).replace(WORD_NUMBER, word => String(WORDS[word.toLowerCase()]));

function numbersIn(text) {
  const found = new Set((digitize(text).match(/\d+(?:\.\d+)?/g) || []).map(Number));
  // The same clock time may be written 18:00 or 6 PM.
  for (const [, hour] of digitize(text).matchAll(/(\d{1,2}):\d{2}/g)) if (Number(hour) > 12) found.add(Number(hour) - 12);
  for (const [, hour] of digitize(text).matchAll(/(\d{1,2})\s*p\.?m/gi)) { found.add(Number(hour) + 12); found.add(0); }
  return found;
}

// These are terms of service: the customer saying a number first does not make it true.
const HOURS = /(\d+(?:\.\d+)?)[\s-]*(?:hours?|hrs?|minutes?|mins?|시간|분(?!이|께|들|\s?모두|\s?탑승|\s?타)|時間|分(?!の)|小时|小時|个小时|個小時|分钟|分鐘)/gi;
const TERM_NUMBER = [
  /(\d+(?:\.\d+)?)\s*(?:%|percent|퍼센트|프로(?![가-힣])|パーセント)/gi,
  /(\d+)\s*(?:days?\s+(?:before|in advance|prior)|일\s?전|日前|天前)/gi,
  /(?:up to|maximum(?: of)?|max\.?|최대|最多|最大)\s*(\d+)/gi,
];
// The customer's own hours may be repeated ("your flight is 2 hours late") only where the sentence sets no term.
const TERM_WORDS = /free|wait|refund|cancel|charge|extra|overtime|무료|대기|기다|환불|취소|추가|無料|待|返金|キャンセル|追加|免费|免費|等|退|取消|加收/i;

const OWN_SITE = 'cocotripkr.com';
const URLISH = /(?:https?:\/\/|www\.)[^\s)>\]"'\u0080-\uFFFF]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s)>\]"',\u0080-\uFFFF]*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|biz|kr|jp|cn|io|me|ly|gl|cc|link|site|app|shop|store|online|top|xyz|travel|pay|co)\b|[\w.+-]+@[\w-]+\.[\w.]+/gi;
const cleanUrl = url => url.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[.,;:!?。、]+$/, '').replace(/\/$/, '');

// Something a person has to do or look up first. "Our team confirms it is halal" is not one of these: only a future or a negative counts.
const HEDGE = [
  /\b(?:will|'ll|need to|needs to|have to|has to|let (?:me|us))\s+(?:\w+\s+){0,2}(?:check|confirm|look into|get back|reply|review)/i, /\b(?:cannot|can't|can not|not able|unable)\b/i,
  /\bplease\s+(?:also\s+)?(?:check|confirm|tell|let|share|send)\b|\b(?:tell|let) us\b/i,
  /확인(?:한|하신)?\s?(?:후|뒤|해\s?(?:보|드리|볼|주)|하겠|하고|이 필요)|약속(?:은|을)?\s?(?:드리|하)|어렵|알려\s?주/,
  /確認(?:の(?:うえ|上)|して(?:から|ご|折|お)|いたします|致します|します|させて)|約束(?:は)?でき|(?:お知らせ|教えて)くだ/,
  /(?:会|會|需要|将|將|再|先)[^，。]{0,8}(?:确认|確認|核实|核實)|(?:确认|確認)(?:后|後)|(?:请|請)[^，。]{0,6}(?:告诉|告訴|告知|确认|確認|提供)|无法|無法|不能保证|不能保證/,
];
const isQuestion = sentence => /[?？]\s*$/.test(sentence);
const YES = /^\s*(?:yes|sure|of course|certainly|absolutely|もちろん|是的|当然|當然)[\s,.!、，。！]/i;
const hedged = sentence => isQuestion(sentence) || (!YES.test(sentence) && HEDGE.some(pattern => pattern.test(sentence)));

// Said about this customer as already true. "once your booking is confirmed" is a condition, not a promise.
const CONDITION = /\b(?:once|when|if|until|unless|whether|as soon as)\b[^.!?]*$/i;
const CONFIRMED = [
  /\b(?:booking|reservation|payment|seat|spot|place|van|tour|trip|transfer|refund|date|friday|everything)\b[^.!?]{0,25}\s(?:is|has been|was|are)\s+(?:now\s+|already\s+|fully\s+)?(?:confirmed|booked|reserved|approved|secured|guaranteed)/i,
  /\b(?:refund|payment)\b[^.!?]{0,25}\b(?:has|have)\s+(?:already\s+|just\s+)?been\s+(?:sent|issued|processed|made|received)/i,
  /\b(?:we|i)(?:'ve|'ll|\s+have|\s+will)?\s+(?:just\s+|now\s+|already\s+)?(?:confirmed|booked|reserved|put you down|saved (?:you|your))\b/i,
  /\byou(?:'re|\s+are)\s+(?:all set|confirmed|booked)\b/i,
  /\b(?:we|i)\s+(?:do\s+)?have\s+(?:availability|a van available|seats available)|\b(?:van|date|tour|seat)\s+is\s+available\s+(?:on|for)\b|\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|that day)\s+is\s+(?:open|free|available)\b/i,
  /\b(?:we|driver|team|staff)\s+(?:have\s+|has\s+)?found\b/i,
  /\b(?:cop(?:y|ies)|photos?)\b[^.!?]{0,30}\b(?:is|are|will be)\s+(?:also\s+)?(?:fine|ok|okay|accepted|enough|sufficient)\b/i,
  /(?:예약|결제|환불|날짜|자리)(?:이|가|은|는|을|를)?\s?(?:이미\s?)?(?:확정|완료|승인|처리)\s?(?:되었|됐|했|해\s?드렸|해\s?드리겠|되셨)/,
  /예약(?:을|은)?\s?(?:잡아|해)\s?(?:두|놓|드렸|드리겠|뒀|놨)|찾았습니다|(?:사본|복사본)(?:도|으로도?)\s?(?:괜찮|가능|됩니다)/,
  /(?:予約|お支払い|返金)(?:が|は|を)?(?:確定|完了|承認)(?:しました|いたしました|しております|しています)(?!ら)|予約を?(?:承りました|お取りしました)|見つかりました|コピーでも(?:問題|大丈夫|可能)/,
  /(?:预订|預訂|预约|預約|付款|退款)(?:已经|已經|已)(?:确认|確認|成功|完成|批准)(?!后|後)|(?:为|為|帮|幫|替|给|給)您(?:预|預)?(?:订好|訂好|预订|預訂|预约|預約|保留)了?|找到了|(?:复印件|影印本)(?:也)?(?:可以|没问题|沒問題)/,
  /\b(?:reserva|r[ée]servation|buchung)\b[^.!?]{0,30}(?:confirmad|confirm[ée]|bestätigt)/i,
];

// Any sentence about a refund must be the 24-hour policy, a refusal, a timing answer (CXL-3) or a hand-over.
const REFUND = /refund|money back|reimburs|환불|返金|退款|退还|退還|退钱|退錢/i;
const NO_REFUND = /\bno(?:t|n)?[\s-]+(?:\w+\s+)?(?:be\s+)?refund|n't\s+(?:be\s+)?refund|환불(?:이|은|도)?\s?(?:안|없|불가|되지|받으실 수 없)|返金(?:は|が)?(?:でき|ござい|され|いたし|あり)*ません|返金不可|不(?:能|可|予|予以)?退|(?:无法|無法)退/i;
const EARLY = /before|prior|in advance|or more|earlier|시간\s?(?:이상\s?)?전|이상|時間(?:以上)?前|以上|小时(?:以上)?(?:之)?前|小時(?:以上)?(?:之)?前/i;
const LATE = /(?:within|less than|under|inside)\s+(?:the\s+)?24|24\s*(?:시간|時間|小时|小時)\s*(?:이내|안|미만|以内|内|內|未満)/i;
function refundAllowed(sentence, ids) {
  if (NO_REFUND.test(sentence) || hedged(sentence)) return true;
  if (ids.has('CXL-3') && /business day|영업일|営業日|工作日/i.test(sentence)) return true;
  if ((ids.has('CXL-4') || ids.has('SHOW-5')) && /cancel|취소|キャンセル|中止|取消/i.test(sentence)) return true;
  if (ids.has('CHAR-8') && /difference|차액|差額|差额/i.test(sentence)) return true;
  return ids.has('CXL-1') && /24/.test(sentence) && EARLY.test(sentence) && !LATE.test(sentence);
}

// Subjects the manual leaves to a person. A sentence that names one must say that the team checks it, unless a cited entry covers it.
const HELD_BACK = [
  /wi-?fi|와이파이|无线网|無線網/i, /\bcharger|\busb\b|충전기|充電器|充电器/i, /insur|보험|保険|保险|保險/i,
  /smok|흡연|담배|喫煙|タバコ|吸烟|抽烟|抽菸/i, /discount|할인|割引|折扣|优惠|優惠|打折/i,
  /deposit|예약금|보증금|デポジット|頭金|定金|订金|訂金/i, /bank transfer|계좌|송금|銀行振込|银行转账|銀行轉帳/i, /\bcash\b|현금|現金|现金/i, /tax invoice|세금계산서|領収書|发票|發票/i,
  /hanbok|한복|韓服|韩服/i, /ferry|배표|배편|フェリー|渡轮|渡輪|船票/i, /typhoon|\brain(?:s|ing|y)?\b|\bstorm|태풍|폭우|(?<![가-힣])비가|台風|大雨|雨天|台风|颱風|下雨/i,
  /pay\s+(?:the|your|our)\s+driver|기사님?(?:께|에게)[^.!?]{0,20}(?:주시|지불|결제)|ドライバーに[^。]{0,10}(?:支払|払)|(?:付|交)(?:给|給)?司机/i,
  // Decided but not live yet: a free planner with a charter booking (see support-manual.js, AI 플래너).
  /(?=.*(?:planner|플래너|プランナー|规划|規劃))(?=.*(?:free|무료|無料|免费|免費))(?=.*(?:charter|차터|チャーター|包车|包車))/i,
];
// Food safety, wheelchairs and pets always need the hedge, even when their entry is cited.
const ALWAYS_HEDGED = /wheelchair|휠체어|車椅子|轮椅|輪椅|\bpets?\b|\bdogs?\b|\bcats?\b|반려동물|강아지|고양이|ペット|宠物|寵物|halal|vegan|vegetarian|allerg|gluten|kosher|할랄|비건|채식|알레르기|알러지|ハラール|ハラル|ヴィーガン|ビーガン|ベジタリアン|アレルギー|清真|素食|纯素|純素|过敏|過敏/i;
const FREE = /(?<!feel )\bfree\b|\bno\s+(?:extra\s+|additional\s+)?(?:cost|charge)|complimentary|무료|공짜|추가 요금이 없|無料|免费|免費/i;
const EXIT = /\b(?:exit|gate)\s?(\d+)|(\d+)\s?(?:번\s?출구|番出口|号出口|號出口)/gi;
const exitsIn = text => [...text.matchAll(EXIT)].map(match => Number(match[1] || match[2]));
// A greeting carries no facts, so it may not speak about the trip either.
const NOT_CHAT = /driver|refund|pick-?\s?up|available|\bconfirmed|기사|환불|픽업|확정|ドライバー|返金|司机|司機|退款/i;

/**
 * @param {{ output: ReturnType<typeof parseManualOutput>, draft: string, manual: Array<{id: string, en: string, ko: string}>,
 *   facts: {lines: string[], amounts: number[]}, customerText: string, subject?: string, channel?: string }} input
 *   draft = output.body without the Korean gloss, customerText = the newest message (it decides the language of the standard message)
 * @returns {{ text: string, warnings: string[], gloss?: string }} gloss is set only when the text was replaced
 */
export function reviewManualDraft({ output, draft, manual, facts, customerText, subject = '', channel = 'whatsapp' }) {
  const { check } = output;
  const holding = holdingReply(customerText, channel);
  const handoff = () => ({ text: holding.text, gloss: holding.gloss, warnings: ['MANUAL_HANDOFF'] });
  if (check && check.status === 'handoff') return handoff();
  const visible = String(draft || '').replace(/[ \t]*[[(](?:(?:[A-Z]{3,5}-\d+|PRICE)[,\s]*)+[\])]/g, '');
  const cited = check ? manual.filter(item => check.entries.includes(item.id)) : [];
  const usesPrice = Boolean(check && check.entries.includes(PRICE_ID));
  if (check && check.status === 'partial' && !check.entries.length) return handoff();
  const citedText = cited.map(item => `${item.en}\n${item.ko}`).join('\n');
  const priceLines = usesPrice ? facts.lines.join('\n') : '';
  const money = [...citedText.matchAll(MONEY)].map(match => Number((match[1] || match[3]).replace(/,/g, '')) * (match[2] || match[4] ? 10_000 : 1));
  const base = checkWhatsAppDraft(visible, { amounts: [...money, ...(usesPrice ? facts.amounts : [])] });
  if (!base.text) return { text: '', warnings: [] };
  const replace = () => ({ text: holding.text, gloss: holding.gloss, warnings: ['MANUAL_REPLACED', ...base.warnings] });

  if (!check) return replace();
  const known = cited.length + (usesPrice ? 1 : 0);
  if (check.status === 'chat') {
    if (check.entries.length || base.text.length > CHAT_MAX_CHARS || NOT_CHAT.test(base.text)) return replace();
  } else if (!known || known !== check.entries.length) return replace();
  if (base.warnings.includes('PRICE_NOT_IN_FACTS') || base.warnings.includes('ABSOLUTE_SAFETY')) return replace();

  const customer = `${subject}\n${customerText}`;
  const fromManual = numbersIn(`${citedText}\n${priceLines}`);
  const fromCustomer = new Set([...numbersIn(customer), ...wordsIn(customer), 1]); // "1 child seat", "1日" say nothing by themselves
  const addresses = [OWN_SITE, ...(citedText.match(URLISH) || []).map(cleanUrl)];
  for (const url of (base.text.match(URLISH) || []).map(cleanUrl)) if (!addresses.includes(url)) return replace();
  const exits = exitsIn(citedText);
  const ids = new Set(check.entries);

  for (const raw of base.text.split(/(?<=[!?。！？\n])|(?<=\.)\s/)) {
    const sentence = raw.replace(/[’‘]/g, "'");
    // List numbers at the start of a line ("1. ") and terminal names (T1, T2) are not facts.
    const text = digitize(sentence).replace(/^\s*\d{1,2}[.)](?:\s+|$)/, '').replace(/\bT[12]\b|\bterminal\s?[12]\b/gi, '');
    for (const value of (text.match(/\d+(?:\.\d+)?/g) || []).map(Number)) if (!fromManual.has(value) && !fromCustomer.has(value)) return replace();
    for (const pattern of TERM_NUMBER) for (const match of text.matchAll(pattern)) if (!fromManual.has(Number(match[1]))) return replace();
    for (const match of text.matchAll(HOURS)) {
      if (!fromManual.has(Number(match[1])) && (TERM_WORDS.test(sentence) || !fromCustomer.has(Number(match[1])))) return replace();
    }
    for (const pattern of CONFIRMED) {
      const match = sentence.match(pattern);
      if (match && !CONDITION.test(sentence.slice(0, match.index)) && !CONDITION.test(match[0])) return replace();
    }
    if (REFUND.test(sentence) && !refundAllowed(sentence, ids)) return replace();
    if (hedged(sentence)) continue;
    if (ALWAYS_HEDGED.test(sentence) || HELD_BACK.some(subjectPattern => subjectPattern.test(sentence) && !subjectPattern.test(citedText))) return replace();
    if (exitsIn(sentence).some(exit => !exits.includes(exit))) return replace();
    if (FREE.test(sentence) && !FREE.test(citedText) && !(ids.has('CXL-1') && refundAllowed(sentence, ids))) return replace();
  }
  return { text: base.text, warnings: [...(check.status === 'partial' ? ['MANUAL_PARTIAL'] : []), ...base.warnings] };
}
