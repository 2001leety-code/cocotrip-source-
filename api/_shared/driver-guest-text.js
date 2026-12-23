/**
 * 손님이 직접 적은 칸에서 기사님께 보여도 되는 것만 남긴다 (2026-12-23, Astra 다섯 번째 검토 뒤 다시 짬).
 *
 * 손님이 낸 금액은 기사님께 보이면 안 된다. 돈의 꼴을 찾아 지우는 방법도, 주소로 읽히는 숫자만 남기는 방법도 빈틈이 나왔다("을지로 92").
 * 그래서 글에서 **숫자를 하나도 내보내지 않는다**. 기사님이 보는 숫자는 숫자 칸(날짜·시간·인원·짐·터미널·편명·전화번호)에서만 나온다.
 *   - 장소·이름(words): 숫자 자리는 '…'. 말로 적은 금액이 있으면 칸을 비운다.
 *   - 메신저 아이디(messengerId): 숫자가 없는 아이디, 또는 전화번호.
 *   - 전화번호(phoneText): 나라마다 정해진 자릿수와 딱 맞을 때만. 자릿수가 정해지지 않은 나라는 예약창이 저장하는 꼴("+49 15123456789")로 붙여 적었을 때만.
 * 가린 것은 '운영자에게 확인'으로 나간다.
 */
import { dispatchArea } from './dispatch-area.js';
import { customerDropoffLabel } from './place-labels.js';

