import { needsApp } from './keepStaticPage';

/**
 * 기본 스타일 파일을 다 받을 때까지 기다린다 (2026-11-24).
 *
 * 굽기 HTML 은 첫 화면 스타일만 품고, 기본 스타일 파일을 막지 않고 받는다(scripts/lib/critical-css.mjs).
 * 앱이 그 파일보다 먼저 화면을 그리면, 굽기 HTML 에 없던 요소(쿠키 배너·채팅 단추 등)가 모양 없이 떴다가 밀린다.
 * 보통은 스타일 파일(45KB)이 자바스크립트보다 먼저 온다.
 * 자바스크립트만 캐시에 있는 경우(스타일만 바꾼 배포 직후 재방문)를 위해 앱이 여기서 기다린다.
 *
 * - 대상 = beasties 가 바꾼 `<link rel="preload" as="style" onload>` 중 아직 preload 인 것.
 *   굽기 HTML 이 아니면(개발·굽는 중) 없다 → 바로 끝.
 * - 받음 = load(onload 가 rel 을 stylesheet 로 바꾼다. 받은 바이트는 이미 메모리에 있다) 또는 error.
 * - 상한 시간이 지나면 아직 preload 인 링크를 stylesheet 로 직접 바꾸고 그린다.
 *   preload 를 안 따르는 브라우저·설정에서도 기본 스타일은 결국 붙는다. 화면을 영영 막지 않는다.
 * - 링크 하나는 한 번만 센다(load 뒤에 error 가 또 와도 다른 링크를 안 기다리고 끝내지 않게).
 */
export function whenFullCssLoaded(doc: Document = document, maxWaitMs = 4000): Promise<void> {
  const pending = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="style"][onload]'));
  if (pending.length === 0) return Promise.resolve();

  return new Promise((resolve) => {
    const settled = new Set<HTMLLinkElement>();
    const timer = setTimeout(() => {
      for (const link of pending) if (link.rel === 'preload') link.rel = 'stylesheet';
      resolve();
    }, maxWaitMs);
    const settle = (link: HTMLLinkElement) => {
      settled.add(link);
      if (settled.size < pending.length) return;
      clearTimeout(timer);
      resolve();
    };
    for (const link of pending) {
      link.addEventListener('load', () => settle(link), { once: true });
      link.addEventListener('error', () => settle(link), { once: true });
    }
  });
}

/**
 * 굽기 화면을 걷기 전에 그 쪽의 코드까지 받는다 (2026-12-20, 새 디자인에서만 부른다).
 * 쪽마다 코드가 따로라, 앱이 먼저 그리면 다 나와 있던 화면이 회색 자리표시로 바뀌었다가 다시 나온다(느린 4G 에서 1~2초).
 * 굽기 HTML 이 적어 둔 파일(modulepreload)과 이 주소의 쪽(firstPage.ts)을 다 받아 두면 lazy() 가 기다릴 것이 없다.
 * 다른 주소의 굽기 화면이면(본문을 숨긴 상태) 기다리지 않는다. 늦거나 실패해도 상한 뒤에는 그린다.
 *
 * 돌려주는 값(2026-12-28): 이 주소의 쪽 코드를 **못 받았으면** true. 그대로 그리면 다 나와 있던 굽기 화면이 오류 화면으로
 * 바뀐다 — 부르는 쪽(main.tsx)이 굽기 화면을 남긴다(keepStaticPage.ts). 덤으로 받는 파일의 실패는 세지 않는다.
 * 쪽 코드가 늦기만 하면 더 오래 기다린다: 기다리는 동안 손님과 구글이 보는 것은 회색 자리표시가 아니라 굽기 화면이다.
 * 그동안 손님이 단추나 칸을 쓰면 maxWaitMs 뒤에는 바로 그린다(앱이 떠야 움직인다). 글을 누르거나 넘기는 것은 세지 않는다.
 * 설치한 앱의 여는 화면(window.__splash)에서는 굽기 화면이 안 보이므로 전처럼 maxWaitMs 까지만 기다린다.
 */
export function whenPageCodeLoaded(
  page: () => Promise<unknown> | undefined,
  doc: Document = document,
  maxWaitMs = 4000,
  load: (file: string) => Promise<unknown> = (file) => import(/* @vite-ignore */ file),
  maxPageWaitMs = 15000,
): Promise<boolean> {
  const files = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]'), (link) => link.href);
  if (files.length === 0 || doc.getElementById('cc-route-mismatch')) return Promise.resolve(false);
  const cap = (ms: number) => new Promise<false>((resolve) => { setTimeout(() => resolve(false), ms); });
  const pressed = new Promise<void>((resolve) => {
    if ((window as unknown as { __splash?: string }).__splash) resolve();
    for (const type of ['click', 'input']) doc.addEventListener(type, (event) => { if (needsApp(event)) resolve(); });
  });
  const pageCode = page();
  const pageFailed = pageCode
    ? Promise.race([pageCode.then(() => false, () => true), cap(maxPageWaitMs), Promise.all([pressed, cap(maxWaitMs)]).then(() => false)])
    : Promise.resolve(false);
  const extras = Promise.race([Promise.allSettled(files.map(load)), cap(maxWaitMs)]);
  return Promise.all([pageFailed, extras]).then(([failed]) => failed);
}
