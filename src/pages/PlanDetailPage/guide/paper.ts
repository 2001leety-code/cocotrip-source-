// 하루 안내의 재료: 글자 크기 맞추기, 어디로든 옮겨 가는 사진(또는 한글 간판) 한 장, 자리 계산.
import { make, mix, setStyle } from './engine';
import type { GuidePhoto, GuidePlace } from './types';

/** 화면은 언제나 가로 390으로 그리고 통째로 늘이거나 줄인다. */
export const STAGE_W = 390;

export const FONT = {
  title: (px: number) => `400 ${px}px PgTitle, Italiana, Georgia, serif`,
  plain: (px: number) => `800 ${px}px "Noto Sans KR", "Apple SD Gothic Neo", "Noto Sans JP", "Noto Sans SC", Lato, sans-serif`,
  korean: (px: number) => `900 ${px}px "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`,
  lato: (px: number) => `900 ${px}px Lato, "Noto Sans KR", "Noto Sans JP", "Noto Sans SC", "Apple SD Gothic Neo", sans-serif`,
  narrow: (px: number) => `700 ${px}px "Barlow Condensed", "Noto Sans KR", "Noto Sans JP", "Noto Sans SC", sans-serif`,
  wide: (px: number) => `400 ${px}px Anton, Impact, sans-serif`,
  marker: (px: number) => `400 ${px}px "Covered By Your Grace", "Noto Sans KR", "Noto Sans JP", "Noto Sans SC", cursive`,
} as const;

let pen: CanvasRenderingContext2D | null | undefined;
export function textWidth(text: string, font: string): number {
  if (pen === undefined) {
    try { pen = document.createElement('canvas').getContext('2d'); } catch { pen = null; }
  }
  const px = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] || 16);
  if (!pen) return [...text].reduce((w, c) => w + (/[\u1100-\uffff]/.test(c) ? px : px * 0.55), 0);
  pen.font = font;
  return pen.measureText(text).width;
}

export interface FitOptions { font: (px: number) => string; width: number; height?: number; max: number; min: number; lines?: number; leading?: number }

/** 줄 수와 글자 크기를 함께 고른다. 낱말은 되도록 자르지 않는다. */
export function fitText(text: string, { font, width, height = Infinity, max, min, lines = 2, leading = 1.1 }: FitOptions): { lines: string[]; size: number } {
  const clean = text.trim();
  const words = clean.split(/\s+/);
  const byWord = pick(words, ' ');
  if (byWord.size >= min) return byWord;
  // 낱말 하나가 너무 길면 글자 사이에서라도 나눈다.
  const byLetter = pick([...clean], '');
  return byLetter.size > byWord.size * 1.15 ? byLetter : { ...byWord, size: Math.max(min * 0.6, byWord.size) };

  function pick(parts: string[], glue: string) {
    const measure = (from: number, to: number) => textWidth(parts.slice(from, to).join(glue), font(100));
    let best = { lines: [clean], size: 0 };
    for (let count = 1; count <= Math.min(lines, parts.length); count += 1) {
      const cuts = split(parts.length, count, measure);
      const widest = Math.max(...cuts.map(([a, b]) => measure(a, b)), 1);
      const size = Math.min(max, (width / widest) * 98, height / (count * leading));
      if (size > best.size * 1.08) best = { lines: cuts.map(([a, b]) => parts.slice(a, b).join(glue)), size };
    }
    return best;
  }
}

/** n 조각을 k 줄로 나누되 가장 긴 줄이 가장 짧게. */
function split(n: number, k: number, measure: (a: number, b: number) => number): [number, number][] {
  if (k <= 1) return [[0, n]];
  let best: [number, number][] = [[0, n]];
  let least = Infinity;
  for (let at = 1; at <= n - k + 1; at += 1) {
    const rest = split(n - at, k - 1, (a, b) => measure(a + at, b + at));
    const widest = Math.max(measure(0, at), ...rest.map(([a, b]) => measure(a + at, b + at)));
    if (widest < least) { least = widest; best = [[0, at], ...rest.map(([a, b]) => [a + at, b + at] as [number, number])]; }
  }
  return best;
}

export interface Rect { x: number; y: number; w: number; h: number; /** 기울기(도) */ r: number; /** 흰 테두리 */ b: number }
export const mixRect = (a: Rect, b: Rect, u: number): Rect => ({
  x: mix(a.x, b.x, u), y: mix(a.y, b.y, u), w: mix(a.w, b.w, u), h: mix(a.h, b.h, u), r: mix(a.r, b.r, u), b: mix(a.b, b.b, u),
});

export interface Card { node: HTMLElement; rect: Rect; set: (r: Rect) => void }

const SIGN = 300;

