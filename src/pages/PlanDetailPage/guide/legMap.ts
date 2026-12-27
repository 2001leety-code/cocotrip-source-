// 하루 안내 화면 안의 지도(시안). 종이 지도 한 장 위에 갈 길, 손님의 점, 목적지 사진을 그린다.
// 손님의 위치는 이 파일 밖으로 나가지 않는다: 점을 그리고 남은 길을 재는 데만 쓰고, 저장하거나 보내지 않는다.
import { make, mix, setStyle } from './engine';

export type LngLat = [number, number];
export interface MapSheet { src: string; w: number; h: number; sw: LngLat; ne: LngLat; /** 바깥을 채우는 넓은 지도. */ wide?: { src: string; sw: LngLat; ne: LngLat }; labels: { at: LngLat; text: string; kind: 'place' | 'station' | 'water' }[] }
export interface MapPart { kind: 'walk' | 'subway' | 'bus' | 'car'; path: LngLat[]; color?: string; /** 지금 할 일 한 줄. */ now?: string }
export interface MapRoute { sheet: MapSheet; parts: MapPart[]; others?: { at: LngLat; done: boolean }[] }

interface Pt { x: number; y: number }
interface Cam extends Pt { k: number; tilt: number; turn: number; ax: number; ay: number }
const DEPTH = 760;
const RED = '#c23b2a';
const GREEN = '#1c6b57';

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const nearest = (from: number, to: number) => from + (((to - from + Math.PI * 3) % (Math.PI * 2)) - Math.PI);

export interface LegMapOptions {
  route: MapRoute;
  /** 점 옆의 말("나"). */
  you: string;
  /** 목적지에 세우는 사진(또는 간판). */
  goal: HTMLElement;
  font: string;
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
  /** 손님이 온 만큼(0~1). null 이면 점을 그리지 않는다. */
  me: (p: number | null, hidden?: boolean) => void;
  /** 손가락으로 민 만큼(화면 px). 놓으면 돌아온다. */
  pan: (dx: number, dy: number) => void;
  /** 처음 볼 자리: 하루 전체. */
  sky: (u: number) => void;
  /** 온 만큼에 맞는 조각 번호. */
  partAt: (p: number) => number;
  /** 카메라를 바로 제자리로. */
  snap: () => void;
  destroy: () => void;
}

