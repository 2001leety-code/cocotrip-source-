// 두 곳을 잇는 길을 폰 안에서 찾는다. 지도 그림이 쓰는 바로 그 조각(OpenFreeMap, OpenStreetMap 자료)의 길을 읽어 가장 짧은 길을 고른다.
// 길찾기 회사에 묻지 않으므로 손님이 어디서 어디로 가는지 아무 데도 보내지 않고, 값도 없고, 서버에 저장하지도 않는다.
// 신호등·공사는 모른다. 그래서 "이쪽으로 가면 된다"를 보여 주는 선이고, 걸리는 시간은 플랜의 값을 쓴다.

export type LngLat = [number, number];
export type WayBy = 'walk' | 'car';
/** 지도 조각에서 읽은 길 하나. */
export interface Street {
  cls: string;
  tunnel: boolean;
  lines: LngLat[][];
  /** 땅 위는 0. 육교와 고가는 위, 굴은 아래다. 높이가 다른 길은 끝에서만 만난다. */
  level?: number;
  /** 차가 갈 수 있는 쪽: 1 은 그린 쪽으로만, -1 은 거꾸로만. */
  oneway?: number;
  /** 걸어서 들어갈 수 없다. */
  noFoot?: boolean;
}
/** 찾은 길. loose 는 처음과 끝 토막이 길이 아니라 어림으로 이은 곧은 선이라는 뜻(담 안의 산책로, 공원 한가운데). */
export interface Way { path: LngLat[]; loose: [boolean, boolean] }

export const PLANET_URL = 'https://tiles.openfreemap.org/planet';
const MAX_TILES = 12;
const WAIT_MS = 8000;

// ── 자리 계산 ────────────────────────────────────────────────────────────────
const tileX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z;
const tileY = (lat: number, z: number) => ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * 2 ** z;
const lngOf = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
/** 두 점 사이(미터). 한국 안의 가까운 거리에서는 평평하게 재도 충분하다. */
export function metres(a: LngLat, b: LngLat): number {
  const cos = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((a[0] - b[0]) * 111320 * cos, (a[1] - b[1]) * 111200);
}

/** 두 곳을 넉넉히 덮는 조각들. 너무 많으면 한 단계 넓은 조각으로. 걷는 길은 골목이 있는 조각(14)만 쓴다. */
export function tilesFor(from: LngLat, to: LngLat, by: WayBy): { z: number; list: [number, number][] } | null {
  const far = metres(from, to);
  const pad = Math.max(250, far * 0.2);
  const dLat = pad / 111200;
  const dLng = pad / (111320 * Math.cos((from[1] * Math.PI) / 180));
  const west = Math.min(from[0], to[0]) - dLng; const east = Math.max(from[0], to[0]) + dLng;
  const south = Math.min(from[1], to[1]) - dLat; const north = Math.max(from[1], to[1]) + dLat;
  for (let z = 14; z >= (by === 'walk' ? 14 : 8); z -= 1) {
    const list: [number, number][] = [];
    for (let x = Math.floor(tileX(west, z)); x <= Math.floor(tileX(east, z)); x += 1) {
      for (let y = Math.floor(tileY(north, z)); y <= Math.floor(tileY(south, z)); y += 1) list.push([x, y]);
    }
    if (list.length <= MAX_TILES) return { z, list };
  }
  return null;
}

// ── 지도 조각 읽기(Mapbox Vector Tile, 길 층만) ──────────────────────────────
class Reader {
  private at = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  more() { return this.at < this.bytes.length; }
  int(): number {
    let out = 0; let size = 1; let byte: number;
    do {
      if (this.at >= this.bytes.length) throw new Error('map tile: cut short');
      byte = this.bytes[this.at];
      this.at += 1;
      out += (byte & 127) * size;
      size *= 128;
    } while (byte > 127);
    return out;
  }
  /** 작은 음수는 열 칸짜리 큰 수로 적혀 온다. 그때는 첫 칸만으로 되돌린다. */
  whole(): number { const from = this.at; const n = this.int(); return this.at - from === 10 ? (this.bytes[from] & 127) - 128 : n; }
  part(): Uint8Array { const n = this.int(); const out = this.bytes.subarray(this.at, this.at + n); this.at += n; return out; }
  skip(type: number) { if (type === 0) this.int(); else if (type === 2) { const n = this.int(); this.at += n; } else this.at += type === 5 ? 4 : 8; }
}
/** 칸마다 부른다. 읽었으면 true, 아니면 건너뛴다. */
function each(bytes: Uint8Array, take: (field: number, r: Reader) => boolean) {
  const r = new Reader(bytes);
  while (r.more()) { const tag = r.int(); if (!take(Math.floor(tag / 8), r)) r.skip(tag % 8); }
}
const signed = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);
/** 값 하나를 글자로. */
function valueOf(bytes: Uint8Array, text: TextDecoder): string {
  let v = '';
  each(bytes, (g, w) => {
    if (g === 1) v = text.decode(w.part());
    else if (g === 4 || g === 5) v = String(w.whole());
    else if (g === 6) v = String(signed(w.int()));
    else if (g === 7) v = w.int() ? '1' : '0';
    else return false;
    return true;
  });
  return v;
}
function levelOf(tags: Record<string, string>): number {
  const layer = Number(tags.layer);
  if (Number.isInteger(layer) && layer !== 0) return Math.max(-9, Math.min(9, layer));
  return tags.brunnel === 'bridge' ? 1 : tags.brunnel === 'tunnel' ? -1 : 0;
}