/** 사진 한 장. 사진이 없으면 한글 이름을 크게 적은 간판. 휘지 않게 잘라서 보여 준다. */
export function makeCard(place: GuidePlace, photo: GuidePhoto | null, small: boolean): Card {
  const node = make(null, { cls: 'pg-lay pg-card', attrs: { 'aria-hidden': 'true' } });
  const paper = make(node, { cls: 'pg-paper' });
  let fill: HTMLElement | null = null;
  let face: HTMLElement;
  let bw = SIGN;
  let bh = SIGN;
  const sign = () => {
    fill = make(node, { cls: `pg-paper pg-sign${place.kind === 'eat' || place.kind === 'cafe' ? ' pg-sign-eat' : ''}` });
    const text = fitText(place.nameKo || place.name, { font: FONT.korean, width: 264, height: 236, max: 100, min: 34, lines: 3, leading: 1.12 });
    bw = SIGN;
    bh = text.lines.length * text.size * 1.12 + 52;
    face = make(node, { cls: 'pg-face', style: { width: bw, height: bh } });
    make(face, { cls: 'pg-sign-text', text: text.lines.join('\n'), style: { fontSize: text.size } });
  };
  if (photo) {
    bw = STAGE_W;
    bh = (STAGE_W * photo.height) / photo.width;
    const image = make(node, { tag: 'img', cls: 'pg-face', style: { width: bw, height: bh }, attrs: { alt: '', draggable: 'false', decoding: 'async' } }) as HTMLImageElement;
    face = image;
    // 인터넷이 끊겨 사진이 오지 않으면 한글 간판으로 바꾼다.
    image.onerror = () => { image.remove(); sign(); card.set(card.rect); };
    image.src = small ? photo.small : photo.src;
  } else sign();
  const focus = photo ? photo.focus : [0.5, 0.5];

  const card: Card = {
    node,
    rect: { x: 0, y: 0, w: 10, h: 10, r: 0, b: 0 },
    set(r) {
      card.rect = r;
      const scale = fill ? Math.min(r.w / bw, r.h / bh) : Math.max(r.w / bw, r.h / bh);
      const vw = fill ? bw : r.w / scale;
      const vh = fill ? bh : r.h / scale;
      const left = Math.max(0, Math.min(bw - vw, bw * focus[0] - vw / 2));
      const top = Math.max(0, Math.min(bh - vh, bh * focus[1] - vh / 2));
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const spin = `translate(${cx}px,${cy}px) rotate(${r.r}deg)`;
      setStyle(face, {
        clipPath: fill ? 'none' : `inset(${top}px ${bw - left - vw}px ${bh - top - vh}px ${left}px)`,
        transform: `${spin} scale(${scale}) translate(${-left - vw / 2}px,${-top - vh / 2}px)`,
      });
      if (fill) setStyle(fill, { transform: `${spin} scale(${r.w / 100},${r.h / 100}) translate(-50px,-50px)` });
      setStyle(paper, {
        visibility: r.b > 0.4 ? 'visible' : 'hidden',
        transform: `${spin} scale(${(r.w + 2 * r.b) / 100},${(r.h + 2 * r.b) / 100}) translate(-50px,-50px)`,
      });
    },
  };
  return card;
}

const TILT = [-3.4, 1.6, 2.4, -2.2, -1.2, 3.6];
const TOP = 118;
/** 수첩 아래쪽에 비워 두는 자리: 빨간 단추와 전체 일정 줄. */
const BOTTOM = 152;

/** 곳 수에 맞춰 수첩의 칸을 나눈다. */
export function slotRect(i: number, count: number, H: number): Rect {
  const cols = count <= 2 ? 1 : count <= 6 ? 2 : count <= 12 ? 3 : 4;
  const rows = Math.ceil(count / cols);
  const pitch = (H - TOP - BOTTOM) / rows;
  const label = cols === 1 ? 66 : cols === 2 ? 64 : 50;
  const h = Math.max(30, Math.min(pitch - label, count === 1 ? 300 : cols === 1 ? 240 : 200));
  const cell = (STAGE_W - 20) / cols;
  const w = Math.min(count === 1 ? 300 : cols === 1 ? 236 : cols === 2 ? 142 : cell - 26, h * 1.9);
  const col = i % cols;
  const row = Math.floor(i / cols);
  // 마지막 줄이 덜 차면 가운데로 모은다.
  const inRow = Math.min(cols, count - row * cols);
  const shift = cols > 2 ? ((cols - inRow) * cell) / 2 : 0;
  return {
    x: 10 + shift + col * cell + (cell - w) / 2,
    y: TOP + 10 + (count === 1 ? Math.max(0, pitch - label - h) / 3 : 0) + row * pitch + (cols === 2 && col ? 9 : 0),
    w, h, r: TILT[i % 6] * (cols > 2 ? 0.7 : 1), b: cols > 2 ? 4 : 6,
  };
}
export const slotLabelSize = (count: number) => (count <= 6 ? 16 : count <= 12 ? 13 : 11);
