// 2026-12-14 (web-10-12): 텔레그램 빠른 예약(/quick_book) 글에서 전화번호를 로컬에서 뽑고 지운 글만 AI(Gemini)로 보낸다.
//   AI 는 이름·장소·날짜·편명을 칸으로 나누는 일만 한다 — 전화번호는 그 일에 필요 없다.
//   운영자는 확인 화면(👤 이름 전화)을 보고 [확인]을 누르므로, 뽑은 값이 틀리면 거기서 보인다.
//   (검토 2026-12-14 세 번: 넣은 글은 모두 시험 web-10-12-pii-retry-recon 1절에 있다.)
//
// 약속(이것만 지킨다 — 넓은 자유 글에서 완벽한 전화 찾기는 없다):
//   1. 전화가 아닌 값(날짜·시각·인원·금액·편명·예약번호 CT-…·주소 번지)은 지우거나 바꾸지 않는다.
//   2. 라벨 붙은 번호(연락처:·전화:·HP:·Phone:·Tel:·WhatsApp: …)와 흔한 꼴(아래)은 숫자가 AI 로 안 간다.
//      손님 연락처는 라벨 붙은 번호가 먼저다(호텔 번호가 뒤에 있어도).
//   3. 번호 뒤에 단위 없는 숫자가 붙어 모호하면: 라벨 붙은 번호는 15자리까지 전화로 본다(개인정보 쪽 — 확인 화면에서 보인다),
//      라벨 없는 국제번호는 나라별 길이까지만, 넘는 묶음은 글에 남는다.
//   한계(알고 둠): 라벨 없는 8자리 맨 숫자(91234567 — 날짜 20261220 과 구별 불가)·드문 묶음 꼴은 AI 로 갈 수 있다.

// 번호 다음 묶음이 전화의 일부가 아닌 표시: 시각(18:00)·날짜(2026-07-08 · 12/25)·금액(350,000)·숫자에 붙은 단위(10명 · 7월 · 2名)·
//   영어 단위(2 pax · 10 adults · 10 AM · 25 Dec). 한글 단위는 숫자에 붙은 것만 본다 — "명동" 같은 곳 이름은 아니다.
const NOT_PHONE_NEXT = /^(?:\d|[:,./-]\d|명|인|월|일|시|분|박|원|만|천|년|세|대|개|번|층|호|名|人|日|時|月|[ \t](?:명|인|박|원|분|시)(?![가-힣])|[ \t]?(?:pax|ppl|people|persons?|adults?|kids?|children|am|pm|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b)/i;
// 숫자 앞 경계: 영문자·숫자 바로 뒤, 또는 "CT-" "20261214-" 처럼 영문자·숫자+구분자 뒤는 번호 시작이 아니다(예약번호 보호).
//   시각 "18:00 138…"·금액 "1,000" 뒤도 아니고, 편명 "KE 085"(영문 두 글자+빈칸 뒤)도 아니다. "Tom/010…"·"M.010…" 의 / . 뒤는 번호 시작이다.
const START = String.raw`(?<![\dA-Za-z])(?<![\dA-Za-z][-:,])(?<!(?:^|[^A-Za-z])[A-Z][A-Z0-9] )`;
// 번호 덩어리: 묶음(괄호 가능)을 한 글자 구분자(공백 . -)로 잇는다. 줄바꿈은 넘지 않는다.
const RUN = String.raw`\(?\+?\d+\)?\d*(?:(?:[ .-]|(?=\())\(?\d+\)?\d*)*`;
// 국가번호 → 국내 번호 최대 자릿수(국가번호·(0) 빼고). 없는 나라는 12.
const NAT_MAX = {
  1: 10, 7: 10, 20: 10, 27: 9, 30: 10, 31: 9, 32: 9, 33: 9, 34: 9, 36: 9, 39: 11, 41: 9, 43: 13, 44: 10, 45: 8, 46: 9, 47: 8,
  48: 9, 49: 11, 51: 9, 52: 11, 54: 11, 55: 11, 56: 9, 57: 10, 60: 10, 61: 9, 62: 12, 63: 10, 64: 10, 65: 8, 66: 9,
  81: 10, 82: 10, 84: 10, 86: 11, 90: 10, 91: 10, 92: 10, 94: 9, 95: 10, 98: 10, 351: 9, 353: 9, 358: 10, 380: 9, 420: 9,
  852: 8, 853: 8, 855: 9, 856: 10, 880: 10, 886: 9, 966: 9, 971: 9, 972: 9, 974: 8,
};
const LABEL = new RegExp(
  String.raw`((?<![A-Za-z])(?:연락처|연락번호|전화번호|전화|휴대폰번호|휴대폰|휴대전화|핸드폰번호|핸드폰|HP|telephone|phone(?: number| no\.?)?|tel|mobile|cell|contact(?: number| no\.?)?|whats ?app)[ \t]*[:：.][ \t]*)(${RUN})`,
  'gi',
);
const INTL = new RegExp(START + String.raw`\(?\+\d+\)?\d*(?:(?:[ .-]|(?=\())\(?\d+\)?\d*)*`, 'g');
// 꼴(라벨·국제번호 다음에 돈다, 앞뒤는 영문자·숫자가 아니어야):
const PHONE_PATTERNS = [
  /01[016789][ .-]?\d{3,4}[ .-]?\d{4}/, //            한국 휴대폰 010-1234-5678 · 010 1234-5678
  /\(\d{2,4}\)[ .-]?\d{3,4}[ .-]?\d{4}/, //            괄호 지역번호 (02) 123-4567 · (415) 555-0123
  /0\d{1,3}([ .-]?)\d{3,4}\1\d{4}/, //                0 시작 국내 02-123-4567 (두 구분자 같아야 — "0900-1800 2026" 은 아님)
  /0\d{3}([ .-])\d{3}\1\d{3}/, //                     0 시작 4-3-3 0412 345 678
  /0\d{4}[ .-]?\d{6}/, //                             0 시작 5-6 07700 900123
  /\d{3}([ .-])\d{3,4}\1\d{4}/, //                    3-3-4 / 3-4-4 555-123-4567 · 138 1234 5678
  /\d{10,15}/, //                                     숫자만 10~15자리 01012345678
].map((re) => new RegExp(START + re.source + String.raw`(?![\dA-Za-z])`, 'g'));
// 날짜 꼴 낱말(2026-12-20 · 2026.12.20 · 12-20-2026 · 12/25 · 7-8) — 전화 묶음으로 안 본다.
const DATE = /^(?:(?:19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./](?:(?:19|20)\d{2}|\d{2})|\d{1,2}[-./]\d{1,2})$/;
const digitCount = (s) => (s.match(/\d/g) || []).length;

// 덩어리(run)의 앞에서부터 전화로 볼 글자 수. 공백으로 나눈 낱말 단위로 붙인다(010-1234-5678 같은 낱말은 통째로).
//   다음 낱말이 날짜 꼴이거나, 뒤에 단위·시각이 붙거나, 나라별 길이를 넘으면 멈춘다. 0 = 전화 아님.
function phoneLength(run, after, labelled) {
  const words = [...run.matchAll(/\S+/g)];
  // 국가번호 없는 번호: 라벨이 붙었으면 운영자가 전화라고 한 것 — 국제 최대 15자리까지 통째로(0151 2345 6789 · 001 82 10 …),
  //   라벨 없으면 한국·중국 휴대폰(11)까지.
  let max = labelled ? 15 : 11;
  let ccLen = 0;
  if (words[0][0].includes('+')) {
    const d = words[0][0].replace(/\D/g, '');
    const cc = [1, 2, 3].map((n) => d.slice(0, n)).find((c) => NAT_MAX[c]);
    ccLen = cc ? cc.length : 0;
    max = cc ? ccLen + NAT_MAX[cc] : 15;
    // 국가번호 바로 뒤 국내 0(+82-010 · +44 (0)20 · +886 0912)은 길이에 안 센다.
    const trunk = d.length > ccLen ? d[ccLen] === '0' : words[1] && /^\(?0/.test(words[1][0]);
    if (cc && trunk) max += 1;
  }
  let digits = 0;
  let end = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i][0];
    const wEnd = words[i].index + w.length;
    const n = digitCount(w);
    // 뒤에 단위·시각·날짜가 붙은 낱말은 전화가 아니다 — 단, 그 낱말이 인원·날·시·금액 앞자리 꼴(1~3자리)이거나 연도(19xx/20xx + 날짜 구분자)일 때만,
    //   그리고 이미 전화 길이(8)가 됐을 때만. "010 1234 5678/2명"·"+86 138 1234 5678 Dec 20" 의 끝 묶음은 전화다.
    const tail = run.slice(wEnd) + after;
    const countLike = n <= 3 || /^(?:19|20)\d{2}$/.test(w) && /^[-./]\d/.test(tail);
    if (i > 0 && (digits + n > max || DATE.test(w) || (digits >= 8 && countLike && NOT_PHONE_NEXT.test(tail)))) break;
    digits += n;
    end = wEnd;
  }
  if (digits < (ccLen ? 8 : 7) || DATE.test(run.slice(0, end))) return 0;
  return end;
}