export function readStreets(bytes: Uint8Array, tile: { x: number; y: number; z: number }): Street[] {
  const text = new TextDecoder();
  const streets: Street[] = [];
  each(bytes, (field, r) => {
    if (field !== 3) return false;
    const layer = r.part();
    let name = '';
    let extent = 4096;
    const keys: string[] = [];
    const values: string[] = [];
    const features: Uint8Array[] = [];
    each(layer, (f, q) => {
      if (f === 1) name = text.decode(q.part());
      else if (f === 2) features.push(q.part());
      else if (f === 3) keys.push(text.decode(q.part()));
      else if (f === 4) values.push(valueOf(q.part(), text));
      else if (f === 5) extent = q.int();
      else return false;
      return true;
    });
    if (name !== 'transportation') return true;
    for (const feature of features) {
      let type = 0;
      const tags: Record<string, string> = {};
      let shape: Uint8Array | null = null;
      each(feature, (f, q) => {
        if (f === 3) type = q.int();
        else if (f === 2) { const t = new Reader(q.part()); while (t.more()) { const k = t.int(); tags[keys[k]] = values[t.int()]; } }
        else if (f === 4) shape = q.part();
        else return false;
        return true;
      });
      if (type !== 2 || !shape || tags.access === 'no') continue;
      const lines: LngLat[][] = [];
      const g = new Reader(shape);
      let x = 0; let y = 0;
      while (g.more()) {
        const command = g.int();
        const id = command % 8;
        if (id === 7) continue;
        for (let n = Math.floor(command / 8); n > 0; n -= 1) {
          x += signed(g.int()); y += signed(g.int());
          if (id === 1) lines.push([]);
          if (lines.length) lines[lines.length - 1].push([lngOf(tile.x + x / extent, tile.z), latOf(tile.y + y / extent, tile.z)]);
        }
      }
      streets.push({ cls: tags.class || '', tunnel: tags.brunnel === 'tunnel', lines, level: levelOf(tags), oneway: tags.oneway === '1' ? 1 : tags.oneway === '-1' ? -1 : 0, noFoot: tags.foot === 'no' });
    }
    return true;
  });
  return streets;
}

// ── 가장 짧은 길 ─────────────────────────────────────────────────────────────
/** 이 길들의 터널은 차만 다닌다고 본다. 지하도 같은 좁은 길의 굴은 걷는다. */
const CAR_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
const COST: Record<WayBy, Record<string, number>> = {
  walk: { pedestrian: 0.9, path: 0.95, minor: 1, tertiary: 1.05, secondary: 1.15, primary: 1.25, service: 1.3, track: 1.3 },
  car: { motorway: 0.55, trunk: 0.65, primary: 0.75, secondary: 0.85, tertiary: 1, minor: 1.3, service: 2 },
};
const CELL_M = 4.4; // 이 안의 두 점은 같은 자리로 본다(조각 끝에서 끊긴 길을 잇는다)
const REACH_M = 300; // 길에서 이보다 먼 곳은 잇지 않는다
const LOOSE_M = 8; // 길에서 이보다 먼 곳은 곧은 선으로 잇고, 어림이라고 알린다
const MAX_NODES = 400_000; // 느린 폰이 멈추지 않게

