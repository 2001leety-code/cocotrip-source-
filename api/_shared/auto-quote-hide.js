/**
 * AI 에 보내기 전에 연락처와 이름을 가린다 (세 번째 검수의 2, 3번을 고치며 auto-quote-run.js 에서 나왔다).
 *
 * 전화번호의 꼴을 하나씩 막으면 꼴을 조금만 바꿔도 새고, 날짜 곁의 시각까지 지운다. 그래서 거꾸로 본다:
 *   - 숫자는 무엇인지 아는 것(날짜, 시각, 사람, 짐, 편명 …: knownNumbers)만 남긴다. 나머지가 한 자리에 일곱 자리를 넘으면 어떻게 띄어 썼든 가린다
 *   - 계정은 이름표("LINE", "WeChatID") 뒤에서, 그리고 이름표가 없어도 글자와 숫자가 섞인 말이면 가린다. 한 줄에 몇 개든
 * 가린 것이 정말 연락처인지 확실하지 않으면 [more] 를 함께 남긴다: 모르는 말이라 그 글은 저절로 나가지 않는다 (auto-quote-words.js).
 * 가리기 앞뒤의 글을 견주어, 날짜·사람·짐·시각이나 값을 바꾸는 말(return, stroller …)이 함께 사라졌을 때도 [more] 를 남긴다.
 * 가린 글은 AI 만 읽는다. 화면에는 손님이 쓴 글이 그대로 보인다.
 */
import { knownNumbers, plain, signsOf } from './auto-quote-read.js';

