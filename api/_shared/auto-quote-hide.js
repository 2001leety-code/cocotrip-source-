/**
 * 견적과 상관없는 연락처를 표시([phone], [email], [name] …)로 바꾼다. 글은 우리 서버를 떠나지 않는다: 이것은 개인정보를 지키는 문이 아니라,
 * 연락처의 숫자와 이름이 "모르는 말" 로 남아 또렷한 문의까지 사람 손으로 가는 일을 줄이는 것이다.
 *
 * 틀림없는 꼴만 바꾼다. 바꾸다가 날짜, 시각, 사람, 짐의 수나 값을 바꾸는 말이 하나라도 사라지면 바꾸지 않은 글을 그대로 쓴다.
 * 그러면 모르는 말이 남아 사람이 본다. 그래서 여기에 드문 꼴을 더할 까닭이 없다.
 */
import { knownNumbers, plain, signsOf } from './auto-quote-read.js';

const LABEL = '(?:phone|mobile|cell|tel|telephone|contact|whats ?-?app|we ?-?chat|line|kakao(?: ?-?talk)?|telegram|instagram|e-?mail|電話|メール|ライン|电话|電話|手机|微信|邮箱|郵箱)(?: ?(?:id|number|no\\.?|番号|号))?';
const FORMS = [
  [/[^\s<>"'()]+@[^\s<>"'()]+\.[a-z]{2,}/gi, '[email]'],
  [/https?:\/\/\S+|\bwww\.\S+/gi, '[link]'],
  // "WhatsApp: mina88", "LINE ID mina_trip": 글자와 숫자나 밑줄이 섞인 한 마디.
  [new RegExp(`(?<=(?:^|[\\n,.;(] ?|\\bmy )${LABEL}(?: ?[:：=] ?| is | ))(?![a-z]{2}\\d{2,4}\\b)(?=\\w*[\\d_])[a-z]\\w{3,30}(?=[\\s,;)]|$)`, 'gim'), '[contact]'],
  [/(?<=(?:^|\n) ?(?:(?:my |full )?name|名前|お名前|姓名) ?[:：=] ?)\p{L}[\p{L}'-]+(?: \p{L}[\p{L}'-]+){0,2}(?= ?(?:\n|$))/giu, '[name]'],
];
/** 나라 번호(+), 0 으로 시작하는 번호, 중국 휴대폰. 두 자리씩 끊은 번호는 날짜와 시각일 수 있어 그대로 둔다. */
const PHONE = /(?<!\d)(?<!\d[:/.-])(?:\+\d{1,3}(?:[ ().-]{0,2}\d){3,9}[ ().-]{0,2}\d{3,4}(?!\d)|\(?0\d{1,2}\)?[ .-]?\d{3,4}[ .-]?\d{4}|1[3-9]\d{9})(?![\d:/])/g;
/** 이름 자리에 적힌, 값을 바꾸는 말. */
const NOT_NAME = /\b(?:and|plus|with|baby|infant|child\w*|kids?|adults?|people|family|group|van|car|bus|two|three|four|return|round|trip|tours?|hotel|airport|no|not|none)\b|[往復复返回包车車貸切待人位孩歳岁歲加]/i;

/** @param {string} text @param {string} today 한국의 오늘(날짜를 알아보는 데 쓴다) */
export function hideContacts(text, today) {
  const given = plain(text).replace(/\r\n?/g, '\n');
  const facts = (words) => JSON.stringify([knownNumbers(words, today).length, signsOf(words)]);
  // 번호의 끝이 "4 people" 이나 날짜의 숫자를 물고 있으면 바꾸지 않는다.
  const known = knownNumbers(given, today);
  const open = given.replace(PHONE, (found, at) => (known.some((item) => item.at < at + found.length && item.end > at && (item.at < at || item.end > at + found.length)) ? found : '[phone]'));
  // 꼴마다 따로 본다: 하나가 사실을 지워도 나머지는 바꾼다.
  return FORMS.reduce((left, [form, mark]) => {
    const next = left.replace(form, (found) => (mark === '[name]' && NOT_NAME.test(found) ? found : mark));
    return facts(next) === facts(left) ? next : left;
  }, open);
}