/** 길을 이어 놓은 그물. 점 번호로만 다룬다. 높이가 다른 길의 점은 자리가 같아도 다른 점이다. */
class Net {
  private readonly ids = new Map<number, number>();
  readonly at: LngLat[] = [];
  readonly next: number[][] = [];
  readonly cost: number[][] = [];
  private readonly level: number[] = [];
  /** 이 점을 지나는 길. 둘 이상이면 -1. */
  private readonly owner: number[] = [];
  private lines = 0;
  /** 지도에 적힌 점 그대로의 자리(약 0.5m). 육교의 끝과 보도가 정말 만나는 곳을 찾는다. */
  private readonly corners = new Map<string, number[]>();
  private readonly ends: { id: number; line: number; corner: string; level: number }[] = [];
  private readonly lngCell: number;
  private readonly latCell: number;
  private readonly cell: number;
  constructor(lat: number, cell: number) {
    this.cell = cell;
    this.latCell = cell / 111200;
    this.lngCell = cell / (111320 * Math.cos((lat * Math.PI) / 180));
  }
  /** 칸 번호. 한 칸 4m 로 한국을 덮어도 2의 53제곱을 넘지 않게 높이(-9~9)를 맨 앞에 둔다. */
  private key(p: LngLat, level: number, dx = 0, dy = 0) { return ((level + 9) * 2 ** 23 + Math.round(p[0] / this.lngCell) + dx) * 2 ** 24 + Math.round(p[1] / this.latCell) + dy; }
  private node(p: LngLat, level: number, line: number): number {
    const k = this.key(p, level);
    let id = this.ids.get(k);
    if (id === undefined) { id = this.at.length; this.ids.set(k, id); this.at.push(p); this.next.push([]); this.cost.push([]); this.level.push(level); this.owner.push(line); }
    else if (this.owner[id] !== line) this.owner[id] = -1;
    return id;
  }
  private link(a: number, b: number, cost: number, way = 0) {
    if (a === b) return;
    if (way >= 0) { this.next[a].push(b); this.cost[a].push(cost); }
    if (way <= 0) { this.next[b].push(a); this.cost[b].push(cost); }
  }
  private corner(p: LngLat, id: number): string {
    const k = `${Math.round((p[0] / this.lngCell) * 8)},${Math.round((p[1] / this.latCell) * 8)}`;
    const list = this.corners.get(k);
    if (!list) this.corners.set(k, [id]); else if (!list.includes(id)) list.push(id);
    return k;
  }
  add(line: LngLat[], factor: number, level = 0, way = 0) {
    this.lines += 1;
    const me = this.lines;
    const first = this.node(line[0], level, me);
    const head = this.corner(line[0], first);
    let last = first;
    let tail = head;
    for (let i = 1; i < line.length; i += 1) {
      const [a, b] = [line[i - 1], line[i]];
      const long = metres(a, b);
      const cuts = Math.max(1, Math.ceil(long / (this.cell * 3)));
      for (let c = 1; c <= cuts; c += 1) {
        const id = this.node([a[0] + ((b[0] - a[0]) * c) / cuts, a[1] + ((b[1] - a[1]) * c) / cuts], level, me);
        this.link(last, id, (long / cuts) * factor, way);
        last = id;
      }
      tail = this.corner(b, last);
    }
    this.ends.push({ id: first, line: me, corner: head, level }, { id: last, line: me, corner: tail, level });
  }
  /** 바로 옆 칸에 있는데 이어지지 않은 점을 잇는다(칸 경계에 걸린 네거리). */
  stitch() {
    const count = this.at.length;
    for (let id = 0; id < count; id += 1) {
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
        const other = this.ids.get(this.key(this.at[id], this.level[id], dx, dy));
        if (other === undefined || this.next[id].includes(other) || this.next[other].includes(id)) continue;
        const gap = metres(this.at[id], this.at[other]);
        if (gap < this.cell * 1.8) this.link(id, other, gap);
      }
    }
    // 높이가 다른 길은 한 길이 거기서 끝날 때만 만난다(육교의 끝, 육교로 오르는 계단의 끝). 같은 높이로 이어지는 길은 위아래로 스쳐 갈 뿐이다.
    for (const end of this.ends) {
      let goesOn = this.owner[end.id] === -1;
      let near = -1; let gap = this.cell * 1.8;
      for (let dx = -1; dx <= 1 && !goesOn; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const beside = this.ids.get(this.key(this.at[end.id], end.level, dx, dy));
          if (beside !== undefined && this.owner[beside] !== end.line) goesOn = true;
          const ground = end.level === 0 ? undefined : this.ids.get(this.key(this.at[end.id], 0, dx, dy));
          if (ground === undefined) continue;
          const d = metres(this.at[end.id], this.at[ground]);
          if (d < gap) { gap = d; near = ground; }
        }
      }
      if (goesOn) continue;
      const same = (this.corners.get(end.corner) || []).filter((id) => this.level[id] !== end.level);
      if (same.length) same.forEach((id) => this.link(end.id, id, 1));
      else if (near >= 0) this.link(end.id, near, gap);
    }
  }
  /** 거꾸로 가는 그물(어디에서 이 점으로 올 수 있는지). */
  flipped(): { at: LngLat[]; next: number[][]; cost: number[][] } {
    const next: number[][] = this.at.map(() => []);
    const cost: number[][] = this.at.map(() => []);
    this.next.forEach((list, a) => list.forEach((b, n) => { next[b].push(a); cost[b].push(this.cost[a][n]); }));
    return { at: this.at, next, cost };
  }
}
type Links = Pick<Net, 'at' | 'next' | 'cost'>;