const SAID_MAIL = /(?:[\w+-]+(?:\.| (?:dot|\(dot\)|\[dot\]) ))*[\w+-]+ ?(?:\(at\)|\[at\]|\{at\}|#| at ) ?(?:gmail|naver|yahoo|hotmail|outlook|icloud|daum|hanmail|qq|163)\b(?: ?(?:\.|\(dot\)|\[dot\]|dot) ?[a-z]{2,3}\b)*/gi;
/** 모르는 회사의 메일을 말로 풀어 쓴 것. "drop us at hotel.com" 일 수도 있어 [more] 를 남긴다. */
const SAID_OTHER = /[\w.+-]+ ?(?:\(at\)|\[at\]|\{at\}|#| at ) ?[a-z][\w-]+ ?(?:\.|\(dot\)|\[dot\]| dot ) ?(?:com|net|org|co|edu|me|io|info)\b(?:\.[a-z]{2}\b)?/gi;
const LINK = /https?:\/\/\S+|\bwww\.\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|me|io|co|app|kr|jp|cn|tw|hk|sg|my|uk|au|ca|de|fr)\b(?:\/\S*)?(?!@)/gi;

// ── 숫자 ──
const COMPACT_DATE = /(?<!\d)20[2-4]\d[01]\d[0-3]\d(?!\d)/g;
/** "10.30 - 12.30", "01/20 - 01/25": 숫자 넷이 모두 시각이거나 모두 날짜일 수 있다. */
const PAIRS = /(?<![\d.:/])(\d{1,2})[.:/](\d{1,2}) ?[-‐-―~] ?(\d{1,2})[.:/](\d{1,2})(?![\d.:/])/g;
const isPair = ([, ...found]) => { const [a, b, c, d] = found.map(Number); return (a < 24 && c < 24 && b < 60 && d < 60) || (a > 0 && c > 0 && b > 0 && d > 0 && Math.max(a, b, c, d) < 32); };
const GAP = '(?:(?![.,:\\/] )[ ().\\-\\/_:,\u00b7\u2010-\u2015\u2212]){0,3}'; // "… 4567. 2 vans": 마침표나 쉼표 뒤에 띄어 쓴 숫자는 다음 말이다
const RUN = new RegExp(`\\d(?:${GAP}\\d)*`, 'g');
const digits = (words) => words.replace(/\D/g, '').length;
const YEAR = /^20[2-4]\d$/;
/** 전화번호가 틀림없는 꼴: +나 0 으로 시작하거나, 해로 볼 수 있는 토막이 없이 서너 자리씩 끊었다. */
const isPhone = (piece) => /^[+(]*(?:\+|0)/.test(piece) || piece.split(/\D+/).filter(Boolean).every((part) => part.length >= 3 && !YEAR.test(part));
const SPOKEN = [/(?:\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple|\d)\b[ ,.-]*){7,}/gi, /(?:[零〇一二三四五六七八九幺\d][ -]?){7,}|(?:[공영일이삼사오육륙칠팔구][ -]?){8,}/g];

function hideNumbers(text, today) {
  const keep = new Uint8Array(text.length);
  const mark = ({ at, end }) => keep.fill(1, at, end);
  for (const item of knownNumbers(text, today)) {
    // 편명처럼 생긴 것 바로 뒤에 숫자가 이어지면("HP 9123 4567") 번호의 앞 토막이다.
    if (item.firm || !/^[ .\-/]{0,3}\d{3}/.test(text.slice(item.end))) mark(item);
  }
  for (const found of text.matchAll(COMPACT_DATE)) mark({ at: found.index, end: found.index + found[0].length });
  for (const found of text.matchAll(PAIRS)) if (isPair(found)) mark({ at: found.index, end: found.index + found[0].length });
  const cuts = [];
  const spare = [];
  for (const run of text.matchAll(RUN)) {
    const end = run.index + run[0].length;
    for (let at = run.index; at < end; at += 1) {
      if (keep[at] || !/\d/.test(text[at])) continue;
      let to = at;
      let last = at;
      while (to < end && !keep[to]) { if (/\d/.test(text[to])) last = to; to += 1; }
      // 번호 뒤에 띄어 쓴 한두 자리("13812345678 2车")는 번호가 아니다. 프랑스처럼 두 자리씩 끊은 번호는 그대로 본다.
      const tail = /^(.*\d{3,})[ (]+\d{1,2}$/.exec(text.slice(at, last + 1));
      if (tail && digits(tail[1]) >= 7) { last = at + tail[1].length - 1; to = last + 1; }
      const piece = { at, end: last + 1, words: text.slice(at, last + 1) };
      if (digits(piece.words) >= 7) cuts.push(piece); else if (digits(piece.words) >= 3 && !YEAR.test(piece.words) && !/^\d{1,3}(?:,\d{3})+$/.test(piece.words)) spare.push(piece);
      at = to;
    }
  }
  let out = text;
  // 멀리 떼어 쓴 토막("9123 and 4567")도 모으면 번호다.
  if (spare.reduce((all, piece) => all + digits(piece.words), 0) >= 7) cuts.push(...spare.map((piece) => ({ ...piece, loose: true })));
  // 번호 바로 곁에 줄을 바꿔 적은 토막("9123 / 4567 8888")도 함께.
  else cuts.push(...spare.filter((piece) => cuts.some((cut) => piece.end > cut.at - 4 && piece.at < cut.end + 4)).map((piece) => ({ ...piece, loose: true })));
  for (const { at, end, words, loose } of cuts.sort((a, b) => b.at - a.at)) {
    const from = at - /[+(]*$/.exec(out.slice(Math.max(0, at - 3), at))[0].length;
    out = `${out.slice(0, from)}[phone]${loose || digits(words) > 15 || !isPhone(out.slice(from, at) + words) ? ' [more]' : ''}${out.slice(end)}`;
  }
  return SPOKEN.reduce((left, form) => left.replace(form, (run) => (/\[/.test(run) || digits(run) === run.replace(/[^\p{L}\p{N}]/gu, '').length ? run : '[phone] ')), out);
}

// ── 계정 ──
/** 이름표. 낱말의 한가운데("hotel" 의 tel, "airline" 의 line)는 아니고, 붙여 쓴 것("LINEID")은 맞다. */
const LABEL = "(?<![a-z])(?:phone|mobile|cell|tel|telephone|contact|whats ?-?app|wa|we ?-?chat|wx|line|kakao(?: ?-?talk)?|telegram|instagram|insta|ins|ig|facebook|messenger|fb|zalo|discord|snapchat|viber|skype|signal|twitter|tik ?tok|vx|qq|user ?-?name|handle|e-?mail|gmail|전화|휴대폰|핸드폰|연락처|카톡|카카오톡?|왓츠앱|라인|위챗|텔레그램|인스타(?:그램)?|이메일|메일|電話|携帯|連絡先|ライン|メール(?:アドレス)?|カカオ(?:トーク)?|インスタ(?:グラム)?|电话|手机|联系(?:方式|电话)|聯絡(?:方式|電話)|微信|薇信|抖音|邮箱|郵箱|小红书)";
const KIND = '(?:id|name|no\\.?|nos\\.?|number|num|details?|info|account|acct?|#|아이디|계정|번호|番号|号码|號碼|号|號|账号|帳號|アカウント)';
const TOKEN = '(?:\\[[a-z]+\\]|\\+?\\(?\\d[\\d .-]*(?:\\) ?)?[\\d .-]{4,}\\d(?!\\d)(?! ?(?:people|persons?|pax|adults?|guests?|child|kids?|bags?|suitcases?|人|名|명|位|大))|@?[A-Za-z0-9][\\w.+-]*|[^\\s,，、。;:：/()（）\\[\\]]+)';
const IS = '(?:is|are|은|는|이|가|は|が|是|为|為)';
/** "LINE: mina88", "LINEID:  mina88", "WeChat ID mina88", "my LINE is mina88". 이어 주는 말이 있으면 다음 말은 무엇이든 계정이다. */
const SAID = new RegExp(`(${LABEL}(?:[ \\t_-]*${KIND})?(?![a-z])[ \\t]*(?:[:=]|-(?=[ \\t])|(?<=${KIND}[ \\t]*)(?:${IS})?(?![a-z])|${IS}(?![a-z]))[ \\t]*(?:\\n[ \\t]*)?)(${TOKEN})`, 'giu');
/** "WhatsApp mina88", "카톡 mina88": 이어 주는 말이 없으면 숫자나 기호가 섞인 것만. */
const NEXT = new RegExp(`(${LABEL}(?![a-z])[ \\t]*\\n?[ \\t]*)(@?(?=[\\w.-]*[\\d_.@])[A-Za-z][\\w.-]{3,}|@[\\w.-]{3,})`, 'giu');
/** 이름표만 있는 줄의 다음 줄. */
const NEXT_LINE = new RegExp(`(^[ \\t]*${LABEL}(?:[ \\t_-]*${KIND})?[ \\t]*\\n[ \\t]*)([\\w.+@-]{3,})(?=[ \\t]*(?:\\n|$))`, 'gimu');
const PLAIN_WORD = '(?:please|answer|reply|book\\w*|chat|message|text|contact\\w*|talk\\w*|quote|available|back|order|arriv\\w*|reach\\w*|people|guests?|adults?|child\\w*|there|anytime|also|only|better|easier|directly|write|speak|group|friends?|you|thanks?)';
/** "mina88 on LINE", "minatrip on LINE". */
const BEFORE = new RegExp(`(?<![\\w.@\\]])(@?[A-Za-z][\\w.-]{3,})([ \\t]*(?:[(]|\\bis\\b|\\bon\\b|\\bat\\b|@|-|,)[ \\t]*(?:my )?)(${LABEL})(?![a-z])`, 'giu');
/** "加微信 minatrip", "insta minatrip": 줄이나 말의 끝에 홀로 선 것. */
const ALONE = /((?<![a-z])(?:we ?-?chat|line|facebook|tik ?tok|signal|twitter|kakao(?: ?talk)?|telegram|instagram|insta|ig|zalo|snapchat|viber|skype|qq|user ?-?name)|카톡|카카오톡?|라인|위챗|텔레그램|微信|ライン|カカオ)([ \t]+)([A-Za-z][\w.-]{3,})(?=[ \t]*(?:$|[\n,.;/)!?]|(?:please|thanks?|thank|or|and)\b))/gimu;
const AT_SIGN = /(?<![\w\]])@(?:[A-Za-z]|[ \t](?=[\w.-]*[\d_])[A-Za-z])[\w.-]{2,}/g;
/** "live:minatrip": 가린 계정에 이어 붙은 것. */
const JOINED_ON = /(\[contact\](?: \[more\])?)[:#@]([\w.-]{2,})/g;
const OR_ANOTHER = /(\[contact\](?: \[more\])?[ \t]*(?:\/|\bor\b|또는|或|か)[ \t]*)(@?[A-Za-z][\w.-]{2,})(?=[ \t]*(?:$|[\n,.)]))/gimu;
/** 이름표 없이 쓴 계정: 글자 셋 넘게 쓰고 숫자를 둘 넘게 붙인 말. 날, 층, 출구 번호는 아니다. */
const MIXED = /(?<![\w@[\]-])(?!(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|terminal|gate|exit|room|floor|flight|building|block|unit|pax|people|krw|usd|won|approx|about|from|for|until|till|date|time|total)\d)@?[a-z]{3,}[\w.]*\d{2,}\w*\b/giu;
/** "LINE (happysakura)". */
const IN_BRACKETS = new RegExp(`(${LABEL}(?:[ \\t_-]*${KIND})?[ \\t]*[(（][ \\t]*)([A-Za-z@][\\w.@-]{3,})(?=[ \\t]*[)）])`, 'giu');
/** "微信号minatrip", "加我微信minatrip", "V: minatrip": 붙여 쓴 것. */
const GLUED = /((?:微信|薇信|抖音|ライン|カカオ|카톡|카카오톡?|라인|위챗|텔레그램|인스타(?:그램)?)(?:号|號|번호|아이디|ID)?(?:是|は|은|는)?[ \t]*[:：]?[ \t]*|(?<![\p{L}\d])v[ \t]*[:：][ \t]*)(@?[A-Za-z][\w.-]{3,})/giu;
/** "Facebook: Mina Test": 가린 이름의 뒷말. */
const LAST_PART = /(\[contact\] \[more\])(?:[ \t]+\p{Lu}[\p{L}'-]+){1,2}(?=[ \t]*(?:$|[\n,.]))/gmu;
const UNDER = /(?<![\w[])(?=\w*[a-z])\w*_\w+/gi;
const sure = (value) => !/^[A-Z]{2}\d{2,4}$/.test(value) && /\d|[@_]|\w\.\w/.test(value);
const hidden = (value) => (/^\[/.test(value) || /^[+(]*\d[\d .()-]*$/.test(value) ? value : `[contact]${sure(value) && !/^\d/.test(value) ? '' : ' [more]'}`); // 숫자뿐인 것은 아래에서 전화번호로 본다. "LINE: 2kids" 는 계정이 아닐 수 있다

function hideHandles(text) {
  return text
    .replace(SAID, (_all, label, value) => `${label}${hidden(value)}`)
    .replace(IN_BRACKETS, (_all, label, value) => `${label}${hidden(value)}`)
    .replace(GLUED, (_all, label, value) => `${label}${hidden(value)}`)
    .replace(NEXT, (_all, label) => `${label}[contact]`)
    .replace(NEXT_LINE, (_all, label, value) => `${label}${hidden(value)}`)
    .replace(BEFORE, (all, value, link, label) => (!sure(value) && new RegExp(`^${PLAIN_WORD}$`, 'i').test(value) ? all : `${hidden(value)}${link}${label}`))
    .replace(ALONE, (all, label, gap, value) => (new RegExp(`^${PLAIN_WORD}$`, 'i').test(value) ? all : `${label}${gap}${hidden(value)}`))
    .replace(AT_SIGN, '[contact] [more]')
    .replace(JOINED_ON, '$1')
    .replace(OR_ANOTHER, (_all, before, value) => `${before}${hidden(value)}`)
    .replace(LAST_PART, '$1')
    .replace(UNDER, '[contact] [more]')
    .replace(MIXED, '[contact] [more]');
}

// ── 이름 ──
const NAMED = /^([ \t]*(?:(?:my |full |guest |lead |passenger |first |last |given |family |contact )?names?(?: \(.{1,20}\))?|(?:lead |main )?(?:guest|passenger|traveller|traveler)|contact person|surname|booker|이름|성함|성명|名前|氏名|お名前|姓名|名字|英文名|联系人|聯絡人|聯繫人|乘客|代表者|予約者|申込者|フリガナ|ふりがな|ローマ字)(?:[ \t]*[:=][ \t]*\n?[ \t]*|[ \t]*\n[ \t]*))([^\s\d].*)$/gimu;
const LATIN_NAME = /^(?:\[name\]|\p{L}+\/\p{L}+(?: (?:mr|ms|mrs|miss))?(?![\p{L}/])|(?:(?:mr|ms|mrs|dr)\.? )?\p{L}[\p{L}'.-]*(?: \p{L}[\p{L}'.-]*){0,2})/iu;
/** 이름 자리에 이어 쓴 말 가운데 값을 바꾸는 것. */
const NOT_NAME = /\b(?:and|also|plus|with|baby|babies|infants?|child\w*|kids?|adults?|seniors?|people|pax|persons?|total|family|group|van|cars?|bus|mini\w*|sprinter|limo\w*|suv|sedan|two|three|one|need|want|return|round\w*|trip|tours?|one-?way|hourly|half|full|days?|nights?|wait\w*|stop\w*|stroller|wheel\w*|guide|dogs?|cats?|pets?|hotel|airport|seoul|busan|incheon|gangnam|hongdae|myeong\w*|itaewon|jamsil|please|thanks?)\b/i;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const NOT_CJK_NAME = /[往復复返回包车車貸贷切待等犬狗猫貓宠寵导導游遊改兒童婴嬰全家族加人位孩歳岁歲台要还還另再泊日]|希望|子供|ども|왕복|대기|아이|아기|명$|유모차|강아지/;
/** 한 줄에 이어 쓴 말("Name: Mina Test + 1 infant", "姓名：王伟 另加一人")은 남긴다. 함께 지우면 사람이 늘거나 차가 느는 말을 아무도 못 본다. 아는 이름이 아니고 다른 말이 섞였을 수 있으면 [more]. */
function hideName(value, isOwn) {
  if (CJK.test(value)) {
    const [first] = value.match(/^[^\s,，、。;:/()+&]+/) || [''];
    const [second] = value.slice(first.length).match(/^ [^\s,，、。;:/()+&\d]{1,6}(?=$|[,，、。;:/()])/) || [''];
    const both = first + second;
    return `[name]${isOwn(both) || (!second && first.length <= 4 && !NOT_CJK_NAME.test(first)) ? '' : ' [more]'}${value.slice(both.length)}`;
  }
  const found = value.match(LATIN_NAME)?.[0] || '';
  const rest = value.slice(found.length);
  // "Name: Mina Test, Hana Test": 쉼표 뒤의 이름. 몇 사람인지 바뀔 수 있다.
  const more = /^(?:[ \t]*[,/&][ \t]*\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+){0,2})+[ \t]*$/u.test(rest);
  const clear = isOwn(found) || found === '[name]' || (found && !NOT_NAME.test(found) && (found.includes('/') || (found.split(' ').length <= 2 && found.split(' ').every((part) => /^\p{Lu}/u.test(part)))));
  return `[name]${clear && !more && !/^\d/.test(rest) ? '' : ' [more]'}${more ? '' : rest}`;
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PLACE_OR_WORD = /\b(?:airport|hotel|seoul|busan|korea|tours?|travel|trip|van|car|no|not|none|one|two|three|four|five|six|seven|eight|nine|ten|more|plus|also|and|baby|child|guests?|may|june?|april|august|sun|mon|wed|sat|fri|day|days|night|park|long|young|large|big|will|van|bus|king|main|rose|grand|lake|hill|inn|stay|price|date|time|from|the|hi|dear)\b/i;
const NAME_SHAPE = /^\p{L}[\p{L}\p{M}' .-]*$/u;
/** 보낸 사람의 이름을 알면 글 어디에 있든 가린다. 회사나 곳의 이름처럼 보이면 그대로 둔다. */
function hideKnown(text, names) {
  const shaped = names.map((name) => plain(name).trim()).filter((name) => NAME_SHAPE.test(name) && name.length < 42 && !PLACE_OR_WORD.test(name));
  return shaped.reduce((left, name) => {
    if (CJK.test(name)) return name.replace(/ /g, '').length < 2 ? left : left.replace(new RegExp([...name.replace(/ /g, '')].map(escape).join('[ \\t]?'), 'gu'), '[name]');
    const parts = name.split(/ +/);
    const whole = (own) => new RegExp(`(?<![\\p{L}])${own.map(escape).join('[ \\t]+')}(?![\\p{L}])`, 'giu');
    const full = parts.length > 1 ? left.replace(whole(parts), '[name]').replace(whole([...parts].reverse()), '[name]') : left;
    // 이름이나 성만 쓴 것. 줄에 그것뿐이면(서명) 이름이 틀림없고, 글 가운데면 곳의 이름일 수도 있다.
    return parts.filter((part) => part.length > 2).reduce((all, part) => all.replace(new RegExp(`(?<![\\p{L}])${escape(part)}(?![\\p{L}])`, 'giu'), (found, at, line) => {
      if (!/\p{Lu}/u.test(found)) return found;
      const alone = /(?:^|\n)[ \t]*$/.test(line.slice(0, at)) && /^[ \t.!,]*(?:\n|$)/.test(line.slice(at + found.length));
      return `[name]${alone ? '' : ' [more]'}`;
    }), full);
  }, text);
}
// 이름을 모르는 사람(WhatsApp)이 글에 적은 제 이름.
const SAYS_NAME = /(\b(?:my name is|my name's|i am called|i'm called)[ \t]+)(\p{L}[\p{L}'-]+(?:[ \t]+\p{Lu}[\p{L}'-]+){0,2})/gu;
const SAYS_NAME_CJK = [[/((?:我叫|名字叫|名字是|我姓))([\u3400-\u9fff]{1,4})/gu, '$1[name] [more]'], [/([^\s。、，,.!?！？\n]{2,8})(と申します|といいます|です。?(?=\n*$))/gu, null]];
const SIGNED = /((?:regards|sincerely|cheers|thanks|thank you|best|wishes|yours)[,.! \t]*\n+[ \t]*)(\p{Lu}[\p{L}'-]+(?:[ \t]+\p{Lu}[\p{L}'-]+){0,2})(?=[ \t.!]*(?:\n|$))/giu;
function hideSaid(text) {
  const [[china, as], [japan]] = SAYS_NAME_CJK;
  return text.replace(new RegExp(SAYS_NAME.source, 'giu'), (all, lead, name) => { const own = name.match(/^\p{L}[\p{L}'-]+(?:[ \t]+\p{Lu}[\p{L}'-]+){0,2}/u)?.[0] || name; return `${lead}[name]${NOT_NAME.test(own) ? ' [more]' : ''}${name.slice(own.length)}`; })
    .replace(/\b([Tt]his is|I am|I'm)([ \t]+)\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?(?=[ \t]*(?:[.,!\n]|$|from\b|and\b))/gu, '$1$2[name] [more]')
    .replace(china, as)
    .replace(japan, (all, name, end) => (/^と/.test(end) ? `[name]${end}` : all))
    .replace(SIGNED, (all, lead, name) => (/^\p{Lu}/u.test(name) ? `${lead}[name]${NOT_NAME.test(name) ? ' [more]' : ''}` : all));
}

/** 가리면서 함께 사라진 것이 있는가: 날짜, 시각, 사람, 짐의 수가 줄었거나 값을 바꾸는 말이 없어졌다. */
function lost(before, after, today) {
  const open = before.replace(/_/g, ' ').replace(/@/g, ' @ ');
  const facts = (text) => knownNumbers(text, today).filter((item) => item.firm).length;
  const signs = new Set(signsOf(after));
  return facts(open) > facts(after) || signsOf(open).some((sign) => !signs.has(sign));
}

/** @param {string} text @param {{ names?: string[], today?: string }} [known] names = 보낸 사람의 이름, today = 한국의 오늘(날짜를 알아보는 데 쓴다) */
export function hideContacts(text, { names = [], today = '2027-01-01' } = {}) {
  const flat = (name) => plain(name).replace(/[ \t]+/g, '').toLowerCase();
  const own = new Set(names.flatMap((name) => [flat(name), flat(plain(name).split(/ +/).reverse().join(' '))]).filter((name) => name.length > 1));
  const given = plain(text).replace(/\r\n?/g, '\n').replace(/(\d)\ufe0f?\u20e3/g, '$1')
    .replace(/(?<![\p{L}\p{N}_*])([_*]{1,2})(?=\S)([^\n_*]+?)(?<=\S)\1(?![\p{L}\p{N}_*])/gu, '$2') // WhatsApp 의 굵은 글씨와 기운 글씨
    .replace(/((?<![a-z])(?:whats ?-?app|phone|mobile|tel|we ?-?chat|line|kakao|telegram))(?=\+?\d{4})/gi, '$1 ');
  const words = given
    .replace(SAID_MAIL, '[email]')
    .replace(SAID_OTHER, '[email] [more]')
    .replace(LINK, (found, at, all) => (all[at - 1] === '@' ? found : '[link]'))
    .replace(/[^\s<>"'()]*@[^\s<>"'()]+\.[^\s<>"'()]+/g, '[email]')
    .replace(/[\w.+-]{2,}[ \t]*@[ \t]*[\w-]{3,}(?:[ \t]*\.[ \t]*[a-z]{2,3}\b)+/gi, '[email]')
    .replace(/[\w.+-]{2,}@[\w-]{2,}/g, '[email] [more]') // "return@6pm", "stop@Hongdae"
    .replace(NAMED, (_all, label, value) => `${label}${hideName(value, (name) => own.has(flat(name)))}`);
  const out = hideNumbers(hideHandles(hideSaid(hideKnown(words, names))), today);
  return lost(given, out, today) && !out.includes('[more]') ? `${out} [more]` : out;
}
