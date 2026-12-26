/**
 * 손님 글에 사람 이름이 있을 것 같은지 본다 (메일, 견적 문의, 인스타그램의 자동 답: 이런 글은 AI 에 보내지 않고 사람이 읽는다).
 *
 * 로마자 이름은 keepFromAi 가 이미 막는다: 우리가 아는 낱말이 아니면 AI 에 가지 않는다. 한글, 한자, 가나 이름은 여느 낱말과 모양이 같아서
 * 거기서는 걸리지 않는다. 그래서 세 가지를 본다: 보낸 이의 이름이 글에 나오는지, 스스로 이름을 말하는 문장인지, 이름만 적은 듯한 짧은 줄이 있는지.
 * 헷갈리면 이름으로 본다. 틀려도 사람이 답할 뿐이다. "이름은 절대 안 간다"는 약속은 아니다(처리방침도 그렇게 말하지 않는다).
 */
const normal = value => String(value || '').normalize('NFKC').trim();
const tokensOf = value => normal(value).toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
const CJK = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** What stands after a name under a letter: "김하나 드림", "山田 拝", "王小明 敬上". */
const SIGNED = /\s*(?:드림|올림|배상|拝|より|敬上|谨上|謹上)$/u;

/** A dot between two letters makes an id or a site, also when the mailbox shows the same one: "g.park" from "G.Park". */
const DOTTED = /[\p{L}\p{M}]\.[\p{L}\p{M}]/u;
/** Letters joined by another mark with no space, "grace-park", may be an id. "G. Park" is a name, and so is "Mary-Jane" when it has its capitals and the mailbox writes it that way. */
const JOINED = /[\p{L}\p{M}]+(?:[^\p{L}\p{M}\s]+[\p{L}\p{M}]+)+/gu;
/** A name and the marks that stand in one. Any other mark ("@grace_park", "grace/park", "#grace") may be a contact, and tokensOf would drop it. */
const ONLY_A_NAME = /^[\p{L}\p{M}\s.,'’・·~-]+$/u;

/** The line holds the writer's own name (as the mailbox or the form gives it) and nothing else. */
export function isOwnName(line, name) {
  const own = tokensOf(name);
  const words = tokensOf(normal(line).replace(SIGNED, ''));
  if (!own.length || !words.length || !ONLY_A_NAME.test(normal(line)) || DOTTED.test(normal(line))) return false;
  if ((normal(line).match(JOINED) || []).some(part => (/[a-z]/.test(part) && part === part.toLowerCase()) || !normal(name).toLowerCase().split(/\s+/).includes(part.toLowerCase()))) return false;
  if (words.every(word => own.includes(word))) return true;
  const whole = words.join('');
  // "김하나" for "하나 김", and "하나" for "김하나".
  return CJK.test(whole) && whole.length >= 2 && [own.join(''), [...own].reverse().join('')].some(item => item.includes(whole));
}

const INTRODUCES = new RegExp([
  '(?:^|[\\s,.])(?:저는|전|나는|제 ?이름은)\\s*[가-힣]{2,5}\\s*(?:입니다|이?라고|이에요|예요|이고|인데)', '[가-힣]{2,5}(?:이?라고) ?(?:합니다|해요|불러)',
  '(?:私|わたし|僕|ぼく|俺)は?[^\\n。、]{1,14}(?:です|と申|といい|と言)', '(?:と申します|といいます|と言います|と申す)', '我(?:是|叫|姓|的名)|叫我|本人',
].join('|'), 'u');
/** "김하나입니다." / "안녕하세요, 김하나입니다." / "山田太郎です。" at the start of a sentence or after a comma, with the name in the first group. */
const SAYS_NAME = /(?:^|[\n.,!?。、，！？]\s*)(?:([가-힣]{2,4})(?:입니다|이에요|예요)|([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々・ ]{2,8}?)(?:です|でございます))(?=[\s.,!。、！]|$)/gu;
/** Two to ten letters of Korean, Japanese or Chinese alone on a line, with no mark and nothing that makes it a question or a topic. */
const NAME_SHAPED = /^(?=.{2,10}$)(?:[가-힣]{2,5}|[가-힣]{1,2} [가-힣]{1,3}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々・ ]{2,10})$/u;
const NOT_A_NAME = new RegExp([
  '(?:요|까|죠|습니다|합니다)$', '(?:か|です|ます|ください|下さい|[吗嗎呢么麼])$',
  '문의|질문|예약|투어|차량|버스|공항|픽업|관광|여행|안내|요금|일정|감사|안녕', '問|質|予約|ツアー|空港|送迎|観光|旅行|案内|料金|日程|車|バス|ありがと|よろしく|こんにち', '咨询|諮詢|请问|請問|预约|預約|预订|預訂|机场|機場|接送|包车|包車|旅游|旅遊|谢谢|謝謝|您好|你好',
].join('|'), 'u');

/** @param {string} text @param {string} name the writer's name, '' when we have none */
export function mayNameSomebody(text, name = '') {
  const value = normal(text);
  for (const token of tokensOf(name)) {
    if (CJK.test(token) ? token.length >= 2 && value.includes(token)
      // A Latin name that is an ordinary word too ("Will", "May") counts with its capital inside a sentence.
      : token.length >= 2 && new RegExp(`(?<=[\\p{L},] )${token[0].toUpperCase()}${token.slice(1)}(?!\\p{L})`, 'u').test(value)) return true;
  }
  return INTRODUCES.test(value) || [...value.matchAll(SAYS_NAME)].some(found => !NOT_A_NAME.test((found[1] || found[2]).trim())) || value.split('\n').map(line => line.trim().replace(/[.。]$/, '').replace(SIGNED, '').trim()).some(line => NAME_SHAPED.test(line) && !NOT_A_NAME.test(line));
}
