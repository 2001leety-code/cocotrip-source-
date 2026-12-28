// 하루 안내 화면 안의 지도(시안). 종이 지도 한 장 위에 갈 길, 손님의 점, 목적지 사진을 그린다.
// 손님의 위치는 점을 그리고 남은 길을 재는 데만 쓰고 저장하지 않는다. 다만 큰 지도가 손님을 따라가면 그 둘레의 지도 조각을 지도 회사에서 받는다(개인정보처리방침의 "보고 있는 지도 구역").
import type { LngLat } from '@/lib/maps/streetWay';
import { make, mix, setStyle } from './engine';
import type { MapBase } from './mapBase';
import type { PartSpot } from './whichStep';

export type { LngLat };
export interface MapPart {
  kind: 'walk' | 'subway' | 'bus' | 'car';
  path: LngLat[];
  color?: string;
  /** 진짜 길을 몰라 곧게 이은 조각. 점선으로 그린다. */
  rough?: boolean;
  /** 처음, 끝 토막이 길이 아니라 어림으로 이은 선이다(담 안, 공원 한가운데). 그 토막만 점선으로 그린다. */
  loose?: [boolean, boolean];
}
/** 손님의 자리. p 는 길에서 온 만큼(0~1). */
export interface MapSpot { p: number; at: LngLat; /** 길에서 벗어나 있다. */ off: boolean }

interface Pt { x: number; y: number }
interface Cam extends Pt { k: number; tilt: number; turn: number; ax: number; ay: number }
/** 이 확대 단계의 px 를 자로 쓴다(k = 1). */
const ZOOM = 15;
const WORLD = 512 * 2 ** ZOOM;
/** 기울인 지도의 원근. MapLibre 의 카메라는 화면 높이의 1.5배 거리에서 본다(세로 시야각 36.87도). */
const depthOf = (h: number) => h * 1.5;
const RED = '#c23b2a';
const GREEN = '#1c6b57';

const worldOf = ([lng, lat]: LngLat): Pt => ({ x: ((lng + 180) / 360) * WORLD, y: ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * WORLD });
const lngLatOf = (q: Pt): LngLat => [(q.x / WORLD) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * q.y) / WORLD))) * 180) / Math.PI];
const nearest = (from: number, to: number) => from + (((to - from + Math.PI * 3) % (Math.PI * 2)) - Math.PI);

export interface LegMapOptions {
  base: MapBase;
  parts: MapPart[];
  /** 그날의 다른 곳. */
  others: { at: LngLat; done: boolean }[];
  /** 목적지의 진짜 자리. 길의 끝(내리는 역)과 조금 다를 수 있다. */
  goalAt: LngLat;
  /** 점 옆의 말("나"). */
  you: string;
  /** 목적지에 세우는 사진(또는 간판). */
  goal: HTMLElement;
}
export interface LegMap {
  node: HTMLElement;
  /** 보이는 자리. top 과 bottom 은 단추와 표지판이 가리는 높이. */
  frame: (w: number, h: number, inset: { top: number; bottom: number }) => void;
  /** 0 = 길 전체, 1 = 손님을 따라감. */
  grow: (e: number) => void;
  /** 길이 그려진 만큼. */
  draw: (u: number) => void;
  /** 목적지 사진이 선 만큼. */
  plant: (u: number) => void;
  /** 손님의 자리. null 이면 점을 그리지 않는다. weak 는 지하처럼 위치가 잠깐 끊긴 것. */
  me: (spot: MapSpot | null, weak?: boolean) => void;
  /** 더 나은 길을 찾았다. */
  reroute: (parts: MapPart[]) => void;
  /** 지금 할 조각(번호). 지난 조각은 흐려진다. */
  focus: (part: number) => void;
  /** 손가락으로 민 만큼(화면 px). 놓으면 돌아온다. */
  pan: (dx: number, dy: number) => void;
  /** 조각마다 이 자리에 가장 가까운 곳. */
  locate: (at: LngLat) => PartSpot[];
  /** 카메라를 바로 제자리로. */
  snap: () => void;
  destroy: () => void;
}