/** 작은 것부터 꺼내는 줄(이진 힙). */
class Queue {
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];
  get size() { return this.ids.length; }
  push(id: number, key: number) {
    let i = this.ids.length;
    this.ids.push(id); this.keys.push(key);
    while (i > 0) { const up = (i - 1) >> 1; if (this.keys[up] <= key) break; this.ids[i] = this.ids[up]; this.keys[i] = this.keys[up]; i = up; }
    this.ids[i] = id; this.keys[i] = key;
  }
  pop(): number {
    const top = this.ids[0];
    const id = this.ids.pop()!; const key = this.keys.pop()!;
    const n = this.ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let down = 2 * i + 1;
        if (down >= n) break;
        if (down + 1 < n && this.keys[down + 1] < this.keys[down]) down += 1;
        if (this.keys[down] >= key) break;
        this.ids[i] = this.ids[down]; this.keys[i] = this.keys[down]; i = down;
      }
      this.ids[i] = id; this.keys[i] = key;
    }
    return top;
  }
}

function closest(net: Links, p: LngLat, only?: (id: number) => boolean): { id: number; gap: number } {
  let id = -1; let gap = Infinity;
  for (let i = 0; i < net.at.length; i += 1) {
    if (only && !only(i)) continue;
    const d = metres(p, net.at[i]);
    if (d < gap) { gap = d; id = i; }
  }
  return { id, gap };
}

/** 손가락이 멈추지 않게 가끔 쉰다. */
const breathe = () => new Promise<void>((done) => { setTimeout(done, 0); });

async function search(net: Links, start: number, goal: number, best: number): Promise<{ from: Int32Array; far: Float64Array; found: boolean }> {
  const far = new Float64Array(net.at.length).fill(Infinity);
  const from = new Int32Array(net.at.length).fill(-1);
  const done = new Uint8Array(net.at.length);
  const queue = new Queue();
  far[start] = 0;
  queue.push(start, 0);
  let steps = 0;
  while (queue.size > 0) {
    const id = queue.pop();
    if (done[id]) continue;
    done[id] = 1;
    if (id === goal) return { from, far, found: true };
    steps += 1;
    if (steps % 6000 === 0) await breathe();
    for (let n = 0; n < net.next[id].length; n += 1) {
      const to = net.next[id][n];
      const cost = far[id] + net.cost[id][n];
      if (cost < far[to]) { far[to] = cost; from[to] = id; queue.push(to, cost + metres(net.at[to], net.at[goal]) * best); }
    }
  }
  return { from, far, found: false };
}

/** 곧은 데의 점을 뺀다(더글러스-포이커). */
export function simplify(path: LngLat[], within: number): LngLat[] {
  if (path.length < 3) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = 1; keep[path.length - 1] = 1;
  const todo: [number, number][] = [[0, path.length - 1]];
  const kx = 111320 * Math.cos((path[0][1] * Math.PI) / 180);
  while (todo.length) {
    const [a, b] = todo.pop()!;
    const ax = path[a][0] * kx; const ay = path[a][1] * 111200;
    const dx = path[b][0] * kx - ax; const dy = path[b][1] * 111200 - ay;
    const size = dx * dx + dy * dy;
    let far = 0; let at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const px = path[i][0] * kx - ax; const py = path[i][1] * 111200 - ay;
      const u = size ? Math.min(1, Math.max(0, (px * dx + py * dy) / size)) : 0;
      const d = Math.hypot(px - dx * u, py - dy * u);
      if (d > far) { far = d; at = i; }
    }
    if (far > within) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return path.filter((_, i) => keep[i]);
}

