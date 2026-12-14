// 2026-12-14 (web-10-12): 텔레그램 빠른 예약(/quick_book) 글에서 전화번호를 로컬에서 뽑고 지운 글만 AI(Gemini)로 보낸다.
//   AI 는 이름·장소·날짜·편명을 칸으로 나누는 일만 한다 — 전화번호는 그 일에 필요 없다.
//   운영자는 확인 화면(👤 이름 전화)을 보고 [확인]을 누르므로, 뽑은 값이 틀리면 거기서 보인다.
//   더 많이 지우는 쪽으로 기운다: 숫자만 10~15자리가 붙은 덩어리는 전화로 본다(그 자리가 날짜였다면 "날짜 누락"으로 다시 받는다).
//   (검토 2026-12-14: 줄 중간 라벨·"HP:"·"/" 뒤 번호·구분자 섞임·국제번호 뒤 날짜/시각/인원 — 시험 web-10-12-pii-retry-recon 에 그대로 있다.)

// 번호 뒤에 오는 숫자 묶음이 전화의 일부가 아닌 표시: 시각(18:00)·날짜(2026-07-08 · 2026.07.08 · 12/25)·금액(350,000)·
//   숫자에 붙은 단위(10명 · 3인 · 7월 · 8일 · 18시 · 2박 …)·인원(2 pax). 한글 단위는 숫자에 붙은 것만 본다 — "명동"·"인천공항" 같은 곳 이름은 아니다.
const NOT_NEXT = String.raw`(?!\d)(?![:,./-]\d)(?!명|인|월|일|시|분|박|원|년|세|대|개|번|층|호)(?!\s?(?:pax|ppl|people|persons?|am|pm)\b)`;
// 라벨: "연락처: 1234 5678" 꼴(줄 어디든, 라벨 앞은 영문자가 아니어야 — "Hotel:" 의 tel 은 아님). 꼴 규칙이 먼저 돌고,
//   라벨은 그 뒤에 남은 번호 덩어리(숫자 묶음 2~4개, 숫자 7~15개, 날짜 꼴 아님)만 지운다 — 같은 줄의 날짜·메모·주소는 남긴다.
const LABEL = new RegExp(
  String.raw`((?<![A-Za-z])(?:연락처|연락번호|전화번호|전화|휴대폰번호|휴대폰|휴대전화|핸드폰번호|핸드폰|HP|phone|tel|mobile|whats ?app)[ \t]*[:：][ \t]*)` +
  String.raw`(\(?\d{2,5}\)?(?:[ .-]\d{2,5}${NOT_NEXT}){1,3})(?![\dA-Za-z])`,
  'gi',
);
// 꼴(줄바꿈은 넘지 않는다, 앞은 숫자·영문자가 아니고 뒤는 숫자·영문자가 아니어야):
//   +국가번호   — +82 10-1234-5678 · +1 (415) 555-0123 · +44 20 7946 0958 (뒤 묶음은 같은 구분자로 최대 2개)
//   한국 휴대폰 — 010-1234-5678 · 010 1234-5678 (구분자 섞여도)
//   괄호 지역번호 — (02) 123-4567 · (415) 555-0123
//   0 시작 국내 — 02-123-4567 · 090 1234 5678 (두 구분자가 같아야 — "0900-1800 2026" 같은 시간·연도는 안 잡는다)
//   구분자 있는 3-3/4-4 — 555-123-4567 · 138 1234 5678 (두 구분자가 같아야)
//   숫자만 10~15자리 — 01012345678 · 13812345678
const PHONE_PATTERNS = [
  new RegExp(String.raw`(?<![\w+])\+\d{1,3}[ .-]?\(?\d{1,4}\)?[ .-]?\d{2,10}(?:([ .-])\d{2,5}${NOT_NEXT}(?:\1\d{2,5}${NOT_NEXT})?)?(?!\d)`, 'g'),
  /(?<![\dA-Za-z])01[016789][ .-]?\d{3,4}[ .-]?\d{4}(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z])\(\d{2,4}\)[ .-]?\d{3,4}[ .-]?\d{4}(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z])0\d{1,3}([ .-]?)\d{3,4}\1\d{4}(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z])\d{3}([ .-])\d{3,4}\1\d{4}(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z])\d{10,15}(?![\dA-Za-z])/g,
];
const digitCount = (s) => (s.match(/\d/g) || []).length;
// 날짜 꼴(2026-12-20 · 2026.12.20 · 12-20-2026) — 라벨 뒤에 남아도 전화로 안 본다.
const DATE = /(?:^|\D)(?:(?:19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./](?:19|20)\d{2})(?:\D|$)/;

/**
 * @param {string} rawText 운영자가 붙여 넣은 글
 * @returns {{ text: string, phone: string }} text = 전화번호를 지운 글(AI 로 보냄), phone = 처음 찾은 번호(없으면 '')
 */
export function splitQuickBookPhone(rawText) {
  let phone = '';
  let text = String(rawText || '');
  for (const re of PHONE_PATTERNS) {
    text = text.replace(re, (m) => {
      // 숫자가 15개를 넘으면(뒤에 붙은 시각·번호까지 먹음) 끝 묶음을 하나씩 떼어 글로 돌려준다.
      let keep = m;
      let rest = '';
      while (digitCount(keep) > 15) {
        const g = /[ .-]\(?\d+\)?$/.exec(keep);
        if (!g) break;
        rest = keep.slice(g.index) + rest;
        keep = keep.slice(0, g.index);
      }
      const n = digitCount(keep);
      if (n < 8 || n > 15) return m;
      if (!phone) phone = keep.trim();
      return rest;
    });
  }
  text = text.replace(LABEL, (m, label, value) => {
    const n = digitCount(value);
    if (n < 7 || n > 15 || DATE.test(value)) return m;
    if (!phone) phone = value.trim();
    return label.trimEnd();
  });
  return { text, phone };
}