/**
 * @param {string} rawText 운영자가 붙여 넣은 글
 * @returns {{ text: string, phone: string }} text = 전화번호를 지운 글(AI 로 보냄), phone = 손님 연락처(라벨 붙은 것 먼저, 없으면 '')
 */
export function splitQuickBookPhone(rawText) {
  let phone = '';
  // 메신저에서 붙여 넣은 특수 공백(줄바꿈 없는 공백 등)·전각 숫자·전각 쌍점은 보통 글자로(NFKC) — 번호 묶음이 끊기지 않게.
  let text = String(rawText || '').normalize('NFKC').replace(/[ \t]{2,}/g, ' ');
  // 라벨 붙은 번호가 먼저(손님 연락처) — 그다음 국제번호, 그다음 흔한 꼴.
  text = text.replace(LABEL, (m, label, run, offset, str) => {
    const len = phoneLength(run, str.slice(offset + m.length), true);
    if (!len) return m;
    // 호텔·기사·가이드·회사 줄의 번호는 지우기만 하고 손님 연락처로 고르지 않는다.
    const line = str.slice(str.lastIndexOf('\n', offset) + 1, offset) + label;
    if (!phone && !/호텔|hotel|숙소|기사|driver|가이드|guide|회사|office/i.test(line)) phone = run.slice(0, len);
    return label + run.slice(len);
  });
  text = text.replace(INTL, (m, offset, str) => {
    const len = phoneLength(m, str.slice(offset + m.length));
    if (!len) return m;
    if (!phone) phone = m.slice(0, len);
    return m.slice(len);
  });
  for (const re of PHONE_PATTERNS) {
    text = text.replace(re, (m) => {
      const n = digitCount(m);
      if (n < 8 || n > 15) return m;
      if (!phone) phone = m.trim();
      return '';
    });
  }
  return { text, phone };
}