/** 길을 모르는 토막의 점: 둥근 점과 빈칸. */
const DOTS = [0.1, 13];
/** 화면에서 적어도 이만큼은 점으로 그린다. 짧으면 실선의 둥근 끝에 덮인다. */
const SEEN_PX = 20;
export function createLegMap({ base, parts: given, others: rest, goalAt, you, goal }: LegMapOptions): LegMap {
  const node = make(null, { cls: 'pg-mapwin', attrs: { 'aria-hidden': 'true' } });
  node.appendChild(base.node);
  const paper = make(node, { tag: 'canvas', cls: 'pg-map-ink' }) as HTMLCanvasElement;
  const fog = make(node, { cls: 'pg-map-fog' });
  const pin = make(node, { cls: 'pg-map-pin' });
  pin.appendChild(goal);
  const dot = make(node, { cls: 'pg-map-dot' });
  make(dot, { cls: 'pg-map-pulse' });
  const beam = make(dot, { cls: 'pg-map-beam' });
  make(dot, { cls: 'pg-map-core' });
  make(dot, { cls: 'pg-map-you', text: you });
  const pen = paper.getContext('2d');

  // 자의 0 을 길 근처로 옮긴다(큰 수끼리 빼면 화면이 떨린다).
  const zero = worldOf(given[0].path[0]);
  const put = (at: LngLat): Pt => { const q = worldOf(at); return { x: q.x - zero.x, y: q.y - zero.y }; };
  /** 이 근처에서 자 1 이 몇 미터인지. */
  const metre = (40075016 * Math.cos((given[0].path[0][1] * Math.PI) / 180)) / WORLD;
  let parts = given;
  // 길을 고르게 나눈 점들. 조각이 바뀌는 자리를 함께 적어 둔다.
  let line: (Pt & { part: number; d: number; guess: boolean })[] = [];
  let total = 0;
  function lay(next: MapPart[]) {
    parts = next;
    line = [];
    total = 0;
    const every = Math.max(10, parts.reduce((sum, part) => sum + part.path.map(put).reduce((d, q, n, all) => (n ? d + Math.hypot(q.x - all[n - 1].x, q.y - all[n - 1].y) : 0), 0), 0) / 400);
    parts.forEach((part, k) => part.path.map(put).forEach((q, n, all) => {
      const from = n > 0 ? all[n - 1] : line[line.length - 1];
      const gap = from ? Math.hypot(q.x - from.x, q.y - from.y) : 0;
      const cuts = Math.max(1, Math.ceil(gap / every));
      const guess = Boolean(part.rough || (part.loose && ((n <= 1 && part.loose[0]) || (n === all.length - 1 && part.loose[1]))));
      for (let c = 1; c <= cuts; c += 1) {
        total += gap / cuts;
        line.push({ ...(from ? { x: mix(from.x, q.x, c / cuts), y: mix(from.y, q.y, c / cuts) } : q), part: k, d: total, guess });
      }
    }));
  }
  lay(given);
  const spotAt = (p: number) => {
    const want = Math.min(1, Math.max(0, p)) * total;
    let i = line.findIndex((q) => q.d >= want);
    if (i < 0) i = line.length - 1;
    const b = line[i];
    const a = line[Math.max(0, i - 1)];
    const u = b.d > a.d ? (want - a.d) / (b.d - a.d) : 1;
    return { x: mix(a.x, b.x, u), y: mix(a.y, b.y, u), part: b.part, i };
  };
  /** 한 조각의 끝. 역에서 되돌아 걷는 길 때문에 내리기도 전에 지도가 뒤집히지 않게, 갈 쪽은 이 조각 안에서만 본다. */
  const lastOf = (part: number) => line.filter((q) => q.part === part).pop();
  /** 앞으로 갈 쪽. 조금 앞을 보아 모퉁이에서 휙 돌지 않는다. */
  const headingAt = (p: number, look: number) => { const a = spotAt(p); const ahead = spotAt(p + look / total); const edge = lastOf(a.part); const b = ahead.part === a.part || !edge || Math.hypot(edge.x - a.x, edge.y - a.y) < 1 ? ahead : edge; const c = p + look / total > 1 ? spotAt(1 - look / total) : a; return Math.atan2(b.x - c.x, -(b.y - c.y)); };
  const start = line[0];
  const end = put(goalAt);
  const others = rest.map((o) => ({ ...put(o.at), done: o.done }));

  let w = 390;
  let h = 400;
  let inset = { top: 0, bottom: 0 };
  let e = 0;
  let drawn = 0;
  let planted = 0;
  /** 손님의 자리: 알려 준 곳(aimed)으로 점이 미끄러져 간다. */
  let aimed: (Pt & { p: number; off: boolean }) | null = null;
  let here: (Pt & { p: number; off: boolean }) | null = null;
  let weak = false;
  let now = 0;
  const slide = { x: 0, y: 0 };
  let cam: Cam | null = null;
  let frame = 0;
  let last = 0;
  let closed = false;

  /** 길 전체가 들어오는 자리. 목적지가 위로 오게 돌린다: 아이도 "위로 가면 된다"를 안다. */
  function whole(pts: Pt[], turn: number): Cam {
    const cos = Math.cos(-turn);
    const sin = Math.sin(-turn);
    const spun = pts.map((q) => ({ x: q.x * cos - q.y * sin, y: q.x * sin + q.y * cos }));
    const xs = spun.map((q) => q.x);
    const ys = spun.map((q) => q.y);
    const left = Math.min(...xs); const right = Math.max(...xs); const top = Math.min(...ys); const low = Math.max(...ys);
    const roomW = w - 130;
    const roomH = Math.max(120, h - inset.top - inset.bottom - 142); // 위에는 목적지 사진이 설 자리
    const k = Math.min(1.25, roomW / Math.max(1, right - left), roomH / Math.max(1, low - top));
    const cx = (left + right) / 2; const cy = (top + low) / 2;
    return { x: cx * cos + cy * sin, y: -cx * sin + cy * cos, k, tilt: 0, turn, ax: w / 2, ay: inset.top + 104 + roomH / 2 };
  }
  const goalUp = Math.atan2(end.x - start.x, -(end.y - start.y));
  const blend = (c: Cam, d: Cam, u: number): Cam => ({ x: mix(c.x, d.x, u), y: mix(c.y, d.y, u), k: Math.exp(mix(Math.log(c.k), Math.log(d.k), u)), tilt: mix(c.tilt, d.tilt, u), turn: mix(c.turn, nearest(c.turn, d.turn), u), ax: mix(c.ax, d.ax, u), ay: mix(c.ay, d.ay, u) });
  function aim(): Cam {
    const all = whole(here && here.off ? [...line, end, here] : [...line, end], goalUp);
    if (!here) return e > 0 ? blend(all, { ...all, k: all.k * 1.25, tilt: 40 }, e) : all; // 위치를 모르면 커져도 길 전체를 본다
    const p = here.p;
    const near: Cam = { x: here.x, y: here.y, k: 1.15, tilt: 50, turn: nearest(goalUp, here.off ? goalUp : headingAt(p, 90)), ax: w / 2, ay: inset.top + (h - inset.top - inset.bottom) * 0.72 };
    return blend(all, near, e);
  }
  function project(c: Cam, q: Pt): { x: number; y: number; f: number } {
    const dx = (q.x - c.x) * c.k; const dy = (q.y - c.y) * c.k;
    const cos = Math.cos(-c.turn); const sin = Math.sin(-c.turn);
    const X = dx * cos - dy * sin; const Y = dx * sin + dy * cos;
    const t = (c.tilt * Math.PI) / 180;
    const depth = depthOf(h);
    const f = depth / Math.max(40, depth - Y * Math.sin(t));
    return { x: c.ax + slide.x + X * f, y: c.ay + slide.y + Y * Math.cos(t) * f, f };
  }
  function paint() {
    const c = cam!;
    base.look({ center: lngLatOf({ x: c.x + zero.x, y: c.y + zero.y }), zoom: ZOOM + Math.log2(c.k), bearing: (c.turn * 180) / Math.PI, pitch: c.tilt, x: c.ax + slide.x, y: c.ay + slide.y, w, h });
    setStyle(fog, { opacity: Math.min(1, c.tilt / 40) });
    if (!pen) return;
    const ratio = paper.width / w;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.lineCap = 'round';
    pen.lineJoin = 'round';
    const pts = line.map((q) => ({ ...project(c, q), d: q.d, part: q.part }));
    const reach = drawn * total;
    const gone = here && !here.off ? here.p * total : -1; // 길을 모르거나 벗어났으면 온 길을 지어내지 않는다
    const run = (from: number, to: number, width: number, color: (part: number) => string, dash: number[] = [], skip = 0) => {
      pen.setLineDash(dash);
      pen.lineDashOffset = skip;
      let at = -1;
      const flush = (stop: number) => {
        if (at < 0 || stop - at < 1) { at = stop; return; }
        pen.strokeStyle = color(pts[Math.max(at, stop - 1)].part);
        pen.lineWidth = width * ((pts[at].f + pts[stop].f) / 2);
        pen.beginPath();
        pen.moveTo(pts[at].x, pts[at].y);
        for (let n = at + 1; n <= stop; n += 1) pen.lineTo(pts[n].x, pts[n].y);
        pen.stroke();
        at = stop;
      };
      const step = c.tilt > 3 && dash.length === 0 ? 3 : 9999;
      for (let n = 0; n < pts.length; n += 1) {
        if (pts[n].d < from || pts[n].d > to) { if (at >= 0 && pts[n].d > to) break; continue; }
        if (at < 0) { at = n; continue; }
        if (pts[n].part !== pts[at].part && n - at > 0) { flush(n); continue; }
        if (n - at >= step) flush(n);
      }
      let stop = pts.length - 1;
      while (stop > 0 && pts[stop].d > to) stop -= 1;
      if (at >= 0 && stop > at) flush(stop);
    };
    const tint = (part: number) => { const piece = parts[part]; return (piece.color || (piece.kind === 'car' ? '#2b2a28' : RED)) + (part < now ? '73' : ''); };
    run(0, reach, 17, () => '#2b2a2826');
    run(0, reach, 14, () => '#fffdf8');
    // 온 길은 도장과 같은 초록 점선, 남은 길은 빨간 단추와 같은 빨강. 진짜 길을 모르는 조각과 차 길은 끊어 그린다.
    if (gone > 0) run(0, Math.min(gone, reach), 6, () => GREEN, [0.1, 11]);
    parts.forEach((piece, k) => {
      const first = line.findIndex((q) => q.part === k);
      const next = line.findIndex((q) => q.part > k);
      if (first < 0) return;
      const from = Math.max(first > 0 ? line[first - 1].d : 0, gone);
      const to = Math.min(reach, next < 0 ? total : line[next - 1].d);
      if (piece.kind === 'car' || piece.rough || !piece.loose) { run(from, to, 8.5, () => tint(k), piece.kind === 'car' || piece.rough ? [15, 13] : []); return; }
      // 어림으로 이은 처음과 끝은 점, 그 사이만 실선. 담 하나 건너의 짧은 토막도 끊어져 보이게 빈칸부터 그린다.
      const sure = line.filter((q) => q.part === k && !q.guess);
      const head = first > 0 ? line[first - 1].d : 0;
      const tail = next < 0 ? total : line[next - 1].d;
      const seen = Math.min(SEEN_PX / c.k, (tail - head) / 3); // 길 전체를 볼 때도 끊긴 것이 보이게
      const a = piece.loose[0] && sure.length ? Math.max(head + seen, line[line.indexOf(sure[0]) - 1].d) : from;
      const b = piece.loose[1] && sure.length ? Math.min(tail - seen, sure[sure.length - 1].d) : to;
      if (piece.loose[0]) run(from, Math.min(a, to), 8.5, () => tint(k), DOTS);
      run(Math.max(from, a), Math.min(to, b), 8.5, () => tint(k));
      if (piece.loose[1]) run(Math.max(from, b), to, 8.5, () => tint(k), DOTS, -13);
    });
    pen.setLineDash([]);
    // 갈아타는 곳
    pts.forEach((q, n) => { if (n > 0 && q.d <= reach && q.part !== pts[n - 1].part && parts[q.part].kind !== 'car') { pen.beginPath(); pen.arc(q.x, q.y, 8 * q.f, 0, 7); pen.fillStyle = '#fffdf8'; pen.fill(); pen.lineWidth = 4 * q.f; pen.strokeStyle = '#2b2a28'; pen.stroke(); } });
    const s = project(c, start);
    pen.beginPath(); pen.arc(s.x, s.y, 9 * s.f, 0, 7); pen.fillStyle = GREEN; pen.fill(); pen.lineWidth = 4 * s.f; pen.strokeStyle = '#fffdf8'; pen.stroke();
    others.forEach((o) => { const q = project(c, o); pen.beginPath(); pen.arc(q.x, q.y, 7, 0, 7); pen.fillStyle = o.done ? GREEN : '#fffdf8'; pen.fill(); pen.lineWidth = 3; pen.strokeStyle = o.done ? '#fffdf8' : '#8a7a60'; pen.stroke(); });
    const g = project(c, end);
    const size = mix(1, Math.min(1.25, Math.max(0.6, g.f)), Math.min(1, c.tilt / 30));
    setStyle(pin, { opacity: planted > 0.02 ? 1 : 0, transform: `translate(${g.x}px,${g.y}px) scale(${size * planted})` });
    if (!here) { setStyle(dot, { opacity: 0 }); return; }
    const m = project(c, here);
    setStyle(dot, { opacity: 1, transform: `translate(${m.x}px,${m.y}px)` });
    setStyle(beam, { transform: `rotate(${headingAt(here.p, 40) - c.turn}rad)`, opacity: weak || here.off ? 0 : 1 });
    dot.classList.toggle('pg-map-lost', weak);
  }
  function tick(at: number) {
    frame = 0;
    if (closed) return;
    const dt = Math.min(0.1, Math.max(0, (at - last) / 1000));
    last = at;
    if (here && aimed) {
      const v = 1 - Math.exp(-dt * 4);
      here = { x: mix(here.x, aimed.x, v), y: mix(here.y, aimed.y, v), p: mix(here.p, aimed.p, v), off: aimed.off };
      if (!here.off) { const on = spotAt(here.p); here.x = on.x; here.y = on.y; }
    }
    const want = aim();
    if (!cam) cam = want;
    // 카메라는 살짝 늦게 따라온다.
    const u = 1 - Math.exp(-dt * 7);
    const old = cam;
    cam = { x: mix(old.x, want.x, u), y: mix(old.y, want.y, u), k: mix(old.k, want.k, u), tilt: mix(old.tilt, want.tilt, u), turn: mix(old.turn, nearest(old.turn, want.turn), 1 - Math.exp(-dt * 3.2)), ax: mix(old.ax, want.ax, u), ay: mix(old.ay, want.ay, u) };
    paint();
    const still = Math.hypot(cam.x - want.x, cam.y - want.y) * cam.k < 0.2 && Math.abs(cam.k - want.k) < 0.001 && Math.abs(cam.tilt - want.tilt) < 0.05 && Math.abs(nearest(cam.turn, want.turn) - cam.turn) < 0.001 && Math.abs(cam.ay - want.ay) < 0.2
      && (!here || !aimed || (Math.abs(here.p - aimed.p) * total < 0.3 && Math.hypot(here.x - aimed.x, here.y - aimed.y) < 0.5));
    if (!still) wake();
  }
  function wake() { if (!frame && !closed) { if (!last) last = performance.now(); frame = requestAnimationFrame(tick); } }
  const touch = () => { if (!frame) last = performance.now(); wake(); };
  return {
    node,
    frame(nw, nh, room) {
      inset = room;
      if (nw !== w || nh !== h || !paper.width || paper.style.width !== `${nw}px`) {
        w = nw; h = nh;
        const ratio = Math.min(3, (window.devicePixelRatio || 1) * 1.1);
        paper.width = Math.round(w * ratio); paper.height = Math.round(h * ratio);
        setStyle(paper, { width: w, height: h });
        setStyle(node, { width: w, height: h });
      }
      touch();
    },
    grow(u) { e = u; touch(); },
    draw(u) { drawn = u; touch(); },
    plant(u) { planted = u; touch(); },
    me(spot, away = false) {
      weak = away;
      aimed = spot ? { ...(spot.off ? put(spot.at) : spotAt(spot.p)), p: spot.p, off: spot.off } : null;
      if (!here || !aimed) here = aimed ? { ...aimed } : null;
      touch();
    },
    reroute(next) { lay(next); if (aimed) { aimed = null; here = null; } touch(); },
    focus(part) { now = part; touch(); },
    pan(dx, dy) { slide.x = dx; slide.y = dy; if (cam) paint(); },
    locate(at) {
      const q = put(at);
      return parts.map((_, k) => {
        let best = { gap: Infinity, d: 0, guess: false };
        let first = -1;
        let last = 0;
        for (let i = 0; i < line.length; i += 1) {
          const b = line[i];
          if (b.part !== k) continue;
          const a = line[i - 1] || b;
          if (first < 0) first = a.d;
          last = b.d;
          const dx = b.x - a.x; const dy = b.y - a.y; const size = dx * dx + dy * dy;
          const u = size ? Math.min(1, Math.max(0, ((q.x - a.x) * dx + (q.y - a.y) * dy) / size)) : 0;
          const gap = Math.hypot(q.x - a.x - dx * u, q.y - a.y - dy * u);
          if (gap < best.gap) best = { gap, d: mix(a.d, b.d, u), guess: b.guess };
        }
        return { p: total ? best.d / total : 1, part: k, gap: best.gap * metre, into: (best.d - first) * metre, long: (last - first) * metre, guess: best.guess };
      });
    },
    snap() { cam = aim(); paint(); },
    destroy() { closed = true; if (frame) cancelAnimationFrame(frame); base.destroy(); node.remove(); },
  };
}