/** 길들 위에서 가장 짧은 길. 못 찾으면 null. 처음과 끝은 준 자리 그대로다. */
export async function findWay(streets: Street[], from: LngLat, to: LngLat, by: WayBy, z = 14): Promise<Way | null> {
  const cost = COST[by];
  const net = new Net(from[1], CELL_M * 2 ** (14 - z));
  let count = 0;
  for (const street of streets) {
    const factor = cost[street.cls];
    if (factor === undefined || (by === 'walk' && (street.noFoot || (street.tunnel && CAR_ROADS.has(street.cls))))) continue;
    for (const line of street.lines) if (line.length > 1) net.add(line, factor, street.level || 0, by === 'car' ? street.oneway || 0 : 0);
    if (net.at.length > MAX_NODES) return null;
    count += 1;
    if (count % 800 === 0) await breathe();
  }
  if (net.at.length < 2) return null;
  net.stitch();
  await breathe();
  const reach = REACH_M * 2 ** (14 - z);
  const best = Math.min(...Object.values(cost));
  let start = closest(net, from);
  let goal = closest(net, to);
  let run = await search(net, start.id, goal.id, best);
  if (!run.found) {
    // 궁 안의 산책로처럼 바깥 길과 끊긴 곳: 닿을 수 있는 점 가운데 가장 가까운 곳까지.
    const near = closest(net, to, (id) => run.far[id] < Infinity);
    if (near.gap <= reach) { goal = near; run = await search(net, start.id, goal.id, best); }
    else {
      const back = await search(net.flipped(), goal.id, start.id, best);
      start = closest(net, from, (id) => back.far[id] < Infinity);
      run = await search(net, start.id, goal.id, best);
    }
  }
  if (!run.found || start.gap > reach || goal.gap > reach) return null;
  const path: LngLat[] = [];
  for (let id = goal.id; id >= 0; id = run.from[id]) path.push(net.at[id]);
  path.reverse();
  if (path.length < 2) return null;
  const line = simplify(path, 2.5 * 2 ** (14 - z));
  const straight = metres(from, to);
  // 어림으로 이은 토막이 반을 넘으면 길을 찾은 것이 아니다. 차가 네 배를 돌아가면 엉뚱한 차선에서 떠난 것이다.
  if (start.gap + goal.gap > Math.max(60, straight / 2)) return null;
  if (by === 'car' && line.reduce((sum, p, i) => sum + (i ? metres(line[i - 1], p) : 0), 0) > Math.max(2000, straight * 4)) return null;
  if (start.gap > LOOSE_M) line.unshift(from);
  if (goal.gap > LOOSE_M) line.push(to);
  return { path: line, loose: [start.gap > LOOSE_M, goal.gap > LOOSE_M] };
}

// ── 받아 오기 ────────────────────────────────────────────────────────────────
let template: Promise<string | null> | null = null;
function tileTemplate(): Promise<string | null> {
  if (!template) {
    const stop = new AbortController();
    const late = setTimeout(() => stop.abort(), 8000);
    const asking = fetch(PLANET_URL, { signal: stop.signal }).then((res) => (res.ok ? res.json() : null)).then((json) => {
      const url: unknown = json && Array.isArray(json.tiles) ? json.tiles[0] : null;
      return typeof url === 'string' && url.startsWith('https://tiles.openfreemap.org/') ? url : null;
    }).catch(() => null).finally(() => clearTimeout(late));
    template = asking;
    void asking.then((url) => { if (!url) template = null; }); // 실패는 기억하지 않는다. 인터넷이 돌아오면 다시 묻는다.
  }
  return template;
}

const known = new Map<string, Promise<Way | null>>();
const KEEP = 60;

async function look(from: LngLat, to: LngLat, by: WayBy): Promise<Way | null> {
  const need = tilesFor(from, to, by);
  if (!need) return null;
  const url = await tileTemplate();
  if (!url) return null;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const streets: Street[] = [];
    const tiles = await Promise.all(need.list.map(async ([x, y]) => {
      const res = await fetch(url.replace('{z}', String(need.z)).replace('{x}', String(x)).replace('{y}', String(y)), { signal: stop.signal });
      if (!res.ok) throw new Error(`map tile ${res.status}`);
      return { x, y, bytes: new Uint8Array(await res.arrayBuffer()) };
    }));
    for (const { x, y, bytes } of tiles) { streets.push(...readStreets(bytes, { x, y, z: need.z })); await breathe(); }
    return await findWay(streets, from, to, by, need.z);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 두 곳을 잇는 길. 던지지 않는다. 모르면 null(화면이 곧은 점선으로 잇는다). 찾은 길은 60개까지 기억한다. */
export function streetWay(from: LngLat, to: LngLat, by: WayBy): Promise<Way | null> {
  const key = [by, ...from, ...to].map((v) => (typeof v === 'number' ? v.toFixed(5) : v)).join(',');
  let way = known.get(key);
  if (!way) {
    way = look(from, to, by);
    known.set(key, way);
    if (known.size > KEEP) known.delete(known.keys().next().value!);
    void way.then((found) => { if (!found) known.delete(key); });
  }
  return way;
}
