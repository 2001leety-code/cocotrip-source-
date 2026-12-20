// 미리 굽기(prerender)가 정적 HTML 에 박으면 안 되는 태그를 뺀다.
//
// 굽는 도구는 페이지가 다 뜬(load) 뒤의 화면을 통째로 HTML 로 저장한다. 홈 하늘 영상
// (SkyLayer)은 "다 뜬 뒤에 붙인다"는 장치가 굽는 순간 이미 켜져 있으므로,
// <video autoplay preload="auto"> 가 정적 HTML 에 박히면 손님 브라우저는 JS 보다 먼저
// 3.5MB 영상을 받는다(절약 모드·움직임 줄이기도 무시). 2026-11-23 휴대폰 측정.
//
// 표시는 data-prerender-strip 속성 하나. 손님 브라우저에서는 JS 가 제때 다시 넣는다.
// 다른 태그에 표시를 달면 빠지지 않고, 굽기 감사(audit-prerender-artifacts.mjs)가 실패시킨다.
export const PRERENDER_STRIP_ATTR = 'data-prerender-strip';

// 안에 같은 태그가 다시 들어가지 않는 태그만 받는다(비탐욕 매칭이 첫 닫는 태그에서 멈춘다).
const STRIP_TAG = /<(video|button)\b[^>]*\sdata-prerender-strip(?:=(?:""|''|"[^"]*"|'[^']*'))?(?=[\s/>])[^>]*>[\s\S]*?<\/\1\s*>/gi;

export function stripPrerenderOnlyTags(html) {
  return typeof html === 'string' ? html.replace(STRIP_TAG, '') : html;
}

// 2026-11-24: 굽기 HTML 이 어느 주소의 화면인지 <html> 에 적는다.
// 굽지 않은 주소(/mypage, /my-plans/…, /booking/manage 등)는 Vercel 이 홈 HTML(index.html)을 내려보내서
// 앱이 뜰 때까지 홈 화면이 보였다. index.html 의 짧은 스크립트가 이 표시와 주소를 비교해 다르면 본문을 숨긴다.
// 🔴 표시가 틀리면 그 굽기 화면이 앱이 뜰 때까지 안 보인다 → 굽기 감사(audit-prerender-artifacts.mjs)가 산출물마다 대조한다.
export const PRERENDER_ROUTE_ATTR = 'data-prerender-route';

/** 끝의 / 를 뗀 주소('/' 는 그대로). 스크립트(index.html)와 같은 규칙. */
export const normalizeRoutePath = (path) => String(path || '/').replace(/\/index\.html$/, '/').replace(/(.)\/+$/, '$1');

export function stampPrerenderRoute(html, route) {
  // 주소를 모르면 적지 않는다 — 표시 없음 = 숨기지 않음(안전한 쪽). 모르는 채 '/' 로 적으면 모든 굽기 화면이 숨는다.
  if (typeof html !== 'string' || typeof route !== 'string' || !route) return html;
  const value = normalizeRoutePath(route).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  return html.replace(/<html\b/i, () => `<html ${PRERENDER_ROUTE_ATTR}="${value}"`);
}

// 2026-12-20: 사진 위에 머리말이 얹히는 쪽(크림 새 디자인)은 그 표시를 굽기 HTML 에도 적는다. 없으면 앱이 뜰 때까지
// 머리말이 크림색이었다가 투명하게 바뀌고, 홈에서는 대화 단추가 나왔다 사라진다. 앱의 첫 커밋이 떼고(src/main.tsx RevealRoot)
// 그 뒤로는 화면이 스스로 붙인다(useHeadMarks.ts · HeroFilm.tsx). 스위치가 꺼진 화면에는 두 이름이 없어 아무 일도 없다.
//
// 앱이 뜨기 전에 손님이 내리거나, 쪽 가운데에서 새로 고치면 흰 글자가 크림 바탕에 놓인다(느린 4G 에서 1.5~2초).
// 그래서 표시를 붙인 HTML 에만 짧은 스크립트를 같이 넣는다: 화면과 같은 기준(머리 높이 64px)으로 붙였다 뗀다.
// 앱이 화면을 바꿔 그리면 잰 요소가 사라지므로 거기서 그만둔다. 다른 주소의 HTML 이면 index.html 이 이미 표시를 뗐다.
const HERO_MARKS_SCRIPT = `<script>(function () {
  var root = document.documentElement, top = document.querySelector('.v3-hero__top, .ph-mark'), hero = document.querySelector('.v3-hero');
  if (!top || !root.hasAttribute('data-hero-top')) return;
  function under(el) { return el.getBoundingClientRect().bottom > 64; }
  function update() {
    if (!top.isConnected) return removeEventListener('scroll', update);
    var onTop = under(top), inView = hero && under(hero);
    window.__heroScrolled = !onTop; // the app asks for it once (useHeadMarks.ts)
    root.toggleAttribute('data-hero-top', onTop);
    if (hero) root.toggleAttribute('data-hero-inview', inView);
  }
  addEventListener('scroll', update, { passive: true });
  update();
})()</script>`;

export function stampHeroMarks(html) {
  if (typeof html !== 'string') return html;
  const has = (name) => new RegExp(`\\sclass="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"`).test(html);
  // ph-mark 만 있고 page-head 가 없는 쪽 = 투어 상세(어두운 띠를 스스로 만든다, HeadMark.tsx).
  const photo = has('page-head--overlay') || (has('ph-mark') && !has('page-head'));
  const marks = has('v3-hero') ? ' data-hero-top="" data-hero-inview=""' : photo ? ' data-hero-top=""' : '';
  return marks ? html.replace(/<html\b/i, () => `<html${marks}`).replace(/<\/body>/i, () => `${HERO_MARKS_SCRIPT}</body>`) : html;
}
