// 2026-12-14 (web-10-12): 텔레그램 빠른 예약(/quick_book) 글에서 전화번호를 로컬에서 뽑고 지운 글만 AI(Gemini)로 보낸다.
//   AI 는 이름·장소·날짜·편명을 칸으로 나누는 일만 한다 — 전화번호는 그 일에 필요 없다.
//   운영자는 확인 화면(👤 이름 전화)을 보고 [확인]을 누르므로, 뽑은 값이 틀리면 거기서 보인다.
//   더 많이 지우는 쪽으로 기운다: 숫자만 10~15자리가 붙은 덩어리는 전화로 본다(그 자리가 날짜였다면 "날짜 누락"으로 다시 받는다).

// 라벨 줄: "연락처: 010-…" 꼴. 값은 줄 끝까지. 숫자가 7개 미만이면(양식 빈칸 "010-") 빈 값.
const LABEL_LINE = /^([ \t]*(?:연락처|전화번호|전화|휴대폰|핸드폰|phone|tel|mobile|whats ?app)[ \t]*[:：])([^\n]*)$/gim;
// 꼴(줄바꿈은 넘지 않는다, 앞뒤 숫자·글자 경계, 국내·3-3/4-4 는 두 구분자가 같아야 — "0900-1800 2026" 같은 시간·연도는 안 잡는다):
//   +국가번호  — +82 10-1234-5678 · +1 555 123 4567 · +44 20 7946 0958
//   0 시작 국내 — 010-1234-5678 · 02-123-4567 · 090 1234 5678
//   구분자 있는 3-3/4-4 — 555-123-4567 · 138 1234 5678
//   숫자만 10~15자리 — 01012345678 · 13812345678
const PHONE_PATTERNS = [
  /(?<![\w+])\+\d{1,3}[ .-]?\(?\d{1,4}\)?(?:[ .-]?\d{2,5}){1,4}(?!\d)/g,
  /(?<![\dA-Za-z.:/-])\(?0\d{1,3}\)?([ .-]?)\d{3,4}\1\d{4}(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z.:/-])\d{3}([ .-])\d{3,4}\1\d{4}(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z])\d{10,15}(?![\dA-Za-z])/g,
];
const digitCount = (s) => (s.match(/\d/g) || []).length;

/**
 * @param {string} rawText 운영자가 붙여 넣은 글
 * @returns {{ text: string, phone: string }} text = 전화번호를 지운 글(AI 로 보냄), phone = 처음 찾은 번호(없으면 '')
 */
export function splitQuickBookPhone(rawText) {
  let phone = '';
  let text = String(rawText || '').replace(LABEL_LINE, (_m, label, value) => {
    const v = value.trim();
    if (!phone && digitCount(v) >= 7) phone = v;
    return label;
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