// 숫자 하나와 거기 붙은 것까지: 123,000 · 12만3천 · １２ · 92.00
const NUMBER = /\p{N}(?:[\p{N}만천백억万萬千百億k]|[.,'’\s-](?=\p{N}))*/giu;
const SPELLED = new RegExp([
  // 말로 적은 큰 수: 구만 이천 · 십이만 · 구백이십 · 구이공공. "순천만"·"중구 만리재로"·"경기 이천"·"왕십리"는 수가 아니다.
  '(?<![가-힣])[일이삼사오육륙칠팔구십백천]+\\s?[만억](?!갈비|대장경|리)', '(?<![가-힣])[이삼사오육륙칠팔구][십백][일이삼사오육륙칠팔구]', '(?<![가-힣])[십백][이삼사오육륙칠팔구]십', '[일이삼사오육륙칠팔구공영십백천]{4,}',
  '[일이삼사오육륙칠팔구십백천만억]\\s*(?:원(?![가-힣])|원(?:에|을|은|으로|이에요|입니다|정|씩)|불(?![가-힣])|불(?:에|을|로|이에요|입니다)|달러|유로|엔(?![가-힣])|위안)',
  '[이삼사오육륙칠팔구]십[일이삼사오육륙칠팔구](?![가-힣])', '[〇零一二三四五六七八九十百千万萬億壹贰叁肆伍陆柒捌玖拾佰仟]{2,}',
  '(?<![a-z])(?:eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|d[oó]lar(?:es|y)?|dollars?|bucks|euros?)(?![a-z])',
  '(?<![a-z])(?:(?:zero|one|two|three|four|five|six|seven|eight|nine)[\\s-]+){1,}(?:zero|one|two|three|four|five|six|seven|eight|nine)(?![a-z])',
].join('|'), 'i');

/** 장소·이름에서 글자만. 가린 것이 없으면 적힌 그대로다. */
export function words(text) {
  const typed = typeof text === 'string' ? text.normalize('NFKC') : '';
  const shown = typed.replace(NUMBER, '…');
  if (SPELLED.test(shown)) return '';
  if (shown === typed) return typed;
  return /\p{L}/u.test(shown) ? shown.replace(/…(?:[\s-]*…)+/g, '…') : '';
}
/** 장소 칸. 저장 코드(seoul-central)는 닫힌 목록이라 그대로 두고, 공항 터미널은 지역 표의 글자("인천국제공항 1터미널")로 바꾼다. */
export function placeWords(value) {
  const typed = typeof value === 'string' ? value.trim() : '';
  if (customerDropoffLabel(typed, 'ko') !== typed) return typed;
  const area = dispatchArea(typed);
  return /터미널$/.test(area) ? area : words(typed);
}

/** 메신저 아이디. 숫자가 든 아이디는 금액과 가릴 수 없어 보이지 않는다(전화번호만 예외). */
export function messengerId(booking, value) {
  const id = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
  if (id && phoneText(booking, id) === id) return id;
  return /^(?=.*[a-z])[a-z_.@-]{2,40}$/i.test(id) && words(id) === id ? id : '';
}

// 나라 번호 → 그 뒤에 오는 번호의 꼴. 자릿수가 하나로 정해진 나라만 있다.
const NATIONAL = {
  1: /^[2-9]\d{9}$/, 7: /^\d{10}$/, 20: /^1\d{9}$/, 27: /^\d{9}$/, 31: /^\d{9}$/, 32: /^4\d{8}$/, 33: /^\d{9}$/, 34: /^\d{9}$/, 39: /^3\d{9}$/, 41: /^\d{9}$/, 44: /^\d{10}$/, 45: /^\d{8}$/, 46: /^7\d{8}$/, 47: /^\d{8}$/, 48: /^\d{9}$/,
  52: /^\d{10}$/, 55: /^\d{2}9\d{8}$/, 60: /^(?:1[02-46-9]\d{7}|1[15]\d{8})$/, 61: /^\d{9}$/, 63: /^9\d{9}$/, 65: /^\d{8}$/, 66: /^[689]\d{8}$/, 81: /^(?:[789]0\d{8}|[1-6]\d{8}|[789][1-9]\d{7})$/,
  84: /^[35789]\d{8}$/, 86: /^1\d{10}$/, 90: /^5\d{9}$/, 91: /^[6-9]\d{9}$/, 852: /^\d{8}$/, 853: /^\d{8}$/, 880: /^1\d{9}$/, 886: /^9\d{8}$/, 966: /^5\d{8}$/, 971: /^5\d{8}$/, 972: /^5\d{8}$/, 974: /^\d{8}$/, 976: /^\d{8}$/, 977: /^9\d{9}$/,
};
const KR_MOBILE = /(?<!\d|\+[\d ()-]*)(?:\+?82[ -]?(?:\(0\)|0)?|0)1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/;
const KR_LANDLINE = /^(?:\+?82[ -]?(?:\(0\)|0)?|0|\(0)(?:2|[3-6]\d)\)?[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/;
const PHONE_SHAPE = /^(?:\+|00)? ?\(?\d[\d ().-]{6,22}\d$/;

/** 이 예약의 금액을 숫자만으로 적은 꼴: 92.00 → 92, 9200 */
const amountDigits = (booking) => Object.entries(booking)
  .filter(([key, value]) => /amount|price|paid|total|deposit|balance|krw|usd/i.test(key) && Number(value) > 0)
  .flatMap(([, value]) => { const n = Number(value); return [String(n).replace('.', ''), n.toFixed(2).replace('.', ''), String(Math.round(n))]; });

/**
 * 전화번호 하나. 뒤에 다른 말이 붙었으면 그 앞까지만 보고, 자릿수가 그 나라 번호와 다르면 ''.
 * 전화 걸기 단추도 이 값으로 만든다. 번호인지 금액이 붙은 것인지 가릴 수 없으면 보이지 않고 운영자에게 묻게 한다.
 */
export function phoneText(booking, value) {
  const typed = (typeof value === 'string' ? value.normalize('NFKC').trim() : '').replace(/\p{Pd}/gu, '-')
    .replace(/^(?:whatsapp|kakao(?:talk)?|line|wechat|tel|phone|mobile|전화|연락처)\s*[:.]?\s*(?=[+(\d])/i, '').replace(/^\((\+\d{1,3})\)/, '$1');
  // 국내 번호는 끊어 적는 꼴이 정해져 있다. 뒤에 "2명"이 붙어 있어도 번호까지만 읽는다.
  const kr = KR_MOBILE.exec(typed) || KR_LANDLINE.exec(typed);
  if (kr) return kr[0];
  const [first, ...rest] = typed.split(/\s*[/|,;~]\s*|\s+(?=\([^\d]|[^\d\s().+-])/); // "번호 / 다른 말", "번호 (WhatsApp)"
  if (!PHONE_SHAPE.test(first)) return '';
  const digits = first.replace(/\(0\)/, '').replace(/\D/g, '').replace(/^00/, '');
  const abroad = /^(?:\+|00)/.test(first);
  const code = abroad ? [3, 2, 1].map((n) => digits.slice(0, n)).find((c) => NATIONAL[c]) : '';
  if (code) return NATIONAL[code].test(digits.slice(code.length).replace(/^0/, '')) ? first : ''; // +60 019… 처럼 0 을 남겨 적기도 한다
  // 자릿수가 여러 가지인 나라(독일·인도네시아…)나 나라 번호가 없는 번호는 띄어 적은 끝이 금액일 수 있다 → 붙여 적거나 '-'로만 이은 것만
  if (rest.length || !(abroad ? /^(?:\+|00)\d{1,3} ?(?:\d{7,12}|\d{2,4}(?:-\d{3,4}){2})$/ : /^0?[1-9]\d{7,10}$/).test(first)) return '';
  return amountDigits(booking).some((n) => digits.endsWith(n) || digits.startsWith(n)) ? '' : first;
}
