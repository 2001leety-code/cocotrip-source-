// 하루 안내의 화면들: 하루 수첩 → 가는 길(도로 표지판·택시·기차) → 도착한 곳. 한 화면에 빨간 단추는 하나.
// 방향을 모르므로 화살표는 그리지 않는다. 짐작한 시간에는 "약"을 붙이고, 모르는 것은 비워 둔다.
import { haptic } from '@/lib/haptic';
import { KOGL_PHOTO_SOURCE_URL } from '@/lib/koglPhotos';
import { metres, type LngLat } from '@/lib/maps/streetWay';
import { prefersReducedMotion } from '@/lib/motion';
import { GUIDE_BIG_WORDS, GUIDE_COPY, placeWhisper } from './copy';
import { BEAT, EASE, createClock, make, mix, setStyle } from './engine';
import { bookIcon, icon, ringPath, type IconName } from './icons';
import { createLegMap, type LegMap } from './legMap';
import { legSteps, type LegStep } from './legParts';
import type { MapBase } from './mapBase';
import { naverHref } from './mapLinks';
import { hasStreetNumber } from './model';
import { FONT, STAGE_W as W, fitText, makeCard, mixRect, slotLabelSize, slotRect, textWidth, type Card, type Rect } from './paper';
import { createStamps, createTrail, readOwnPhoto, removeOwnPhoto, shrinkPhoto, writeOwnPhoto } from './store';
import type { GuideLeg, GuidePhoto, GuidePlace, GuidePlan, GuideStep } from './types';
import type { Fix, NoFix } from './whereAmI';
import { reachOf, trackSteps } from './whichStep';

const INK = '#2b2a28';
const CREAM = '#f4efe7';
const GREEN = '#1c6b57';
const STAMP_TURN = [-14, 8, 22, -6, 13, -20];
/** 지도에 함께 찍는 그날의 다른 곳은 이 안에 있을 때만. */
const NEARBY_M = 6000;
/** 이보다 멀면 아직 떠나지 않은 것이다. */
const FAR_M = 5000;
/** 다음 할 일을 미리 눌러 본 손님에게 이만큼은 그대로 보여 준다. */
const PEEK_MS = 8000;
/** 이 안이면 다 왔다. 바로 옆으로 가는 길에서는 떠난 곳까지의 반(처음부터 "다 왔어요"가 되지 않게). */
const THERE_M = 50;
/** 위치의 오차가 이보다 크면 다 왔는지 모른다. 바로 옆으로 가는 길에서는 더 또렷해야 한다. */
const SURE_M = 65;
/** 1분에 가장 빨리 걷는 거리와, 그보다 더 가야 탄 것으로 보는 거리(m). */
const WALK_M = 100;
const AWAY_M = 200;
/** 진짜 길을 이만큼(초) 기다리고, 늦으면 곧은 점선부터 그린다. */
const ROUTE_WAIT_S = 2.5;
const TAPES = [[34, 58, -6], [58, 70, 3], [50, 52, -9], [22, 64, 5], [66, 56, -3], [40, 72, 8]];

export interface GuideSpot { screen: 'board' | 'way' | 'here'; day: number; stop: number; /** 수첩에서 미리 보는 중(아직 가지 않은 곳). */ peek?: boolean; /** 기차에서 내려 첫 장소로 가는 중. */ landed?: boolean; /** 그 장소의 이름표. 플랜이 바뀌어 번호가 밀렸는지 본다. */ key?: string }
/** 화면 안 지도. 지도를 그릴 수 없는 폰에서는 주지 않는다. 그때는 표지판과 지도 앱 단추만 있는 길 화면이다. */
export interface GuideMaps {
  base: () => MapBase;
  /** 곧 지도가 열린다: 무거운 것을 미리 받는다. */
  warm: () => void;
  /** 곧게 이은 길을 진짜 길로. 못 찾으면 받은 것 그대로. */
  better: (steps: LegStep[]) => Promise<LegStep[]>;
  /** 손님의 위치를 읽기 시작한다. 돌려준 것을 부르면 멈춘다. */
  watch: (onFix: (fix: Fix) => void, onNone: (why: NoFix) => void) => () => void;
  /** 손님이 이번에 이미 위치를 켰다. */
  wants: () => boolean;
  /** 손님이 위치를 껐다. */
  forget: () => void;
}
export interface GuideViewOptions {
  guide: GuidePlan;
  maps?: GuideMaps;
  /** 보는 사람의 칸(store.guideWho). 도장과 사진을 사람마다 나눈다. */
  who?: string;
  /** 처음 펼칠 자리. */
  at: GuideSpot;
  onMove?: (spot: GuideSpot) => void;
  /** 전체 일정(지금까지의 긴 화면)으로. */
  onFullPlan: () => void;
  /** 그리다가 멈췄다. */
  onError?: (cause: unknown) => void;
}
export interface GuideView { destroy: () => void }

