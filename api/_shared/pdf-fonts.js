// PDF 글꼴 — 바우처(_generate-voucher.js)와 일정표(pdf/generate.js)가 같이 쓴다 (2026-12-15).
// 서버 Chromium(@sparticuz/chromium)에는 Open Sans 만 들어 있다. 한·중·일 글자는 저장소 fonts/ 의 Noto Sans KR·JP·SC 로 그린다 —
// vercel.json 의 includeFiles 가 PDF 를 만드는 함수마다 /var/task/fonts 에 싣고, @sparticuz/chromium 의 fonts.conf 가 그 폴더를 시스템 글꼴 자리로 읽는다.
// @font-face 는 쓰지 않는다: setContent 화면은 file:// 을 못 열고, 같은 이름의 @font-face 가 시스템 글꼴을 가린다.
// 이 파일에 닿는 끝점을 새로 만들면 vercel.json 에도 fonts 를 넣는다(tests/unit/voucher-cjk-fonts-20261215.test.ts 가 잠금).
const CJK_FONTS = { ko: "'Noto Sans KR'", ja: "'Noto Sans JP'", zh: "'Noto Sans SC'" };

/** 아는 언어(ko·ja·zh)만 그대로 — 그 밖(en·없음·이상한 값)은 영어. */
export function pdfLang(language) {
  return typeof language === 'string' && Object.hasOwn(CJK_FONTS, language) ? language : 'en';
}

/** CSS font-family 값. 손님 언어의 글꼴이 맨 앞(같은 한자도 나라마다 모양이 다르다), 나머지는 빠진 글자를 채운다. */
export function pdfFontFamily(language) {
  return [...new Set([CJK_FONTS[pdfLang(language)] || CJK_FONTS.ko, ...Object.values(CJK_FONTS)]), 'sans-serif'].join(', ');
}