export function createLegMap({ route, you, goal, font }: LegMapOptions): LegMap {
  const { sheet } = route;
  const node = make(null, { cls: 'pg-mapwin', attrs: { 'aria-hidden': 'true' } });
  const image = make(node, { cls: 'pg-map-img', style: { width: sheet.w, height: sheet.h } });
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

  const y0 = mercY(sheet.ne[1]);
  const y1 = mercY(sheet.sw[1]);
  const put = ([lng, lat]: LngLat): Pt => ({ x: ((lng - sheet.sw[0]) / (sheet.ne[0] - sheet.sw[0])) * sheet.w, y: ((mercY(lat) - y0) / (y1 - y0)) * sheet.h });
  if (sheet.wide) {
    const a = put([sheet.wide.sw[0], sheet.wide.ne[1]]);
    const b = put([sheet.wide.ne[0], sheet.wide.sw[1]]);
    make(image, { tag: 'img', cls: 'pg-map-far', style: { left: `${a.x}px`, top: `${a.y}px`, width: `${b.x - a.x}px`, height: `${b.y - a.y}px` }, attrs: { alt: '', src: sheet.wide.src, draggable: 'false' } });
  }
  make(image, { tag: 'img', cls: sheet.wide ? 'pg-map-near pg-map-soft' : 'pg-map-near', attrs: { alt: '', src: sheet.src, draggable: 'false' } });
  // 길을 고르게 나눈 점들. 조각이 바뀌는 자리를 함께 적어 둔다.
  const line: (Pt & { part: number; d: number })[] = [];
  let total = 0;
  route.parts.forEach((part, k) => part.path.map(put).forEach((q, n, all) => {
    const from = n > 0 ? all[n - 1] : line[line.length - 1];
    const gap = from ? Math.hypot(q.x - from.x, q.y - from.y) : 0;
    const cuts = Math.max(1, Math.ceil(gap / 10));
    for (let c = 1; c <= cuts; c += 1) {
      const at = from ? { x: mix(from.x, q.x, c / cuts), y: mix(from.y, q.y, c / cuts) } : q;
      total += gap / cuts;
      line.push({ ...at, part: k, d: total });
    }
  }));
  const spotAt = (p: number) => {
    const want = Math.min(1, Math.max(0, p)) * total;
    let i = line.findIndex((q) => q.d >= want);
    if (i < 0) i = line.length - 1;
    const b = line[i];
    const a = line[Math.max(0, i - 1)];
    const u = b.d > a.d ? (want - a.d) / (b.d - a.d) : 1;
    return { x: mix(a.x, b.x, u), y: mix(a.y, b.y, u), part: b.part, i };
  };
  /** 앞으로 갈 쪽. 조금 앞을 보아 모퉁이에서 휙 돌지 않는다. */
  const headingAt = (p: number, look: number) => { const a = spotAt(p); const b = spotAt(p + look / total); const c = p + look / total > 1 ? spotAt(1 - look / total) : a; return Math.atan2(b.x - c.x, -(b.y - c.y)); };
  const start = line[0];
  const end = line[line.length - 1];
  const names = sheet.labels.map((l) => ({ ...put(l.at), text: l.text, kind: l.kind }));
  const others = (route.others || []).map((o) => ({ ...put(o.at), done: o.done }));

  let w = 390;
  let h = 400;
  let inset = { top: 0, bottom: 0 };
  let e = 0;
  let drawn = 0;
  let planted = 0;
  let here: number | null = null;
  let hidden = false;
  let high = 0;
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
    const roomH = Math.max(120, h - inset.top - inset.bottom - 142);
    const k = Math.min(1.25, roomW / Math.max(1, right - left), roomH / Math.max(1, low - top));
    const cx = (left + right) / 2; const cy = (top + low) / 2;
    return { x: cx * cos + cy * sin, y: -cx * sin + cy * cos, k, tilt: 0, turn, ax: w / 2, ay: inset.top + 104 + roomH / 2 };
  }
  const goalUp = Math.atan2(end.x - start.x, -(end.y - start.y));
  function aim(): Cam {
    const p = here === null ? 0 : here;
    const a = whole(line, goalUp);
    const at = spotAt(p);
    const near: Cam = { x: at.x, y: at.y, k: 1.15, tilt: 50, turn: nearest(goalUp, headingAt(p, 90)), ax: w / 2, ay: inset.top + (h - inset.top - inset.bottom) * 0.72 };
    const far = high > 0 ? whole([...line, ...others], 0) : a;
    const blend = (c: Cam, d: Cam, u: number): Cam => ({ x: mix(c.x, d.x, u), y: mix(c.y, d.y, u), k: Math.exp(mix(Math.log(c.k), Math.log(d.k), u)), tilt: mix(c.tilt, d.tilt, u), turn: mix(c.turn, nearest(c.turn, d.turn), u), ax: mix(c.ax, d.ax, u), ay: mix(c.ay, d.ay, u) });
    const low = blend(a, near, e);
    return high > 0 ? blend(low, far, high) : low;
  }
  function project(c: Cam, q: Pt): { x: number; y: number; f: number } {
    const dx = (q.x - c.x) * c.k; const dy = (q.y - c.y) * c.k;
    const cos = Math.cos(-c.turn); const sin = Math.sin(-c.turn);
    const X = dx * cos - dy * sin; const Y = dx * sin + dy * cos;
    const t = (c.tilt * Math.PI) / 180;
    const f = DEPTH / Math.max(40, DEPTH - Y * Math.sin(t));
    return { x: c.ax + slide.x + X * f, y: c.ay + slide.y + Y * Math.cos(t) * f, f };
  }
  function paint() {
    const c = cam!;
    setStyle(image, { transform: `translate(${c.ax + slide.x}px,${c.ay + slide.y}px) perspective(${DEPTH}px) rotateX(${c.tilt}deg) rotate(${-c.turn}rad) scale(${c.k}) translate(${-c.x}px,${-c.y}px)` });
    setStyle(fog, { opacity: Math.min(1, c.tilt / 40) });
    if (!pen) return;
    const ratio = paper.width / w;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.lineCap = 'round';
    pen.lineJoin = 'round';
    const pts = line.map((q) => ({ ...project(c, q), d: q.d, part: q.part }));
    const reach = drawn * total;
    const gone = here === null ? -1 : here * total;
    const run = (from: number, to: number, width: number, color: (part: number) => string, dash: number[] = []) => {
      pen.setLineDash(dash);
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
    const tint = (part: number) => { const piece = route.parts[part]; return piece.color || (piece.kind === 'car' ? '#2b2a28' : RED); };
    run(0, reach, 17, () => '#2b2a2826');
    run(0, reach, 14, () => '#fffdf8');
    // 온 길은 도장과 같은 초록 점선, 남은 길은 빨간 단추와 같은 빨강.
    if (gone > 0) run(0, Math.min(gone, reach), 6, () => GREEN, [0.1, 11]);
    run(Math.max(0, gone), reach, 8.5, tint, route.parts[0].kind === 'car' ? [15, 13] : []);
    pen.setLineDash([]);
    // 갈아타는 곳
    pts.forEach((q, n) => { if (n > 0 && q.d <= reach && q.part !== pts[n - 1].part && route.parts[q.part].kind !== 'car') { pen.beginPath(); pen.arc(q.x, q.y, 8 * q.f, 0, 7); pen.fillStyle = '#fffdf8'; pen.fill(); pen.lineWidth = 4 * q.f; pen.strokeStyle = '#2b2a28'; pen.stroke(); } });
    const s = project(c, start);
    pen.beginPath(); pen.arc(s.x, s.y, 9 * s.f, 0, 7); pen.fillStyle = GREEN; pen.fill(); pen.lineWidth = 4 * s.f; pen.strokeStyle = '#fffdf8'; pen.stroke();
    others.forEach((o) => { const q = project(c, o); pen.beginPath(); pen.arc(q.x, q.y, 7, 0, 7); pen.fillStyle = o.done ? GREEN : '#fffdf8'; pen.fill(); pen.lineWidth = 3; pen.strokeStyle = o.done ? '#fffdf8' : '#8a7a60'; pen.stroke(); });
    // 이름은 돌려도 똑바로. 겹치면 뒤의 것을 뺀다.
    const g = project(c, end);
    const taken: [number, number, number, number][] = [[g.x - 46, g.y - 104, g.x + 46, g.y + 10]];
    if (here !== null) { const m = project(c, spotAt(here)); taken.push([m.x - 26, m.y - 26, m.x + 62, m.y + 26]); }
    names.forEach((l) => {
      const q = project(c, l);
      if (q.f < 0.5 || q.x < -40 || q.x > w + 40 || q.y < inset.top + (route.parts.some((part) => part.now) ? 62 : 12) || q.y > h - inset.bottom + 40) return;
      const size = l.kind === 'station' ? 13 : 13.5;
      pen.font = `800 ${size}px ${font}`;
      const half = pen.measureText(l.text).width / 2 + 4;
      const box: [number, number, number, number] = [q.x - half, q.y - 9, q.x + half, q.y + 9];
      if (taken.some((t) => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1])) return;
      taken.push(box);
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.lineWidth = 4.5;
      pen.strokeStyle = '#f7f1e4';
      pen.strokeText(l.text, q.x, q.y);
      pen.fillStyle = l.kind === 'station' ? '#2b59a8' : l.kind === 'water' ? '#4f7f88' : '#5a5042';
      pen.fillText(l.text, q.x, q.y);
    });
    const size = mix(1, Math.min(1.25, Math.max(0.6, g.f)), Math.min(1, c.tilt / 30));
    setStyle(pin, { opacity: planted > 0.02 ? 1 : 0, transform: `translate(${g.x}px,${g.y}px) scale(${size * planted})` });
    if (here === null) setStyle(dot, { opacity: 0 });
    else {
      const m = project(c, spotAt(here));
      const face = headingAt(here, 40) - c.turn;
      setStyle(dot, { opacity: 1, transform: `translate(${m.x}px,${m.y}px)` });
      setStyle(beam, { transform: `rotate(${face}rad)`, opacity: hidden ? 0 : 1 });
      dot.classList.toggle('pg-map-lost', hidden);
    }
  }
  function tick(now: number) {
    frame = 0;
    if (closed) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    const want = aim();
    if (!cam) cam = want;
    // 카메라는 살짝 늦게 따라온다.
    const u = 1 - Math.exp(-dt * 7);
    const old = cam;
    cam = { x: mix(old.x, want.x, u), y: mix(old.y, want.y, u), k: mix(old.k, want.k, u), tilt: mix(old.tilt, want.tilt, u), turn: mix(old.turn, nearest(old.turn, want.turn), 1 - Math.exp(-dt * 3.2)), ax: mix(old.ax, want.ax, u), ay: mix(old.ay, want.ay, u) };
    paint();
    const still = Math.hypot(cam.x - want.x, cam.y - want.y) * cam.k < 0.2 && Math.abs(cam.k - want.k) < 0.001 && Math.abs(cam.tilt - want.tilt) < 0.05 && Math.abs(nearest(cam.turn, want.turn) - cam.turn) < 0.001 && Math.abs(cam.ay - want.ay) < 0.2;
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
    me(p, away = false) { here = p; hidden = away; touch(); },
    pan(dx, dy) { slide.x = dx; slide.y = dy; if (cam) paint(); },
    sky(u) { high = u; touch(); },
    partAt: (p) => spotAt(p).part,
    snap() { cam = aim(); paint(); },
    destroy() { closed = true; if (frame) cancelAnimationFrame(frame); node.remove(); },
  };
}