export function mountGuide(root: HTMLElement, { guide, who = '', at: opened, maps, onMove, onFullPlan, onError = onFullPlan }: GuideViewOptions): GuideView {
  const copy = GUIDE_COPY[guide.lang];
  const own = { planId: guide.planId, who };
  const stamps = createStamps(own);
  const trail = createTrail(own);
  let still = false;
  /** 플랜이 바뀌어 다시 열렸을 때 보던 장소를 이름표로 찾는다. 없어졌으면 수첩부터. */
  function samePlace(was: GuideSpot): GuideSpot {
    const d = guide.days[dayAt];
    if (was.screen === 'board' || was.key === undefined || !d) return was;
    const now = [...d.places, ...(d.home ? [d.home.place] : [])].findIndex((p) => p.key === was.key);
    return now < 0 ? { screen: 'board', day: dayAt, stop: 0 } : { ...was, stop: now };
  }
  const clock = createClock(() => still || prefersReducedMotion());
  const { tween, rest } = clock;
  const off: (() => void)[] = [];
  const listen = (target: EventTarget, type: string, run: (e: Event) => void, options?: AddEventListenerOptions | boolean) => {
    target.addEventListener(type, run, options);
    off.push(() => target.removeEventListener(type, run, options));
  };

  let H = 844;
  let dayAt = Math.min(Math.max(0, opened.day), Math.max(0, guide.days.length - 1));
  const at = samePlace(opened);
  let spot: GuideSpot = { ...at, day: dayAt };
  let busy = false;
  /** 다 올라온 빨간 단추를 움직임 중에 누르면 기억했다가, 움직임이 끝나자마자 한다. */
  let waiting: HTMLElement | null = null;
  let closed = false;
  let flying: Card | null = null;
  /** 지금 떠 있는 지도 길 화면. */
  let way: { pin: () => Rect; end: () => void; close: () => void } | null = null;
  const endWay = () => { way?.close(); way = null; };
  let closeSheet: (() => void) | null = null;

  // ── 무대 ──
  const phone = make(root, { cls: 'pg-phone' });
  const stage = make(phone, { cls: `pg-stage${guide.lang === 'en' ? '' : ' pg-cjk'}`, attrs: { lang: guide.lang === 'zh' ? 'zh-Hans' : guide.lang } });
  const heading = make(stage, { tag: 'h1', cls: 'pg-sr', attrs: { tabindex: '-1' } });
  const world = make(stage, { cls: 'pg-lay pg-world' });
  const air = make(stage, { cls: 'pg-lay pg-air', attrs: { 'aria-hidden': 'true' } });
  const ui = make(stage, { cls: 'pg-lay pg-ui' });
  const bar = make(stage, { cls: 'pg-bar' });
  const note = make(stage, { cls: 'pg-note', attrs: { role: 'status' } });

  function size() {
    const wide = root.clientWidth > 700;
    // 가로로 눕힌 폰이나 아주 낮은 화면은 줄이지 않고 위아래로 민다.
    const width = wide ? Math.min(390, Math.max(320, ((root.clientHeight - 24) * 390) / 844)) : root.clientWidth;
    const scale = width / W;
    H = Math.max(600, (wide ? Math.min(root.clientHeight - 24, 844 * scale) : root.clientHeight) / scale);
    phone.classList.toggle('pg-wide', wide);
    setStyle(phone, { width, height: H * scale });
    setStyle(stage, { height: H, transform: `scale(${scale})` });
    stage.classList.toggle('pg-fit', H * scale <= root.clientHeight + 1);
  }

  const day = () => guide.days[dayAt];
  const stopAt = (i: number): { place: GuidePlace; leg: GuideLeg } | null => {
    const d = day();
    if (i < d.places.length) return { place: d.places[i], leg: d.legs[i] };
    return i === d.places.length ? d.home : null;
  };
  const count = () => day().places.length;
  const isDone = (i: number) => { const s = stopAt(i); return Boolean(s) && stamps.has(s!.place.key); };
  const nextStop = () => day().places.findIndex((p) => !stamps.has(p.key));
  /** 지금 서 있는 곳: 도착을 누른 곳, 아니면 이 날 마지막으로 도장을 찍은 곳. 아직 없으면 -1. */
  const stand = (i: number | null) => trail.stand(day(), i === null ? null : stopAt(i)!.place.key);
  if (at.screen === 'here' && !at.peek && stopAt(at.stop)) stand(at.stop);
  const cameFrom = (i: number): number => {
    const keys = day().places.map((p) => p.key);
    const here = keys.indexOf(trail.at(day()) || '');
    if (here >= 0 && here !== i) return here;
    const last = stamps.order().map((key) => keys.indexOf(key)).filter((k) => k >= 0 && k !== i).pop();
    return last === undefined ? -1 : last;
  };
  /** 플랜의 길은 바로 앞 장소에서 출발할 때만 맞다(기사님께 보이는 주소는 어디서 떠나도 맞다). 건너뛰었으면 시간과 갈아타는 곳을 비우고 지금 있는 곳에서 찾게 한다. */
  const legTo = (i: number): GuideLeg => {
    const { leg } = stopAt(i)!;
    return cameFrom(i) === i - 1 ? leg : fromHere(leg);
  };
  const fromHere = (leg: GuideLeg): GuideLeg => ({ ...leg, ...leg.fromHere, mode: leg.mode === 'ride' || leg.mode === 'driver' ? leg.mode : 'none', minutes: null, steps: [], ways: undefined, start: undefined, train: null, move: undefined });
  const photoOf = (place: GuidePlace): GuidePhoto | null => {
    const mine = readOwnPhoto(own, place.key);
    return mine ? { src: mine.src, small: mine.src, width: mine.width, height: mine.height, focus: [0.5, 0.5], credit: '', fit: 'print' } : place.photo;
  };
  const HANGUL = /[\uac00-\ud7a3]/;
  /** 한글 이름뿐인 식당은 읽을 수 없으므로 "먹기"라고 부른다. 한글은 곁의 간판에 있다. */
  const callName = (p: GuidePlace) => (guide.lang !== 'ko' && isMeal(p) && HANGUL.test(p.short) ? (p.kind === 'cafe' ? copy.cafeWord : copy.eatWord) : p.short);
  const isMeal = (p: GuidePlace) => p.kind === 'eat' || p.kind === 'cafe';
  const full = (): Rect => ({ x: 0, y: 0, w: W, h: H, r: 0, b: 0 });

  // ── 함께 쓰는 것 ──
  const tone = (light: boolean) => stage.classList.toggle('pg-light', light);
  const say = (text: string) => { heading.textContent = text; };
  const settle = (next: GuideSpot) => {
    const there = next.screen === 'board' ? null : stopAt(next.stop);
    spot = there ? { ...next, key: there.place.key } : next;
    onMove?.(spot);
    trap(next.screen !== 'board');
    if (!root.contains(document.activeElement) || !stage.querySelector('[role="dialog"]')) heading.focus({ preventScroll: true });
  };
  const clearUi = async () => {
    const old = [...ui.children] as HTMLElement[];
    await tween(0.16, (u) => old.forEach((n) => setStyle(n, { opacity: 1 - u })), EASE.line);
    old.forEach((n) => n.remove());
  };
  /** 누른 것 하나만 한다. 움직이는 동안 또 누르면 움직임을 끝까지 보낸다. */
  const press = (run: () => Promise<void> | void) => async () => {
    if (busy) { clock.hurry(); return; }
    busy = true;
    try { await run(); } catch (cause) { onError(cause); } finally { free(); }
  };
  let misfit = false;
  const free = () => {
    busy = false;
    const next = waiting;
    waiting = null;
    if (next?.isConnected) next.click();
    if (misfit && !busy) refit();
  };
  /** 하던 것을 버리고 새 화면을 그린다. 옛 화면의 뒷일이 새 화면 위에 그려지지 않게. */
  const jump = (draw: () => Promise<void>) => {
    clock.abandon();
    waiting = null;
    busy = true;
    setStyle(world, { transform: 'none' });
    draw().catch((cause) => onError(cause)).finally(() => { still = false; free(); });
  };
  const lay = (cls: string) => { const n = make(null, { cls: `pg-lay ${cls}` }); world.insertBefore(n, world.firstChild); return n; };
  const others = (keep: Element) => ([...world.children] as HTMLElement[]).filter((n) => n !== keep);

  function drawBar(mode: 'board' | 'stop') {
    bar.replaceChildren();
    if (mode === 'stop') {
      const logo = make(bar, { cls: 'pg-logo', attrs: { 'aria-hidden': 'true' } });
      make(logo, { tag: 'img', attrs: { src: '/plan-guide/paper/mark.webp', alt: '' } });
      make(logo, { tag: 'span', text: 'CocoTrip' });
      const book = make(bar, { tag: 'button', cls: 'pg-corner pg-right', attrs: { 'aria-label': copy.dayBoard } });
      const now = nextStop();
      book.appendChild(bookIcon(day().places.map((p, i) => (stamps.has(p.key) ? 'done' : i === now ? 'now' : 'later'))));
      book.onclick = press(() => toBoard());
      return;
    }
    const days = guide.days.length;
    const label = make(bar, { cls: 'pg-logo' });
    make(label, { tag: 'img', attrs: { src: '/plan-guide/paper/mark.webp', alt: '' } });
    make(label, { tag: 'span', text: [days > 1 ? copy.dayOf(dayAt + 1, days) : 'CocoTrip', day().date ? day().label : ''].filter(Boolean).join('  \u00B7  ') });
    const turn = (step: number, name: string, side: string, shape: IconName) => {
      if (!guide.days[dayAt + step]) return;
      const b = make(bar, { tag: 'button', cls: `pg-corner ${side}`, attrs: { 'aria-label': `${name}: ${guide.days[dayAt + step].label}` } });
      b.appendChild(icon(shape));
      b.onclick = press(() => turnDay(dayAt + step));
    };
    turn(-1, copy.prevDay, 'pg-left', 'left');
    turn(1, copy.nextDay, 'pg-right', 'right');
  }

  interface GoOptions { label: string; name: string; thumb?: GuidePlace | null; shape?: IconName; flag?: boolean; run: () => Promise<void> | void; spoken?: string }
  function redButton({ label, name, thumb, shape, flag, run, spoken }: GoOptions): HTMLElement {
    const b = make(ui, { tag: 'button', cls: 'pg-go' });
    if (spoken) b.setAttribute('aria-label', spoken);
    const pic = make(b, { cls: 'pg-thumb', attrs: { 'aria-hidden': 'true' } });
    if (thumb) {
      const card = makeCard(thumb, photoOf(thumb), true);
      pic.appendChild(card.node);
      card.set({ x: 5, y: 5, w: 66, h: 78, r: 0, b: 0 });
    } else { pic.classList.add('pg-bare'); if (shape) pic.appendChild(icon(shape, CREAM, '#c23b2a')); }
    make(b, { cls: 'pg-go-label', text: label });
    const fit = fitText(name, { font: FONT.lato, width: 186, height: 40, max: 27, min: 17, lines: 2, leading: 1.05 });
    make(b, { cls: 'pg-go-name', text: fit.lines.join('\n'), style: { fontSize: fit.size, top: fit.lines.length > 1 ? 33 : 37 } });
    b.appendChild(icon(flag ? 'flag' : 'arrow', CREAM, 'none', `pg-nudge${flag ? ' pg-flag' : ''}`));
    const go = press(async () => {
      haptic('tap');
      await tween(BEAT / 4, (u) => setStyle(b, { transform: `scale(${1 - 0.04 * Math.sin(u * Math.PI)})` }), EASE.line);
      await run();
    });
    b.onclick = () => { if (busy && b.dataset.up) waiting = b; void go(); };
    return b;
  }
  const rise = (n: HTMLElement, wait = 0) => tween(0.5, (u) => setStyle(n, { transform: `translateY(${(1 - u) * 150}px)` }), EASE.in, wait);
  /** 길 화면의 아래 단추들. last() 는 읽는 순서를 종이 뒤로 돌려놓는다. */
  const goButtons = (maps: HTMLElement | null, go: HTMLElement) => ({
    ready: Promise.all([maps ? rise(maps) : null, rise(go, BEAT / 4).then(() => { go.dataset.up = '1'; })]),
    last: () => { if (maps) ui.appendChild(maps); ui.appendChild(go); },
  });

  // ── 1 하루 수첩 ──
  const rectOf = (i: number) => slotRect(i, count(), H);
  function tapeOn(parent: HTMLElement, i: number, x: number, y: number, w: number) {
    const [left, width, turn] = TAPES[i % 6];
    const k = Math.min(1, w / 142);
    make(parent, { cls: 'pg-tape', style: { left: x + (left - 10) * k, top: y - 14, width: width * k, transform: `rotate(${turn}deg)` } });
  }
  const stampSize = (r: Rect) => Math.min(72, Math.max(34, r.h * 0.62));
  function stampOn(parent: HTMLElement, i: number, r: Rect, x: number, y: number) {
    const s = stampSize(r);
    const n = make(parent, { cls: 'pg-stamp', style: { left: x + r.w - s * 0.7, top: y + r.h - s * 0.86, width: s, height: s, transform: `rotate(${STAMP_TURN[i % 6]}deg)` } });
    n.appendChild(icon('stamp', GREEN, CREAM));
    return n;
  }
  /** 수첩 한 장을 그린다. hide 번째는 비워 둔다(지금 날아오는 사진의 자리). */
  function notebook(target: number, hide = -1): HTMLElement {
    const d = day();
    const page = lay('pg-hanji');
    const allDone = count() > 0 && nextStop() < 0 && target < 0;
    const title = allDone ? copy.whatADay : d.title;
    const fit = fitText(title, { font: FONT.marker, width: 340, max: guide.lang === 'en' ? 46 : 34, min: 22, lines: 1 });
    make(page, { cls: `pg-marker${allDone ? ' pg-red' : ''}`, text: title, style: { left: 24, top: 52, fontSize: fit.size } });
    if (count() === 0) make(page, { cls: 'pg-empty', text: copy.noPlaces, style: { left: 28, top: H * 0.36, width: 334 } });
    const list = make(page, { tag: 'ol', cls: 'pg-list', attrs: { 'aria-label': copy.dayBoard } });
    const label = slotLabelSize(count());
    d.places.forEach((place, i) => {
      const r = rectOf(i);
      if (i !== hide) {
        const card = makeCard(place, photoOf(place), true);
        if (!isDone(i) && i !== target) card.node.classList.add('pg-later');
        card.set(isDone(i) ? r : { ...r, b: place.photo ? 0 : 3 });
        page.insertBefore(card.node, list);
      }
      const item = make(list, { tag: 'li' });
      const slot = make(item, { tag: 'button', cls: 'pg-slot', style: { left: r.x - 8, top: r.y - 12, width: r.w + 16, height: Math.max(44, r.h + 16 + label * 2.4) } });
      slot.setAttribute('aria-label', [isDone(i) ? copy.aria.stamped(place.name) : place.name, place.time].filter(Boolean).join(', '));
      if (i === target) slot.setAttribute('aria-current', 'step');
      if (isDone(i) && i !== hide) { tapeOn(slot, i, 8, 12, r.w); stampOn(slot, i, r, 8, 12); }
      make(slot, { cls: 'pg-count', text: String(i + 1), style: { left: -4, top: 0 } });
      const name = fitText(callName(place), { font: (px) => FONT.lato(px).replace('900', '700'), width: r.w + 22, height: label * 2, max: label, min: label * 0.8, lines: 1 });
      make(slot, { cls: 'pg-slot-name', text: name.lines[0], style: { top: r.h + 24, fontSize: name.size } });
      if (place.time) make(slot, { cls: 'pg-slot-time', text: place.time, style: { top: r.h + 27 + label, fontSize: label - 1 } });
      slot.onclick = press(() => peek(i));
    });
    return page;
  }
  function ringOn(parent: HTMLElement, i: number, wait = 0) {
    const r = rectOf(i);
    const w = r.w + 32;
    const h = r.h + 24;
    const holder = make(null, { cls: 'pg-ring', style: { left: r.x - 16, top: r.y - 13, width: w, height: h }, attrs: { 'aria-hidden': 'true' } });
    const { svg, path } = ringPath(w, h);
    holder.appendChild(svg);
    parent.insertBefore(holder, parent.querySelector('.pg-list'));
    return tween(0.5, (u) => { path.style.strokeDashoffset = String(1 - u); }, EASE.inOut, wait);
  }

  /** 수첩 화면. 다음 할 일을 빨간 단추 하나로 준다. */
  async function board(): Promise<void> {
    endWay();
    tone(false);
    drawBar('board');
    const d = day();
    const next = nextStop();
    prepare(next);
    say(`${d.title}. ${guide.days.length > 1 ? copy.dayOf(dayAt + 1, guide.days.length) : ''}`);
    ui.replaceChildren();
    air.replaceChildren();
    flying = null;
    const page = notebook(next);
    others(page).forEach((n) => n.remove());
    const link = make(ui, { tag: 'button', cls: 'pg-full', text: copy.allDetails });
    if (guide.until) make(link, { tag: 'span', cls: 'pg-until', text: guide.until });
    link.onclick = () => onFullPlan();
    const moving: Promise<void>[] = [];
    if (next >= 0) {
      const p = d.places[next];
      const go = redButton({ label: next === 0 ? copy.startHere : copy.next, name: callName(p), thumb: p, run: () => depart(next) });
      moving.push(rise(go, 0.1), ringOn(page, next, BEAT));
    } else if (d.home && !isDone(count())) {
      moving.push(rise(redButton({ label: copy.next, name: copy.backToStay, shape: 'rest', run: () => depart(count()) })));
    } else if (guide.days[dayAt + 1]) {
      const after = dayAt + 1;
      moving.push(rise(redButton({ label: copy.nextDay, name: guide.days[after].label, shape: 'stamp', run: () => turnDay(after) })));
    } else {
      moving.push(rise(redButton({ label: copy.allDone, name: copy.allDetails, shape: 'stamp', run: () => onFullPlan() })));
    }
    settle({ screen: 'board', day: dayAt, stop: 0 });
    preload(next);
    await Promise.all(moving);
  }
  async function toBoard(): Promise<void> {
    closeSheet?.();
    await board();
  }
  async function turnDay(to: number): Promise<void> {
    dayAt = to;
    await board();
  }

  // 오늘 볼 사진을 미리 받아 둔다. 길에서 인터넷이 끊겨도 화면이 비지 않게. 데이터를 아끼는 폰은 다음 한 장만.
  const loaded = new Set<string>();
  function preload(next: number) {
    const saver = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
    const list = day().places.slice(Math.max(0, next), saver ? next + 1 : undefined);
    const timer = window.setTimeout(() => {
      for (const p of list) if (p.photo && !loaded.has(p.photo.src)) { loaded.add(p.photo.src); new Image().src = p.photo.src; }
    }, 1200);
    off.push(() => window.clearTimeout(timer));
  }

  // ── 2 가는 길 ──
  type Clear = () => Promise<unknown>;
  const nothing: Clear = async () => {};
  /** board: 기차를 타기 전에는 첫 장소가 아니라 타는 역으로만 안내한다. */
  function mapButtons(place: GuidePlace, leg: GuideLeg, board: GuideLeg['boarding'] = undefined): HTMLElement | null {
    if (board === null) return null;
    const { naverUrl, googleUrl } = board || leg;
    const goal = board ? board.name : place.name;
    const walking = leg.mode === 'walk';
    const naver = naverUrl ? { url: naverHref(naverUrl, navigator.userAgent), app: copy.naverMap, shape: (walking ? 'foot' : 'pin') as IconName, color: '#0b5f40' } : null;
    const google = googleUrl ? { url: googleUrl, app: copy.googleMaps, shape: 'bus' as IconName, color: INK } : null;
    // 걷는 길은 네이버만 그려 준다. 지하철과 버스는 구글이 손님 말로 나온다.
    const list = (walking ? [naver, google] : [google, naver]).filter((m) => m !== null);
    if (list.length === 0) return null;
    const box = make(ui, { cls: 'pg-maps' });
    list.forEach((m, k) => {
      const a = make(box, { tag: 'a', cls: `pg-map${k === 0 ? ' pg-map-main' : ''}${list.length === 1 ? ' pg-map-only' : ''}`, attrs: { href: m.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${copy.aria.openMap(m.app, goal)}. ${copy.aria.newTab}` } });
      a.appendChild(icon(m.shape, m.color, CREAM));
      const words = make(a, { cls: 'pg-map-words' });
      const verb = board ? copy.goTo(board.name) : walking ? copy.walkWithMap : leg.mode === 'ride' && hasTaxiCard(place) ? copy.ride : copy.transitWithMap;
      if (k === 0) make(words, { cls: 'pg-map-verb', text: verb, style: { fontSize: fitText(verb, { font: FONT.lato, width: 150, max: 21, min: 14, lines: 2, height: 46 }).size } });
      make(words, { cls: 'pg-map-app', text: m.app });
    });
    return box;
  }
  const minutesParts = (n: number) => { const [before, after] = copy.minutes(n).split(String(n)); return { before, after }; };
  const about = copy.about('').trim();
  const spokenMinutes = (leg: GuideLeg) => {
    if (leg.minutes === null) return '';
    const text = leg.minutes < 90 ? copy.minutes(leg.minutes) : copy.hours(Math.floor(leg.minutes / 60), leg.minutes % 60);
    return leg.estimated ? copy.about(text) : text;
  };
  const modeWord = (leg: GuideLeg) => ({ walk: copy.walk, transit: copy.ride, ride: copy.takeTaxi, driver: copy.driverTakesYou, train: copy.trainWord, none: copy.noRoute })[leg.mode];
  /** 숙소는 번지까지 아는 주소일 때만. 동네 이름만 보이면 기사님이 갈 수 없다. */
  const hasTaxiCard = (p: GuidePlace) => Boolean(p.nameKo) && Boolean(p.addressKo) && (p.kind !== 'stay' || hasStreetNumber(p.addressKo!));

  const hereButton = (i: number, place: GuidePlace) => redButton({ label: copy.tapWhenThere, name: copy.imHere, thumb: place, flag: true, spoken: `${copy.imHere}. ${place.name}`, run: () => arrive(i) });

  /** 수첩의 i 번째 사진을 들어 길 화면으로 옮긴다. */
  async function depart(i: number): Promise<void> {
    const stop = stopAt(i);
    if (!stop) return;
    const page = world.firstElementChild as HTMLElement | null;
    const from: Rect = i < count() ? rectOf(i) : { x: 36, y: H + 20, w: 120, h: 158, r: 4, b: 6 };
    await clearUi();
    const card = makeCard(stop.place, photoOf(stop.place), false);
    air.replaceChildren(card.node);
    card.set(from);
    await travel(i, card, from, async () => {
      if (page) await tween(0.55, (u) => setStyle(page, { transform: `translateY(${u * (H + 40)}px)` }), EASE.inOut);
      page?.remove();
    });
  }
  /** 지도에 그릴 길. 지도를 못 쓰거나 자리를 모르면 null. */
  function stepsTo(i: number, leg: GuideLeg): LegStep[] | null {
    if (!maps) return null;
    const was = cameFrom(i);
    const before = was >= 0 ? stopAt(was)!.place : null;
    const start: LngLat | null = before ? (before.lat !== null && before.lng !== null ? [before.lng, before.lat] : null) : leg.start || null;
    return legSteps(start, stopAt(i)!.place, leg);
  }
  /** 다음 길의 지도를 미리 찾아 둔다. 손님이 사진을 보는 동안 끝난다. */
  function prepare(i: number) {
    const steps = i >= 0 && stopAt(i) ? stepsTo(i, legTo(i)) : null;
    if (!steps || !maps) return;
    // 자료를 아끼는 폰에서는 길 화면을 열 때 받는다.
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    maps.warm();
    void maps.better(steps).catch(() => undefined);
  }
  async function travel(i: number, card: Card, from: Rect, clear: Clear, off = false): Promise<void> {
    const stop = stopAt(i);
    if (!stop) { await board(); return; }
    endWay();
    const { place } = stop;
    // 도시를 옮기는 날에 첫 곳을 건너뛰어도 기차표가 먼저다. 이미 내렸으면 수첩에 다녀와도 기차표로 돌아가지 않는다.
    const landed = off || (trail.landed(day()) && cameFrom(i) < 0);
    const move = !landed && i > 0 && cameFrom(i) < 0 ? day().legs[0] : null;
    const leg = landed ? fromHere(stop.leg) : move && (move.train || move.move) ? move : legTo(i);
    flying = card;
    drawBar('stop');
    const trip = leg.train || leg.move || null;
    say([trip ? trip.to : place.name, modeWord(leg), spokenMinutes(leg)].filter(Boolean).join('. '));
    settle({ screen: 'way', day: dayAt, stop: i, ...(landed ? { landed } : {}) });
    const steps = trip || landed ? null : stepsTo(i, leg);
    if (trip) await ticket(i, card, from, clear, leg);
    else if (leg.mode === 'ride' && hasTaxiCard(place)) await taxi(i, card, from, clear, leg, steps);
    else if (steps && leg.mode !== 'ride') await mapWay(i, card, from, clear, leg, steps);
    // 차로 잰 시간인데 기사님께 보일 주소가 없으면 시간을 비운다. 큰 단추(지하철과 버스)의 시간으로 읽히기 때문이다.
    else await roadSign(i, card, from, clear, leg.mode === 'ride' ? { ...leg, mode: 'none', minutes: null } : leg);
  }

  async function roadSign(i: number, card: Card, from: Rect, clear: Clear, leg: GuideLeg): Promise<void> {
    const { place } = stopAt(i)!;
    const horizon = Math.round(H * 0.43);
    const scene = lay('pg-road');
    const ground = make(scene, { cls: 'pg-ground', style: { top: horizon }, attrs: { 'aria-hidden': 'true' } });
    const plane = make(make(ground, { cls: 'pg-camera' }), { cls: 'pg-plane' });
    make(plane, { cls: 'pg-asphalt' });
    make(plane, { cls: 'pg-line', style: { left: 150 } });
    make(plane, { cls: 'pg-line', style: { left: 837 } });
    make(plane, { cls: 'pg-dashes' });
    make(ground, { cls: 'pg-lamp' });
    for (const x of [78, 302]) make(scene, { cls: 'pg-post', style: { left: x, top: 240, height: horizon - 222 } });

    const sign = make(scene, { cls: 'pg-board' });
    make(sign, { cls: 'pg-board-line' });
    const rides = leg.steps.filter((step) => step.kind !== 'walk');
    const shape: IconName = leg.mode === 'walk' ? 'foot' : leg.mode === 'transit' ? (rides.length > 0 && rides.every((step) => step.kind === 'bus') ? 'bus' : 'train') : leg.mode === 'ride' || leg.mode === 'driver' ? 'car' : 'pin';
    if (leg.minutes !== null) {
      const { before, after } = minutesParts(leg.minutes);
      const digits = String(leg.minutes);
      const row = make(sign, { cls: 'pg-minutes', style: { fontSize: digits.length > 2 ? 78 : 108 } });
      if (before.trim()) make(row, { tag: 'span', cls: 'pg-unit', text: before.trim() });
      make(row, { tag: 'span', text: digits });
      make(row, { tag: 'span', cls: 'pg-unit', text: after.trim() });
      if (leg.estimated && about) make(sign, { cls: 'pg-about', text: about });
      sign.appendChild(icon(shape, '#fff', '#0b5f40', 'pg-board-icon'));
    } else sign.appendChild(icon(shape, '#fff', '#0b5f40', 'pg-board-icon pg-big-icon'));
    const guestName = callName(place);
    const onlyKorean = guestName === place.nameKo || (place.name === place.nameKo && guestName === place.short);
    const name = fitText(onlyKorean ? place.nameKo : guestName, { font: FONT.lato, width: 168, height: 40, max: 24, min: 13, lines: 2, leading: 1.08 });
    const to = make(sign, { cls: 'pg-board-name' });
    make(to, { cls: 'pg-board-guest', text: name.lines.join('\n'), style: { fontSize: name.size } });
    if (place.nameKo && !onlyKorean) {
      const ko = fitText(place.nameKo, { font: FONT.korean, width: 168, height: 24, max: 18, min: 12, lines: 1 });
      make(to, { cls: 'pg-board-ko', text: place.nameKo, style: { fontSize: ko.size }, attrs: { lang: 'ko' } });
    }

    const plates = make(scene, { tag: 'ul', cls: 'pg-plates' });
    // 자리가 모자라면 걷는 것을 빼고, 그래도 모자라면 판을 낮추고, 그래도 넘치면 판만 위아래로 민다. 타고 내리는 곳은 빼지 않는다.
    const room = H - 491;
    const fits = Math.max(1, Math.floor(room / 53));
    const steps = leg.steps.length <= fits ? leg.steps : leg.steps.filter((step) => step.kind !== 'walk');
    if (steps.length > fits) {
      plates.classList.add('pg-tight');
      if (steps.length * 38 > room + 12) { plates.classList.add('pg-scroll'); setStyle(plates, { maxHeight: room + 12 }); plates.setAttribute('tabindex', '0'); }
    }
    if (steps.length > 0) steps.forEach((step) => {
      const plate = make(plates, { tag: 'li', cls: 'pg-plate pg-step' });
      // 3번 버스와 지하철 3호선이 같은 숫자로 보이지 않게 그림을 늘 앞에 둔다.
      plate.appendChild(icon(step.kind === 'walk' ? 'foot' : step.kind === 'bus' ? 'bus' : 'train', INK, '#fff'));
      if (step.line) make(plate, { tag: 'b', cls: 'pg-line-badge', text: step.line, style: { background: step.color || INK } });
      const roomFor = Math.max(110, 230 - (step.line ? Math.max(28, textWidth(step.line, FONT.lato(15)) + 16) + 10 : 34)); // 그림과 번호판을 뺀 글자 자리
      const words = [step.kind === 'walk' ? (step.minutes === null ? copy.walk : `${copy.walk} ${leg.estimated ? copy.about(copy.minutes(step.minutes)) : copy.minutes(step.minutes)}`) : [step.from, step.to].filter(Boolean).join(' \u2192 '), step.exit ? copy.exit(step.exit) : ''].filter(Boolean).join(', ');
      make(plate, { tag: 'span', text: words, style: { fontSize: fitText(words, { font: FONT.lato, width: roomFor, height: steps.length > fits ? 28 : 40, max: steps.length > fits ? 15 : 18, min: 12, lines: steps.length > fits ? 2 : 3 }).size } });
    });
    else {
      const word = place.kind === 'stay' ? copy.backToStay : isMeal(place) && !leg.naverUrl && !leg.googleUrl ? copy.pickMeal : modeWord(leg);
      const fit = fitText(word, { font: FONT.lato, width: 226, height: 44, max: 24, min: 15, lines: 2 });
      make(plates, { tag: 'li', cls: 'pg-plate', text: fit.lines.join('\n'), style: { fontSize: fit.size } });
    }

    const lift = -430;
    setStyle(sign, { transform: `translateY(${lift}px)` });
    setStyle(plates, { transform: `translateY(${lift}px)` });
    const hang: Rect = { x: 36, y: 82, w: 120, h: 158, r: 0, b: 3 };
    // 단추는 사진이 날아가는 동안 먼저 온다. 길에서 급한 손님이 기다리지 않게.
    const maps = mapButtons(place, leg);
    const buttons = goButtons(maps, hereButton(i, place));
    // 이름이 길어 어림보다 높아졌으면 그린 높이를 보고 밀 수 있게 한다. 지도 단추는 폰 아래 여백만큼 올라오므로 그 자리도 잰다.
    const most = maps ? Math.min(room + 12, maps.offsetTop - 275) : room + 12;
    if (plates.offsetHeight > most) { plates.classList.add('pg-scroll'); setStyle(plates, { maxHeight: most }); plates.setAttribute('tabindex', '0'); }
    await Promise.all([clear(), tween(0.62, (u) => card.set(mixRect(from, hang, u)), EASE.inOut)]);
    tone(true);
    await Promise.all([
      tween(0.5, (u) => setStyle(sign, { transform: `translateY(${(1 - u) * lift}px)` }), EASE.pop),
      tween(0.5, (u) => setStyle(plates, { transform: `translateY(${(1 - u) * lift}px)` }), EASE.pop, BEAT / 4),
      buttons.ready,
    ]);
  }

  /** 길 화면(지도판): 위에는 표지판, 아래는 지도. 지도를 밀어 올리면 가득 차고 손님을 따라간다. */
  async function mapWay(i: number, card: Card, from: Rect, clear: Clear, leg: GuideLeg, given: LegStep[]): Promise<void> {
    const { place } = stopAt(i)!;
    const words = copy.map;
    let steps = given;
    const goalAt: LngLat = [place.lng!, place.lat!];
    const thereM = Math.min(THERE_M, metres(given[0].path[0], goalAt) / 2);
    const scene = lay('pg-road pg-maproad');
    for (const x of [78, 302]) make(scene, { cls: 'pg-post', style: { left: x, top: 190, height: 90 } });
    const photo = make(null, { cls: 'pg-map-photo' });
    const small = makeCard(place, photoOf(place), true);
    photo.appendChild(small.node);
    small.set({ x: 4, y: 4, w: 58, h: 66, r: 0, b: 0 });
    const was = cameFrom(i);
    const rest = day().places.flatMap((p, k) => (k === i || k === was || p.lat === null || p.lng === null || metres([p.lng, p.lat], goalAt) > NEARBY_M ? [] : [{ at: [p.lng, p.lat] as LngLat, done: isDone(k) }]));
    const map: LegMap = createLegMap({ base: maps!.base(), parts: steps, others: rest, goalAt, you: words.you, goal: photo });
    scene.appendChild(map.node);
    make(map.node, { cls: 'pg-map-grip' });

    const sign = make(scene, { cls: 'pg-board pg-board-low' });
    make(sign, { cls: 'pg-board-line' });
    const rides = steps.filter((step) => step.kind !== 'walk');
    const shape: IconName = rides.length === 0 ? 'foot' : rides[0].kind === 'car' ? 'car' : rides.every((step) => step.kind === 'bus') ? 'bus' : 'train';
    let digits: HTMLElement | null = null;
    if (leg.minutes !== null) {
      const { before, after } = minutesParts(leg.minutes);
      const row = make(sign, { cls: 'pg-minutes', ...(leg.minutes > 99 ? { style: { fontSize: 62 } } : {}) });
      const unit = [leg.estimated ? about : '', before.trim()].filter(Boolean).join(' ');
      if (unit) make(row, { tag: 'span', cls: 'pg-unit', text: unit });
      digits = make(row, { tag: 'span', text: String(leg.minutes) });
      make(row, { tag: 'span', cls: 'pg-unit', text: after.trim() });
      sign.appendChild(icon(shape, '#fff', '#0b5f40', 'pg-board-icon'));
    } else sign.appendChild(icon(shape, '#fff', '#0b5f40', 'pg-board-icon pg-big-icon'));
    const name = fitText(callName(place), { font: FONT.lato, width: 188, height: 46, max: 27, min: 14, lines: 2, leading: 1.06 });
    make(sign, { cls: 'pg-board-name pg-board-guest', text: name.lines.join('\n'), style: { fontSize: name.size } });

    // 지금 할 일 한 줄. 누르면 다음 할 일을 미리 본다. 위치를 켜면 저절로 넘어간다.
    // 타는 곳의 자리를 모르면 지도에는 두 곳만 잇고, 할 일은 플랜에 적힌 차례대로 보여 준다.
    const placed = steps.length > 1;
    const tasks: Pick<GuideStep, 'kind' | 'line' | 'color' | 'from' | 'to' | 'exit'>[] = placed ? steps.map((step) => ({ ...step, kind: step.kind === 'car' ? 'walk' : step.kind, color: step.color || null })) : leg.steps;
    const plate = tasks.length > 0 ? make(ui, { tag: 'button', cls: 'pg-plate pg-step pg-map-now' }) : null;
    let task = -1;
    const doing = (k: number) => {
      if (!plate || k === task) return;
      const first = task < 0;
      task = k;
      if (placed) map.focus(k);
      const step = tasks[k];
      const next = tasks[k + 1];
      const text = step.kind === 'walk' ? (next && !next.from ? copy.walk : words.walkTo((next && next.from) || callName(place))) : [[step.from, step.to].filter(Boolean).join(' \u2192 '), step.exit ? copy.exit(step.exit) : ''].filter(Boolean).join(', ');
      plate.replaceChildren();
      plate.appendChild(icon(step.kind === 'walk' ? 'foot' : step.kind === 'bus' ? 'bus' : 'train', INK, '#fff'));
      if (step.line) make(plate, { tag: 'b', cls: 'pg-line-badge', text: step.line, style: { background: step.color || INK } });
      const room = Math.max(90, 218 - (step.line ? Math.max(28, textWidth(step.line, FONT.lato(15)) + 16) + 10 : 0));
      make(plate, { tag: 'span', cls: 'pg-map-do', text, style: { fontSize: fitText(text, { font: FONT.lato, width: room, height: 40, max: 18, min: 12, lines: 2 }).size } });
      if (tasks.length > 1) make(plate, { tag: 'span', cls: 'pg-map-count', text: `${k + 1}/${tasks.length}` });
      if (first) return;
      haptic('select');
      void tween(0.4, (u) => setStyle(plate, { scale: 0.9 + 0.1 * u }), EASE.pop);
    };
    let peeked = -Infinity;
    /** 위치가 한 번 되돌린 것을 손님이 다시 골랐으면, 다음 할 일로 넘어갈 때까지 손님 말을 따른다. */
    let undone = false;
    let held = false;
    if (plate) { plate.setAttribute('aria-live', 'polite'); plate.onclick = () => { peeked = performance.now(); held = undone; doing((task + 1) % tasks.length); }; }

    const LOW = 214;
    let e = 0;
    const hang: Rect = { x: 32, y: 70, w: 94, h: 122, r: 0, b: 3 };
    /** 표지판이 작아지면 그 위의 사진도 같은 만큼 작아진다. */
    const hung = (u: number): Rect => { const k = mix(1, 0.6, u); return { ...hang, x: 18 + mix(0, -6, u) + (hang.x - 18) * k, y: 58 + mix(0, -4, u) + (hang.y - 58) * k, w: hang.w * k, h: hang.h * k, b: 3 * k }; };
    let landed = false;
    const spread = (u: number) => {
      if (gone) return;
      e = u;
      const top = mix(LOW, 0, u);
      setStyle(map.node, { transform: `translateY(${top}px)`, borderRadius: `${24 * (1 - u)}px ${24 * (1 - u)}px 0 0` });
      map.frame(W, H, { top: mix(plate ? 58 : 6, 158, u), bottom: top + mix(150, 112, u) });
      map.grow(u);
      setStyle(sign, { transform: `translate(${mix(0, -6, u)}px,${mix(0, -4, u)}px) scale(${mix(1, 0.6, u)})` });
      if (plate) setStyle(plate, { top: mix(LOW + 16, 156, u) });
      if (landed) card.set(hung(u));
      setStyle(less, { opacity: u, visibility: u > 0.05 ? 'visible' : 'hidden' });
      tone(u < 0.5);
    };
    const less = make(ui, { tag: 'button', cls: 'pg-map-round pg-map-less', attrs: { 'aria-label': words.smaller } });
    less.appendChild(icon('cross'));
    const settleTo = (u: number) => { const start = e; haptic('tap'); return tween(0.46, (k) => spread(mix(start, u, k)), EASE.in); };
    less.onclick = () => void settleTo(0);

    // 손가락: 위로 밀면 지도가 커지고, 커진 뒤에는 둘러본다(놓으면 돌아온다).
    let down: { x: number; y: number; e: number; mode: '' | 'grow' | 'look' | 'page'; v: number; t: number; ly: number } | null = null;
    const zoom = () => phone.offsetWidth / W;
    const onDown = (ev: PointerEvent) => {
      if (busy || !ev.isPrimary) return;
      (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
      down = { x: ev.clientX, y: ev.clientY, e, mode: '', v: 0, t: performance.now(), ly: ev.clientY };
    };
    const onMove = (ev: PointerEvent) => {
      if (!down || !ev.isPrimary) return;
      const dx = (ev.clientX - down.x) / zoom(); const dy = (ev.clientY - down.y) / zoom();
      if (!down.mode && Math.hypot(dx, dy) > 7) down.mode = !stage.classList.contains('pg-fit') ? 'page' : (down.e < 0.5 ? Math.abs(dy) > Math.abs(dx) : ev.currentTarget === sign) ? 'grow' : 'look';
      const now = performance.now();
      down.v = (ev.clientY - down.ly) / Math.max(8, now - down.t); down.t = now; down.ly = ev.clientY;
      if (down.mode === 'grow') spread(Math.min(1, Math.max(0, down.e - dy / 300)));
      if (down.mode === 'look') map.pan(dx * 0.8, dy * 0.8);
    };
    const onUp = (ev: PointerEvent) => {
      if (!down || !ev.isPrimary) return;
      const hand = down;
      down = null;
      if (hand.mode === 'page' || (!hand.mode && ev.type === 'pointercancel')) return; // 페이지를 민 것이다
      if (hand.mode === 'look') { const dx = (ev.clientX - hand.x) * 0.8 / zoom(); const dy = (ev.clientY - hand.y) * 0.8 / zoom(); void tween(0.5, (u) => map.pan(dx * (1 - u), dy * (1 - u)), EASE.pop, 0.25); return; }
      if (!hand.mode) { if (hand.e < 0.5) void settleTo(1); else if (ev.currentTarget === sign) void settleTo(0); return; }
      void settleTo(Math.abs(hand.v) > 0.35 ? (hand.v < 0 ? 1 : 0) : e > 0.45 ? 1 : 0);
    };
    for (const n of [map.node, sign]) { n.onpointerdown = onDown; n.onpointermove = onMove; n.onpointerup = onUp; n.onpointercancel = onUp; }
    // 화면을 읽어 주는 기기와 글쇠로도 커지게.
    const more = make(ui, { tag: 'button', cls: 'pg-sr pg-map-more', text: words.bigger });
    more.onclick = () => void settleTo(1);

    const go = redButton({ label: copy.tapWhenThere, name: copy.imHere, thumb: place, flag: true, spoken: `${copy.imHere}. ${place.name}`, run: () => arrive(i) });
    const ask = make(ui, { tag: 'button', cls: 'pg-map-chip pg-map-ask' });
    ask.appendChild(icon('pin', '#fff', '#2b59e0'));
    const askWord = make(ask, { tag: 'span', text: words.showMe });
    const chips = [ask];
    if (leg.naverUrl || leg.googleUrl) {
      const apps = make(ui, { tag: 'button', cls: 'pg-map-chip pg-map-apps', text: words.apps });
      apps.onclick = () => openApps(place, leg);
      chips.push(apps);
    }
    const by = make(ui, { cls: 'pg-map-by' });
    make(by, { tag: 'a', text: '\u00a9 OpenStreetMap', attrs: { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' } });
    make(by, { tag: 'span', text: ' \u00a9 OpenMapTiles, ' });
    make(by, { tag: 'a', text: 'OpenFreeMap', attrs: { href: 'https://openfreemap.org', target: '_blank', rel: 'noopener noreferrer' } });
    chips.push(by);
    for (const chip of chips) setStyle(chip, { opacity: 0 });
    ui.append(go);

    // ── 손님의 자리 ──
    let seen = -1;
    let there = false;
    const track = trackSteps();
    let toldSlow = false;
    /** 마지막으로 위치가 알려 준 할 일. 바뀌면 바로, 손님이 미리 보는 중이면 잠시 뒤에 보여 준다. */
    let told = 0;
    let toldFar = false;
    let lastFix: Fix | null = null;
    let stopWatch: (() => void) | null = null;
    /** 위치 단추 하나로 켜고 끈다. */
    const asking = (word: string) => { askWord.textContent = word; ask.classList.toggle('pg-map-busy', word === words.looking); ask.classList.toggle('pg-map-on', word === words.hideMe); };
    /** 진짜 길을 모르는 토막이 길다. 얼마나 돌아가야 하는지 알 수 없다. */
    const unsure = ({ rough, loose, path }: LegStep) => Boolean(rough || (loose && ((loose[0] && metres(path[0], path[1]) > 60) || (loose[1] && metres(path[path.length - 2], path[path.length - 1]) > 60))));
    const lineWords = () => (steps.some(unsure) ? words.dotted : words.follow);
    const label = go.querySelector('.pg-go-label');
    /** 다 왔을 때만 단추의 말이 바뀐다. 다시 멀어지면 처음 말로 돌아간다. */
    const arrived = (yes: boolean) => {
      there = yes;
      go.classList.toggle('pg-go-hot', yes);
      if (label) label.textContent = yes ? words.near : copy.tapWhenThere;
      go.setAttribute('aria-label', yes ? `${words.near}. ${place.name}` : `${copy.imHere}. ${place.name}`);
    };
    /** 자리를 모르게 됐다: 점을 지우고, 단추의 말과 분을 처음으로. */
    const noDot = () => {
      map.me(null);
      if (there) arrived(false);
      if (digits && leg.minutes !== null && seen !== leg.minutes) { seen = leg.minutes; digits.textContent = String(seen); }
    };
    /**
     * 타는 곳의 자리를 모르는 길. 아는 것은 떠난 곳과 갈 곳뿐이다.
     * 떠날 곳 가까이 왔다가(또는 켠 뒤로) 걸어서는 못 올 만큼 멀어지면 탄 것이고, 다 오면 마지막 할 일이다. 그 사이는 손님이 눌러서 본다.
     * 떠날 곳으로 돌아오거나 갈 곳을 지나쳐 가면 되돌리고, 손님이 다시 고른 것은 그대로 둔다.
     */
    let closest = Infinity;
    let left = false;
    let phase = 0;
    let before = 0;
    const blind = (fix: Fix) => {
      const start = leg.steps[0];
      const error = fix.error || 0;
      const gone = metres(fix.at, given[0].path[0]);
      const reach = (start.minutes || 0) * WALK_M;
      closest = Math.min(closest, gone);
      if (start.kind !== 'walk') left = false;
      else if (left) left = gone > reach + error;
      else left = gone > reach + AWAY_M + error && gone - closest > AWAY_M + error;
      const last = tasks.length - 1;
      const was = phase;
      // 다 온 뒤 둘레를 조금 걷는 것은 지나친 것이 아니다.
      phase = there || (was === 2 && metres(fix.at, goalAt) <= AWAY_M + error) ? 2 : left ? 1 : 0;
      if (phase !== was) {
        peeked = -Infinity;
        if (phase === 2) before = task;
        else if (was === 2 && task === last) doing(before);
        if (phase === 0 && was === 1 && task === 1) doing(0);
      }
      if (peeked > -Infinity) return;
      if (phase === 2) doing(last);
      else if (phase === 1 && task === 0) doing(1);
    };
    /** fresh 가 아니면 길을 다시 그린 뒤 전의 자리를 한 번 더 놓는 것이다. 할 일은 넘기지 않는다. */
    const onFix = (fix: Fix, fresh = true) => {
      lastFix = fix;
      asking(words.hideMe);
      const parts = steps.map((q) => ({ walk: q.kind === 'walk', rough: Boolean(q.rough) }));
      const on = track.see(map.locate(fix.at), parts, fresh && !fix.weak, fix.error);
      if (on.gap > FAR_M) {
        // 아직 호텔이나 집에 있다. 지구 반대편까지 넓히지 않는다.
        noDot();
        if (!toldFar) { toldFar = true; tell(words.far); }
        return;
      }
      const step = steps[on.part];
      const onWay = on.gap <= reachOf(parts[on.part]);
      // 진짜 길을 모르는 곳(점선)에서는 점을 길 위로 옮기지 않고 있는 자리 그대로 놓는다. 길에서 벗어났을 때도 같다.
      map.me({ p: on.p, at: fix.at, off: !onWay || on.guess }, fix.weak);
      if (told !== track.now) { told = track.now; undone = false; held = false; peeked = -Infinity; }
      if (placed && onWay && !fix.weak && !held && task !== track.now && performance.now() - peeked > PEEK_MS) {
        undone = peeked > 0;
        doing(track.now);
      }
      if (digits && leg.minutes !== null) {
        // 남은 분은 처음부터 끝까지 한 가지로 가는, 진짜로 아는 길 위에 있을 때만 센다. 지하철은 거리로 시간을 알 수 없고, 길에서 벗어나면 모른다.
        // 차는 찻길에서 내린다. 갈 곳이 찻길에서 떨어져 있어도(다리, 공원) 찻길 위의 남은 분은 안다.
        const steady = steps.length === 1 && (step.kind === 'car' ? !step.rough : step.kind === 'walk' && !unsure(step));
        // 어림으로 이은 토막에서는 세던 분을 그대로 둔다. 문이 어디인지 모르기 때문이다.
        if (!onWay || (!fix.weak && !on.guess)) {
          const left = steady && onWay ? Math.max(1, Math.ceil(leg.minutes * (1 - on.p))) : leg.minutes;
          if (left !== seen) { seen = left; digits.textContent = String(left); }
        }
      }
      // 오차 안에 떠난 곳이 아직 들어 있으면 떠나지 않은 것일 수 있다.
      const near = metres(fix.at, goalAt);
      if (!there && !fix.weak && (fix.error || 0) <= (thereM < THERE_M ? thereM : SURE_M) && near < thereM && metres(fix.at, given[0].path[0]) > (fix.error || 0)) {
        arrived(true);
        haptic('success');
        void tween(0.5, (u) => map.plant(1 + 0.18 * Math.sin(u * Math.PI)), EASE.line);
      } else if (there && near > thereM * (thereM < THERE_M ? 1.6 : 2)) arrived(false);
      if (!placed && tasks.length > 1 && !fix.weak) blind(fix);
    };
    const off = () => { stopWatch?.(); stopWatch = null; lastFix = null; track.lost(); noDot(); asking(words.showMe); };
    const watch = () => {
      stopWatch?.();
      asking(words.looking);
      let over = false;
      stopWatch = maps!.watch(onFix, (why) => {
        if (why === 'away') { lastFix = null; track.lost(); noDot(); asking(words.looking); return; }
        if (why === 'waiting') { if (!toldSlow) { toldSlow = true; tell(words.slow); } return; }
        over = true;
        off();
        tell([why === 'denied' ? words.denied : words.unable, lineWords()].join(guide.lang === 'ja' || guide.lang === 'zh' ? '' : ' '));
      });
      if (over) stopWatch = null;
    };
    ask.onclick = () => {
      if (gone || !landed) return;
      haptic('tap');
      if (stopWatch) { maps!.forget(); off(); } else watch();
    };
    let gone = false;
    const quit = () => { gone = true; stopWatch?.(); stopWatch = null; };
    way = {
      pin() {
        const r = photo.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        const k = zoom();
        setStyle(photo, { visibility: 'hidden' });
        return { x: (r.left - s.left) / k + 3, y: (r.top - s.top) / k + 3, w: r.width / k - 6, h: r.height / k - 6, r: 0, b: 3 };
      },
      end: quit,
      close: () => { quit(); map.destroy(); },
    };

    const lift = -260;
    spread(0);
    map.snap();
    doing(0);
    setStyle(sign, { translate: `0 ${lift}px` });
    if (plate) setStyle(plate, { translate: `0 ${lift - 60}px` });
    setStyle(map.node, { translate: `0 ${H - LOW}px` });
    const wait = clock.rest(ROUTE_WAIT_S);
    const found = maps!.better(steps).then((better) => {
      if (gone || better === steps) return;
      steps = better;
      map.reroute(better);
      if (lastFix) onFix(lastFix, false);
    }).catch(() => undefined);
    await Promise.all([clear(), tween(0.62, (u) => card.set(mixRect(from, hung(0), u)), EASE.inOut), rise(go, BEAT / 2).then(() => { go.dataset.up = '1'; })]);
    await Promise.all([
      tween(0.5, (u) => setStyle(sign, { translate: `0 ${(1 - u) * lift}px` }), EASE.pop),
      plate ? tween(0.5, (u) => setStyle(plate, { translate: `0 ${(1 - u) * (lift - 60)}px` }), EASE.pop, BEAT / 2) : null,
      tween(0.55, (u) => setStyle(map.node, { translate: `0 ${(1 - u) * (H - LOW)}px` }), EASE.in),
    ]);
    landed = true;
    for (const chip of chips) void tween(0.3, (u) => setStyle(chip, { opacity: u, scale: 0.8 + 0.2 * u }), EASE.pop);
    // 길이 스스로 그려지고, 끝에 사진이 선다. 길을 아직 찾는 중이면 잠깐 기다린다. 손님은 그동안에도 누를 수 있다.
    void Promise.race([found, wait]).then(() => tween(BEAT * 3, (u) => map.draw(u), EASE.inOut)).then(() => { if (gone) return undefined; haptic('tap'); return tween(0.5, (u) => map.plant(u), EASE.pop); });
    if (maps!.wants()) watch();
  }
  /** 지도 앱 두 개. 걷기는 네이버가, 지하철과 버스는 구글이 먼저다. */
  function openApps(place: GuidePlace, leg: GuideLeg) {
    const box = sheet('pg-sheet', copy.map.apps, () => openApps(place, leg));
    make(box, { tag: 'h2', cls: 'pg-sheet-title', text: copy.map.apps });
    const list = [{ url: leg.naverUrl && naverHref(leg.naverUrl, navigator.userAgent), app: copy.naverMap }, { url: leg.googleUrl, app: copy.googleMaps }];
    (leg.mode === 'walk' ? list : list.reverse()).forEach((m) => {
      if (!m.url) return;
      const a = make(box, { tag: 'a', cls: 'pg-sheet-act', attrs: { href: m.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${copy.aria.openMap(m.app, place.name)}. ${copy.aria.newTab}` } });
      a.appendChild(icon('pin', '#0b5f40', '#fbf7ee'));
      make(a, { tag: 'span', text: m.app });
    });
    closeButton(box, 'pg-sheet-x');
  }

  /** 낮은 화면에서는 큰 낱말을 먼저 줄여 종이의 글자를 지킨다. */
  const wordSize = () => Math.min(178, (H - 600) * 0.4 + 88);
  function bigWord(word: string, meaning: string, max: number, color: string): number {
    const font = Math.min(max, (362 / textWidth(word, FONT.wide(100))) * 100);
    const row = make(ui, { cls: 'pg-word', style: { fontSize: font, color } });
    const stretch = Math.min(2.2, 362 / Math.max(1, textWidth(word, FONT.wide(font))));
    setStyle(row, { transform: `scaleX(${stretch})` });
    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', meaning);
    [...word].forEach((letter, k) => {
      const n = make(row, { tag: 'span', text: letter, attrs: { 'aria-hidden': 'true' } });
      void tween(BEAT * 0.6, (u) => setStyle(n, { transform: `translateY(${(1 - u) * -60}px)`, opacity: u > 0.02 ? 1 : 0 }), EASE.in, (k * BEAT) / 2);
    });
    return 46 + font * 1.06;
  }

  async function taxi(i: number, card: Card, from: Rect, clear: Clear, leg: GuideLeg, steps: LegStep[] | null): Promise<void> {
    const { place } = stopAt(i)!;
    lay('pg-gold');
    const target: Rect = place.photo ? { x: 0, y: H * 0.58, w: W, h: H * 0.42, r: 0, b: 0 } : { x: 60, y: H * 0.42, w: 270, h: 190, r: -1.5, b: 6 };
    const links = mapButtons(place, leg);
    if (steps && links) {
      // 택시에 탄 뒤에는 어디쯤인지가 궁금하다. 큰 단추는 화면 안 지도이고, 지도 앱은 그 안에 다 있다.
      const inside = make(null, { tag: 'button', cls: 'pg-map pg-map-main' });
      inside.appendChild(icon('car', INK, CREAM));
      const word = make(inside, { cls: 'pg-map-words' });
      make(word, { cls: 'pg-map-verb', text: copy.map.ridingMap, style: { fontSize: fitText(copy.map.ridingMap, { font: FONT.lato, width: 150, max: 21, min: 14, lines: 2, height: 46 }).size } });
      inside.onclick = press(async () => {
        haptic('tap');
        const old = [...world.children] as HTMLElement[];
        await clearUi();
        setStyle(card.node, { opacity: 1 });
        await mapWay(i, card, card.rect, async () => { await tween(0.4, (u) => old.forEach((n) => setStyle(n, { opacity: 1 - u })), EASE.line); old.forEach((n) => n.remove()); }, leg, steps);
      });
      links.firstElementChild?.replaceWith(inside);
      links.firstElementChild?.nextElementSibling?.classList.remove('pg-map-only');
    }
    const buttons = goButtons(links, hereButton(i, place));
    await Promise.all([clear(), tween(0.62, (u) => card.set(mixRect(from, target, u)), EASE.inOut)]);
    // 사진이 없는 곳의 간판은 기사님께 보일 종이로 바뀐다.
    if (!place.photo) void tween(0.25, (u) => setStyle(card.node, { opacity: 1 - u }), EASE.line, BEAT);
    tone(false);
    const wordEnd = bigWord(GUIDE_BIG_WORDS.taxi, copy.takeTaxi, wordSize(), INK);
    const checks = make(ui, { cls: 'pg-checks', style: { top: wordEnd }, attrs: { 'aria-hidden': 'true' } });
    void tween(0.5, (u) => setStyle(checks, { clipPath: `inset(0 ${100 - u * 100}% 0 0)` }), EASE.inOut, BEAT);
    if (place.photo) make(ui, { cls: 'pg-under' });
    const shot = photoOf(place);
    if (shot?.credit) make(ui, { cls: 'pg-credit', text: shot.credit });
    const top = wordEnd + 34;
    const height = Math.min(300, H - 244 - top);
    const slip = make(ui, { tag: 'button', cls: 'pg-slip', style: { left: 20, top, width: 350, height }, attrs: { 'aria-label': copy.aria.openTaxi(place.name) } });
    const kicker = make(slip, { cls: 'pg-slip-kicker' });
    make(kicker, { tag: 'span', text: copy.showDriver });
    const low = height < 230;
    if (low && leg.minutes !== null) make(kicker, { tag: 'span', cls: 'pg-slip-soon', text: spokenMinutes(leg) });
    else kicker.appendChild(icon('show', INK, '#fbf7ee'));
    make(slip, { cls: 'pg-slip-ask', text: '기사님, 여기로 가 주세요', attrs: { lang: 'ko' } });
    const room = height - 100 - (leg.minutes === null || low ? 0 : 48);
    const name = fitText(place.nameKo, { font: FONT.korean, width: 312, height: room * 0.56, max: 50, min: 22, lines: 2, leading: 1.12 });
    make(slip, { cls: 'pg-slip-name', text: name.lines.join('\n'), style: { fontSize: name.size }, attrs: { lang: 'ko' } });
    const where = fitText(place.addressKo || '', { font: (px) => FONT.korean(px).replace('900', '700'), width: 312, height: room * 0.44, max: 27, min: 14, lines: 2, leading: 1.25 });
    make(slip, { cls: 'pg-slip-where', text: where.lines.join('\n'), style: { fontSize: where.size }, attrs: { lang: 'ko' } });
    if (leg.minutes !== null && !low) {
      const foot = make(slip, { cls: 'pg-slip-foot' });
      foot.appendChild(icon('cab'));
      make(foot, { tag: 'span', text: spokenMinutes(leg) });
    }
    slip.onclick = () => showDriver(place);
    buttons.last();
    await Promise.all([buttons.ready, tween(0.5, (u) => setStyle(slip, { transform: `translateY(${(1 - u) * 140}px) rotate(${mix(5, -1.5, u)}deg)`, opacity: Math.min(1, u * 3) }), EASE.pop, BEAT / 2)]);
  }

  /** 도시 사이: 기차표 한 장. 시각표에서 온 것이 아니면 "약". */
  async function ticket(i: number, card: Card, from: Rect, clear: Clear, leg: GuideLeg): Promise<void> {
    const { place } = stopAt(i)!;
    const by = leg.train ? 'train' : leg.move!.by;
    const trip = leg.train || leg.move!;
    lay('pg-ink');
    // 내린 곳은 역이다. 첫 장소까지는 길 화면이 한 번 더 있다.
    const go = redButton({ label: copy.tapWhenThere, name: trip.to, shape: by === 'train' ? 'train' : by === 'plane' ? 'airport' : 'bus', flag: true, run: () => fromStation(i) });
    const buttons = goButtons(mapButtons(place, leg, leg.boarding || null), go);
    await Promise.all([clear(), tween(0.4, (u) => card.set(mixRect(from, { x: W + 40, y: H * 0.4, w: 120, h: 158, r: 8, b: 4 }, u)), EASE.inOut)]);
    tone(true);
    const meaning = by === 'train' ? copy.trainTo(trip.to) : by === 'plane' ? copy.planeTo(trip.to) : copy.busTo(trip.to);
    const top = bigWord(GUIDE_BIG_WORDS[by], meaning, wordSize(), CREAM) + 22;
    const height = Math.min(290, H - 238 - top);
    const slip = make(ui, { cls: 'pg-slip pg-ticket', style: { left: 20, top, width: 350, height } });
    const timeText = (time: string | null) => (time === null ? '' : leg.estimated ? copy.about(time) : time);
    const end = (name: string, time: string | null, cls: string) => {
      const row = make(slip, { cls: `pg-end ${cls}` });
      const fit = fitText(name, { font: FONT.lato, width: 306, height: (height - 70) / 2 - (time ? 26 : 0), max: 34, min: 17, lines: 2, leading: 1.08 });
      if (time) make(row, { cls: 'pg-end-time', text: timeText(time) });
      make(row, { cls: 'pg-end-name', text: fit.lines.join('\n'), style: { fontSize: fit.size } });
    };
    end(trip.from, trip.depart, 'pg-end-from');
    const track = make(slip, { cls: 'pg-track' });
    track.appendChild(icon(by === 'train' ? 'train' : by === 'plane' ? 'airport' : 'bus', '#c23b2a', '#fffdf9'));
    if (leg.minutes !== null) make(track, { tag: 'span', text: spokenMinutes(leg) });
    end(trip.to, trip.arrive, 'pg-end-to');
    buttons.last();
    await Promise.all([buttons.ready, tween(0.5, (u) => setStyle(slip, { transform: `translateY(${(1 - u) * 140}px) rotate(${mix(4, -1, u)}deg)`, opacity: Math.min(1, u * 3) }), EASE.pop, BEAT / 2)]);
  }

  async function fromStation(i: number): Promise<void> {
    haptic('select');
    trail.land(day());
    const { place } = stopAt(i)!;
    const old = [...world.children] as HTMLElement[];
    await clearUi();
    const card = makeCard(place, photoOf(place), false);
    air.replaceChildren(card.node);
    const from: Rect = { x: W + 30, y: 120, w: 120, h: 158, r: 8, b: 4 };
    card.set(from);
    // 역에서 첫 장소까지 걸리는 시간은 자료에 없다. 비워 두고 지도를 연다.
    await travel(i, card, from, async () => {
      await tween(0.3, (u) => old.forEach((n) => setStyle(n, { opacity: 1 - u })), EASE.line);
      old.forEach((n) => n.remove());
    }, true);
  }

  async function arrive(i: number): Promise<void> {
    haptic('select');
    stand(i);
    const sign = world.querySelector<HTMLElement>('.pg-board');
    const card = flying;
    if (!card) { await here(i, null); return; }
    const old = [...world.children] as HTMLElement[];
    setStyle(card.node, { opacity: 1 });
    way?.end();
    await clearUi();
    if (way) {
      // 지도에 서 있던 사진이 커지며 화면이 된다.
      const a = way.pin();
      card.set(a);
      await here(i, a);
      endWay();
      return;
    }
    if (sign) {
      // 표지판이 다가와 그 사진 속으로 들어간다.
      const a = card.rect;
      setStyle(world, { transformOrigin: '96px 161px' });
      await tween(0.42, (u) => {
        const k = 1 + u * 1.1;
        setStyle(world, { transform: `scale(${k})` });
        card.set({ ...a, w: a.w * k, h: a.h * k, x: 96 - (a.w * k) / 2, y: 161 - (a.h * k) / 2 });
      }, EASE.out);
    }
    const fresh = here(i, card.rect);
    old.forEach((n) => n.remove());
    setStyle(world, { transform: 'none' });
    await fresh;
  }

  // ── 3 도착한 곳 ──
  /** 수첩에서 눌러 미리 보기. */
  async function peek(i: number): Promise<void> {
    await clearUi();
    const card = makeCard(day().places[i], photoOf(day().places[i]), false);
    air.replaceChildren(card.node);
    flying = card;
    card.set(rectOf(i));
    await here(i, rectOf(i), true);
  }

  async function here(i: number, from: Rect | null, peeking = false): Promise<void> {
    const stop = stopAt(i);
    if (!stop) { await board(); return; }
    const { place } = stop;
    if (i >= count()) { stand(null); stamps.add(place.key, day()); await board(); return; }
    const photo = photoOf(place);
    let card = flying;
    if (!card) { card = makeCard(place, photo, false); air.replaceChildren(card.node); flying = card; }
    drawBar('stop');
    say([place.name, place.time].filter(Boolean).join(', '));
    settle({ screen: 'here', day: dayAt, stop: i, peek: peeking });
    const wide = photo?.fit === 'full';
    tone(isMeal(place) || wide);
    const back = isMeal(place) ? lay('pg-sage') : wide ? null : lay('pg-hanji');
    const target = isMeal(place) ? mealWords(place, photo) : placeWords(place, photo);
    const start = from || target;
    const words = [...ui.children] as HTMLElement[];
    words.forEach((n) => setStyle(n, { visibility: 'hidden' }));
    if (back) { const old = others(back); void tween(from ? 0.3 : 0.01, (u) => setStyle(back, { opacity: u }), EASE.line).then(() => old.forEach((n) => n.remove())); }
    await tween(from ? 0.62 : 0.01, (u) => card.set(mixRect(start, target, u)), EASE.inOut);
    if (!back) world.replaceChildren();
    words.forEach((n) => setStyle(n, { visibility: 'visible' }));
    const entering = words.map((n, k) => tween(0.4, (u) => setStyle(n, { opacity: u, translate: `0 ${(1 - u) * 14}px` }), EASE.in, Math.min(k, 6) * (BEAT / 4)));

    const next = nextStop();
    if (!peeking) prepare(isDone(i) ? next : day().places.findIndex((p, k) => k !== i && !stamps.has(p.key)));
    let go: HTMLElement;
    if (peeking && !isDone(i)) go = redButton({ label: copy.showWay, name: callName(place), thumb: place, run: () => fromPeek(i) });
    else if (isDone(i)) go = redButton(next >= 0
      ? { label: copy.next, name: callName(day().places[next]), thumb: day().places[next], run: () => board() }
      : { label: copy.dayBoard, name: day().label, shape: 'stamp', run: () => board() });
    else {
      const after = day().places.findIndex((p, k) => k !== i && !stamps.has(p.key));
      go = after >= 0
        ? redButton({ label: copy.next, name: callName(day().places[after]), thumb: day().places[after], run: () => leave(i) })
        : redButton({ label: copy.allDone, name: copy.closeTheDay, shape: 'stamp', run: () => leave(i) });
    }
    await Promise.all([...entering, rise(go)]);
  }
  async function fromPeek(i: number): Promise<void> {
    const card = flying;
    if (!card) { await depart(i); return; }
    const old = [...world.children] as HTMLElement[];
    await clearUi();
    await travel(i, card, card.rect, async () => {
      await tween(0.3, (u) => old.forEach((n) => setStyle(n, { opacity: 1 - u })), EASE.line);
      old.forEach((n) => n.remove());
    });
  }

  /** 아래쪽 두 줄과 "더 보기". 높이를 돌려준다. */
  function rowsOf(place: GuidePlace, light: boolean): number {
    const box = make(ui, { cls: `pg-rows${light ? '' : ' pg-dark'}${place.kind === 'airport' ? ' pg-long' : ''}` });
    // 주문하기 전에 봐야 할 말은 줄이지 않고 맨 위에 둔다.
    if (place.alert) {
      const warn = make(box, { cls: 'pg-alert' });
      make(warn, { cls: 'pg-alert-label', text: copy.checkLabel });
      make(warn, { text: place.alert });
    }
    place.rows.slice(0, 2).forEach((r) => {
      const line = make(box, { cls: 'pg-row' });
      make(line, { tag: 'span', cls: 'pg-row-label', text: r.label });
      make(line, { tag: 'span', cls: 'pg-row-value', text: r.value });
    });
    if (place.more.length > 0 || place.addressKo || photoOf(place)) {
      const more = make(box, { tag: 'button', cls: 'pg-more', text: copy.more, attrs: { 'aria-label': copy.aria.openMore(place.name) } });
      more.onclick = () => showMore(place);
    }
    return box.offsetHeight || 96;
  }

  function placeWords(place: GuidePlace, photo: GuidePhoto | null): Rect {
    const wide = photo?.fit === 'full';
    if (wide) make(ui, { cls: 'pg-dusk', attrs: { 'aria-hidden': 'true' } });
    const shade = wide ? '' : ' pg-dark';
    const latin = guide.lang === 'en';
    const title = fitText(place.name, { font: latin ? FONT.title : FONT.plain, width: 342, height: 124, max: latin ? 64 : 46, min: 30, lines: 2, leading: 1.02 });
    make(ui, { cls: `pg-title${shade}`, text: title.lines.join('\n'), style: { fontSize: title.size }, attrs: { 'aria-hidden': 'true' } });
    let y = 54 + title.lines.length * title.size * 1.02 + 10;
    make(ui, { cls: 'pg-act', style: { top: y } }).appendChild(icon(place.kind === 'airport' ? 'airport' : place.act));
    if (place.nameKo && place.nameKo !== place.name) {
      const ko = fitText(place.nameKo, { font: FONT.korean, width: 270, max: 20, min: 14, lines: 1 });
      make(ui, { cls: `pg-ko${shade}`, text: place.nameKo, style: { top: y, fontSize: ko.size }, attrs: { lang: 'ko' } });
      y += 30;
    }
    const whisper = placeWhisper(place.nameKo, guide.lang);
    if (whisper) {
      make(ui, { cls: `pg-hand${shade}`, text: whisper, style: { top: y + 2, fontSize: latin ? Math.min(26, (256 / textWidth(whisper, '400 26px "Nothing You Could Do", cursive')) * 26) : 17 } });
      y += 34;
    }
    const rows = rowsOf(place, wide);
    if (wide) {
      make(ui, { cls: 'pg-credit', text: photo.credit });
      return full();
    }
    y = Math.max(y, 54 + title.lines.length * title.size * 1.02 + 72) + 16;
    const bottom = H - 132 - rows - 22;
    const room = Math.max(90, bottom - y);
    if (photo) {
      if (photo.credit) make(ui, { cls: 'pg-credit pg-dark', text: photo.credit });
      const w = Math.min(314, Math.max(220, ((room * photo.width) / photo.height) * 1.25));
      // 옆으로 넓은 사진은 잘라서 키우지 않고 그 모양대로 둔다. 작은 사진도 흐려지지 않는다.
      const h = Math.min(room, Math.max(200, ((w - 18) * photo.height) / photo.width + 18));
      return { x: (W - w) / 2, y: y + (room - h) / 2, w, h, r: -2, b: 9 };
    }
    const h = Math.min(room - 6, 290);
    const label = make(ui, { tag: 'label', cls: 'pg-add', style: { top: y + h - 74 } });
    const lens = make(label, { cls: 'pg-add-icon' });
    lens.appendChild(icon('camera'));
    make(label, { cls: 'pg-add-text', text: copy.yourPhoto });
    const input = make(label, { tag: 'input', attrs: { type: 'file', accept: 'image/*', 'aria-label': copy.aria.addPhoto(place.name) } }) as HTMLInputElement;
    input.onchange = async () => {
      const file = input.files?.[0];
      const picked = file ? await shrinkPhoto(file) : null;
      if (closed) return;
      if (!picked) { tell(copy.photoFailed); return; }
      const kept = writeOwnPhoto(own, place.key, picked);
      redraw();
      if (!kept) tell(copy.photoNotKept);
    };
    return { x: 38, y, w: 300, h, r: -2.5, b: 9 };
  }

  function mealWords(place: GuidePlace, photo: GuidePhoto | null): Rect {
    const cafe = place.kind === 'cafe';
    const wordEnd = bigWord(cafe ? GUIDE_BIG_WORDS.cafe : GUIDE_BIG_WORDS.eat, cafe ? copy.cafeWord : copy.eatWord, Math.min(photo ? 230 : 190, H * 0.5 - 200), CREAM);
    let y = wordEnd + 8;
    if (place.nameKo !== place.name || photo) {
      const name = fitText(place.name, { font: FONT.narrow, width: 344, height: 52, max: 27, min: 18, lines: 2, leading: 1 });
      make(ui, { cls: 'pg-eat-name', text: name.lines.join('\n'), style: { top: y, fontSize: name.size } });
      y += name.lines.length * name.size + 6;
      if (photo && place.nameKo !== place.name) { make(ui, { cls: 'pg-eat-ko', text: place.nameKo, style: { top: y }, attrs: { lang: 'ko' } }); y += 24; }
    }
    if (photo) make(ui, { cls: 'pg-under pg-tall' });
    const rows = rowsOf(place, true);
    const bottom = H - 132 - rows - 14;
    // 낮은 화면에서 자리가 모자라면 식당 간판이 먼저다. 보여 줄 말과 소리는 더 보기에도 있다.
    const ask = place.say && (photo || bottom - 88 - y - 26 >= 70) ? 88 : 0;
    if (place.say && ask) {
      const slip = make(ui, { cls: 'pg-slip pg-say', style: { left: 26, top: bottom - ask, width: 338, height: ask, rotate: '-1.5deg' } });
      make(slip, { cls: 'pg-say-how', text: copy.sayThis });
      make(slip, { cls: 'pg-say-ko', text: place.say.ko, attrs: { lang: 'ko' } });
      make(slip, { cls: 'pg-say-mean', text: place.say.meaning });
    }
    if (photo) {
      if (photo.credit) make(ui, { cls: 'pg-credit', text: photo.credit });
      return { x: 0, y: y + 8, w: W, h: H - y - 8, r: 0, b: 0 };
    }
    const room = bottom - ask - y - 26;
    return { x: 40, y: y + 12, w: 310, h: Math.max(70, Math.min(room, 230)), r: -1.5, b: 8 };
  }

  /** 도장을 찍고 다음으로. */
  async function leave(i: number): Promise<void> {
    const card = flying;
    if (!card) { stand(null); stamps.add(day().places[i].key, day()); await board(); return; }
    const slot = rectOf(i);
    stand(null);
    stamps.add(day().places[i].key, day()); // 움직이는 도중에 나가도 도장은 남는다
    await clearUi();
    tone(false);
    drawBar('board');
    const old = [...world.children] as HTMLElement[];
    const page = notebook(i, i);
    old.forEach((n) => void tween(0.3, (u) => setStyle(n, { opacity: 1 - u }), EASE.line).then(() => n.remove()));
    const a = card.rect;
    await tween(0.46, (u) => card.set(mixRect(a, slot, u)), EASE.inOut);
    const over = make(air, { cls: 'pg-lay' });
    tapeOn(over, i, slot.x, slot.y, slot.w);
    const stamp = stampOn(over, i, slot, slot.x, slot.y);
    let hit = false;
    const next = nextStop();
    const stamped = tween(BEAT * 0.8, (u) => {
      setStyle(stamp, { transform: `rotate(${STAMP_TURN[i % 6]}deg) scale(${mix(2.6, 1, u)})`, opacity: Math.min(1, u * 2) });
      if (u > 0.98 && !hit) { hit = true; haptic('success'); }
    }, EASE.stamp);
    if (next < 0) { await stamped; await rest(BEAT); await board(); return; }
    // 도장이 닿는 박자에 다음 곳의 동그라미가 그려진다.
    await Promise.all([stamped, ringOn(page, next, BEAT / 2)]);
    const place = day().places[next];
    const lifted = makeCard(place, photoOf(place), false);
    air.appendChild(lifted.node);
    const from = rectOf(next);
    lifted.set(from);
    await tween(0.12, (u) => setStyle(lifted.node, { opacity: u }), EASE.line);
    await travel(next, lifted, from, async () => {
      await tween(0.55, (u) => [page, card.node, over].forEach((n) => setStyle(n, { transform: `translateY(${u * (H + 40)}px)` })), EASE.inOut);
      [page, card.node, over].forEach((n) => n.remove());
    });
  }

  // ── 종이 한 장 더: 더 보기, 기사님께 보여 주기 ──
  let reopen: (() => void) | null = null;
  let hideSheet: (() => void) | null = null;
  function sheet(cls: string, label: string, again: () => void, host: HTMLElement = stage): HTMLElement {
    const back = document.activeElement as HTMLElement | null;
    hideSheet?.();
    const layers = host === stage ? [world, ui, bar, heading] : [phone];
    layers.forEach((n) => n.setAttribute('inert', ''));
    const veil = make(host, { cls: host === stage ? 'pg-veil' : 'pg-veil pg-veil-root' });
    const box = make(veil, { cls, attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': label } });
    reopen = again;
    trap(true);
    hideSheet = () => {
      hideSheet = null;
      closeSheet = null;
      reopen = null;
      layers.forEach((n) => n.removeAttribute('inert'));
      veil.remove();
    };
    closeSheet = () => {
      hideSheet?.();
      if (spot.screen === 'board') trap(false);
      if (back?.isConnected) back.focus({ preventScroll: true }); else heading.focus({ preventScroll: true });
    };
    veil.onclick = (e) => { if (e.target === veil) closeSheet?.(); };
    void tween(0.25, (u) => setStyle(veil, { opacity: u }), EASE.line);
    return box;
  }
  function closeButton(parent: HTMLElement, cls: string) {
    const b = make(parent, { tag: 'button', cls, attrs: { 'aria-label': copy.aria.closePanel } });
    b.appendChild(icon('cross'));
    b.onclick = () => closeSheet?.();
    b.focus({ preventScroll: true });
  }
  function showMore(place: GuidePlace) {
    const box = sheet('pg-sheet', copy.aria.openMore(place.name), () => showMore(place));
    make(box, { tag: 'h2', cls: 'pg-sheet-title', text: place.name });
    if (place.nameKo && place.nameKo !== place.name) make(box, { cls: 'pg-sheet-ko', text: place.nameKo, attrs: { lang: 'ko' } });
    const list = make(box, { tag: 'dl' });
    const add = (label: string, value: string, lang = '') => {
      const row = make(list, { cls: 'pg-sheet-row' });
      make(row, { tag: 'dt', text: label });
      make(row, { tag: 'dd', text: value, attrs: lang ? { lang } : {} });
    };
    const shown = new Set(place.more.map((m) => m.label));
    place.rows.filter((r) => !shown.has(r.label)).forEach((r) => add(r.label, r.value));
    place.more.forEach((m) => add(m.label, m.value));
    if (place.say) add(copy.sayThis, `${place.say.ko} (${place.say.sound})\n${place.say.meaning}`);
    if (spot.screen === 'here' && !spot.peek) {
      const way = make(box, { tag: 'button', cls: 'pg-sheet-act' });
      way.appendChild(icon('pin', '#0b5f40', '#fbf7ee'));
      make(way, { tag: 'span', text: copy.showWay });
      way.onclick = () => { closeSheet?.(); jump(() => fromPeek(spot.stop)); };
    }
    if (hasTaxiCard(place)) {
      const b = make(box, { tag: 'button', cls: 'pg-sheet-act' });
      b.appendChild(icon('cab'));
      make(b, { tag: 'span', text: copy.showDriver });
      b.onclick = () => showDriver(place);
    }
    if (readOwnPhoto(own, place.key)) {
      const b = make(box, { tag: 'button', cls: 'pg-sheet-act', text: copy.aria.removePhoto(place.name) });
      b.onclick = () => { removeOwnPhoto(own, place.key); closeSheet?.(); redraw(); };
    } else if (place.photo) make(box, { tag: 'a', cls: 'pg-sheet-credit', text: place.photo.credit, attrs: { href: KOGL_PHOTO_SOURCE_URL, target: '_blank', rel: 'noopener noreferrer' } });
    closeButton(box, 'pg-sheet-x');
  }
  /** 기사님이 읽는 종이: 옆으로 돌려 화면 가득. */
  function showDriver(place: GuidePlace) {
    // 폰을 세워 들면 종이를 눕히고, 이미 눕혔으면(또는 넓은 화면) 그대로 가득 채운다.
    const flat = root.clientWidth > root.clientHeight;
    // 자리가 낮아 화면을 밀어야 하는 폰에서는 종이만 보이는 자리에 맞춘다(이름이 잘리지 않게).
    const low = !flat && phone.offsetHeight > root.clientHeight;
    const box = sheet(flat ? 'pg-driver pg-flat' : 'pg-driver', copy.aria.openTaxi(place.name), () => showDriver(place), flat || low ? root : stage);
    const scale = (flat ? root.clientHeight : root.clientWidth) / 390;
    const long = flat ? root.clientWidth / scale : low ? root.clientHeight / scale : H;
    const paper = make(box, { cls: 'pg-driver-paper', style: flat ? { width: long, transform: `scale(${scale})` } : { width: long, marginLeft: -long / 2, ...(low ? { transform: `rotate(90deg) scale(${scale})` } : {}) }, attrs: { lang: 'ko' } });
    make(paper, { cls: 'pg-driver-ask', text: '기사님, 여기로 가 주세요' });
    make(paper, { cls: 'pg-checks', style: { top: 58 } });
    const name = fitText(place.nameKo, { font: FONT.korean, width: long - 60, height: 176, max: 150, min: 44, lines: 2, leading: 1.08 });
    make(paper, { cls: 'pg-driver-name', text: name.lines.join('\n'), style: { fontSize: name.size } });
    const where = fitText(place.addressKo || '', { font: (px) => FONT.korean(px).replace('900', '700'), width: long - 60, height: 96, max: 50, min: 22, lines: 2, leading: 1.2 });
    make(paper, { cls: 'pg-driver-where', text: where.lines.join('\n'), style: { fontSize: where.size } });
    closeButton(box, 'pg-driver-x');
  }

  // ── 손가락을 따라 움직이는 화면: 도착한 곳에서 아래로 끌면 수첩으로, 수첩에서 옆으로 밀면 다른 날로 ──
  {
    let hand: { id: number; x: number; y: number; move: ((dx: number, dy: number) => void) | null; done: ((dx: number, dy: number, v: number) => void) | null; vx: number; vy: number; lx: number; ly: number; t: number; dead: boolean } | null = null;
    let slipped = false;
    const k = () => phone.offsetWidth / W;
    function pullToBook() {
      const card = flying!;
      const from = card.rect;
      const slot = rectOf(spot.stop);
      const before = [...world.children] as HTMLElement[];
      const page = notebook(nextStop(), spot.stop);
      const shown = [...ui.children] as HTMLElement[];
      const light = stage.classList.contains('pg-light');
      const to = (u: number) => {
        card.set(mixRect(from, slot, u));
        before.forEach((n) => setStyle(n, { opacity: 1 - Math.min(1, u * 1.6) }));
        shown.forEach((n) => setStyle(n, { opacity: 1 - Math.min(1, u * 2.4) }));
        tone(u < 0.35 && light);
      };
      let u = 0;
      return {
        move(_dx: number, dy: number) { u = Math.min(1, Math.max(0, dy / 420)); to(u); },
        done(_dx: number, dy: number, v: number) {
          const was = u;
          void press(async () => {
            if (dy > 40 && (v > 0.4 || was > 0.28)) { haptic('select'); await tween(0.36, (n) => to(mix(was, 1, n)), EASE.in); trap(false); await board(); } else { await tween(0.36, (n) => to(was * (1 - n)), EASE.pop); page.remove(); }
          })();
        },
      };
    }
    function turnPage(dir: number) {
      const to = dayAt + dir;
      const now = world.firstElementChild as HTMLElement;
      const shown = [...ui.children] as HTMLElement[];
      let page: HTMLElement | null = null;
      if (guide.days[to]) {
        const keep = dayAt;
        dayAt = to;
        page = notebook(nextStop());
        dayAt = keep;
        page.classList.add('pg-next-page');
        world.appendChild(page);
      }
      const at = (x: number) => { setStyle(now, { transform: `translateX(${x}px)` }); if (page) setStyle(page, { transform: `translateX(${x + dir * W}px)` }); shown.forEach((n) => setStyle(n, { opacity: 1 - Math.min(1, Math.abs(x) / 160) })); };
      let x = 0;
      return {
        move(dx: number) { x = page ? dx : dx * 0.25; at(x); },
        done(dx: number, _dy: number, _v: number, vx: number) {
          const was = x;
          void press(async () => {
            if (page && Math.sign(dx) === -dir && (Math.abs(vx) > 0.4 || Math.abs(dx) > W * 0.32)) { haptic('select'); await tween(0.32, (n) => at(mix(was, -dir * W, n)), EASE.in); dayAt = to; await board(); } else { await tween(0.36, (n) => at(was * (1 - n)), EASE.pop); page?.remove(); }
          })();
        },
      };
    }
    listen(stage, 'pointerdown', (raw) => {
      const ev = raw as PointerEvent;
      if (!ev.isPrimary) return; // 둘째 손가락은 못 본 척한다
      slipped = false;
      if (hand?.done) lift(ev, true);
      if (busy || closeSheet || spot.screen === 'way') { hand = null; return; }
      hand = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, move: null, done: null, vx: 0, vy: 0, lx: ev.clientX, ly: ev.clientY, t: performance.now(), dead: false };
    });
    listen(window, 'pointermove', (raw) => {
      const ev = raw as PointerEvent;
      if (!hand || hand.dead || ev.pointerId !== hand.id) return;
      const dx = (ev.clientX - hand.x) / k(); const dy = (ev.clientY - hand.y) / k();
      const now = performance.now(); const dt = Math.max(8, now - hand.t);
      hand.vx = (ev.clientX - hand.lx) / dt; hand.vy = (ev.clientY - hand.ly) / dt; hand.lx = ev.clientX; hand.ly = ev.clientY; hand.t = now;
      if (!hand.move) {
        if (Math.hypot(dx, dy) < 9) return;
        const h = hand;
        let g: { move: (a: number, b: number) => void; done: (a: number, b: number, v: number, vx: number) => void } | null = null;
        if (spot.screen === 'here' && dy > Math.abs(dx) && flying) g = pullToBook();
        else if (spot.screen === 'board' && Math.abs(dx) > Math.abs(dy) && guide.days.length > 1) g = turnPage(dx < 0 ? 1 : -1);
        if (!g) { h.dead = true; return; }
        slipped = true;
        busy = true;
        const did = g;
        h.move = did.move;
        h.done = (a, b, v) => did.done(a, b, v, h.vx);
      }
      hand.move?.(dx, dy);
    });
    const lift = (raw: Event, drop = false) => {
      const ev = raw as PointerEvent;
      const h = hand;
      if (!h || (!drop && ev.pointerId !== h.id)) return;
      hand = null;
      if (!h.done) return;
      busy = false;
      // 폰이 손짓을 가져갔으면(취소) 처음 자리로 돌아간다.
      if (drop || ev.type === 'pointercancel') { h.vx = 0; h.done(0, 0, 0); return; }
      h.done((ev.clientX - h.x) / k(), (ev.clientY - h.y) / k(), h.vy);
    };
    listen(window, 'pointerup', (ev) => lift(ev));
    listen(window, 'pointercancel', (ev) => lift(ev));
    // 끌고 난 뒤의 손 떼기는 누른 것이 아니다.
    listen(stage, 'click', (ev) => { if (slipped) { slipped = false; ev.stopPropagation(); ev.preventDefault(); } }, true);
  }


  // ── 폰의 뒤로 가기: 종이를 닫고, 그다음 수첩으로. 수첩에서 한 번 더 누르면 이 화면을 나간다. ──
  let trapped = (window.history.state as { planGuide?: number } | null)?.planGuide === 1; // 다시 그리거나 새로고침해도 이어서
  let leaving = false;
  function trap(want: boolean) {
    if (closed || want === trapped) return;
    trapped = want;
    if (want) window.history.pushState({ ...window.history.state, planGuide: 1 }, '');
    else { leaving = true; window.history.back(); }
  }
  listen(window, 'popstate', () => {
    if (leaving) { leaving = false; return; }
    if (!trapped) return;
    trapped = false;
    if (closeSheet) { closeSheet(); if (spot.screen !== 'board') trap(true); return; }
    jump(board);
  });

  // ── 크기, 글쇠, 인터넷 ──
  function redraw() {
    endWay();
    const again = reopen;
    hideSheet?.();
    clock.abandon();
    still = true;
    size();
    ui.replaceChildren();
    air.replaceChildren();
    world.replaceChildren();
    flying = null;
    const { screen, stop, peek, landed } = spot;
    jump(async () => {
      if (screen === 'here' && stopAt(stop)) await here(stop, null, peek);
      else if (screen === 'way' && stopAt(stop)) {
        const place = stopAt(stop)!.place;
        const card = makeCard(place, photoOf(place), false);
        air.appendChild(card.node);
        await travel(stop, card, full(), nothing, landed);
      } else await board();
      again?.();
    });
  }
  let shape = '';
  function refit() {
    misfit = false;
    const now = `${root.clientWidth}x${Math.round(root.clientHeight / 24)}`;
    if (now === shape) return;
    shape = now;
    redraw();
  }
  listen(window, 'resize', refit);
  // 쿠키 안내가 뜨거나 닫히면 창 크기는 그대로인데 이 자리만 달라진다. 넘어가는 중이면 끝난 뒤에 맞춘다(방금 누른 "도착"이 되돌아가지 않게).
  if (typeof ResizeObserver !== 'undefined') {
    const watch = new ResizeObserver(() => { misfit = true; if (!busy) refit(); });
    watch.observe(root);
    off.push(() => watch.disconnect());
  }
  listen(document, 'keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') closeSheet?.(); });
  let noteTimer = 0;
  const online = () => { note.textContent = navigator.onLine === false ? copy.offline : ''; };
  function tell(text: string) {
    note.textContent = text;
    window.clearTimeout(noteTimer);
    noteTimer = window.setTimeout(online, 5000);
  }
  off.push(() => window.clearTimeout(noteTimer));
  listen(window, 'online', online);
  listen(window, 'offline', online);

  size();
  shape = `${root.clientWidth}x${Math.round(root.clientHeight / 24)}`;
  online();
  if (at.screen === 'board') jump(board); else redraw();

  return {
    destroy() {
      closed = true;
      clock.stop();
      endWay();
      hideSheet?.();
      off.forEach((run) => run());
      phone.remove();
    },
  };
}
