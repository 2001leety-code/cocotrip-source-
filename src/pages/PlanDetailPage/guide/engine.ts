// 하루 안내의 움직임. 시계 하나(requestAnimationFrame)로만 움직이고, 움직일 것이 없으면 시계도 쉰다.
// 글은 모두 textContent 로만 넣는다 — 플랜의 글은 AI 와 바깥 자료에서 온 것이라 태그로 읽히면 안 된다.

/** 우리 영상의 기준 박자(분당 122). 한 박자의 초. */
export const BEAT = 60 / 122;

type Ease = (u: number) => number;

function bezier(a: number, b: number, c: number, d: number): Ease {
  return (u) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let t = u;
    for (let i = 0; i < 18; i += 1) {
      t = (lo + hi) / 2;
      const x = 3 * a * t * (1 - t) ** 2 + 3 * c * t * t * (1 - t) + t ** 3;
      if (x < u) lo = t; else hi = t;
    }
    return 3 * b * t * (1 - t) ** 2 + 3 * d * t * t * (1 - t) + t ** 3;
  };
}

export const EASE = {
  in: bezier(0.16, 1, 0.3, 1),
  inOut: bezier(0.77, 0, 0.175, 1),
  out: bezier(0.7, 0, 0.84, 0),
  pop: bezier(0.34, 1.56, 0.64, 1),
  line: ((u) => u) as Ease,
  stamp: ((u) => (u < 0.45 ? (u / 0.45) ** 2 : 1 - 0.1 * Math.sin(((u - 0.45) / 0.55) * Math.PI))) as Ease,
};

export interface Clock {
  /** 초 동안 0→1. 움직임을 줄인 기기에서는 바로 1. 화면이 닫히면 끝까지 간 것으로 친다. */
  tween: (seconds: number, draw: (u: number) => void, ease?: Ease, wait?: number) => Promise<void>;
  rest: (seconds: number) => Promise<void>;
  /** 지금 움직이는 것을 모두 끝으로 보낸다(손님이 화면을 눌러 재촉할 때). */
  hurry: () => void;
  /** 하던 움직임을 버린다. 기다리던 다음 일도 일어나지 않는다(뒤로 가기, 화면 돌리기). */
  abandon: () => void;
  stop: () => void;
}

export function createClock(isStill: () => boolean): Clock {
  let time = 0;
  let last = 0;
  let frame = 0;
  let closed = false;
  const running = new Set<(t: number) => void>();

  const tick = (now: number) => {
    // 탭이 가려졌다 돌아와도 한 번에 건너뛰지 않는다. 느린 폰에서 그림이 드문드문 그려져도 걸리는 시간은 늘어나지 않는다.
    time += Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    for (const run of [...running]) run(time);
    frame = running.size > 0 && !closed ? requestAnimationFrame(tick) : 0;
  };
  const wake = () => {
    if (frame || closed) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const tween: Clock['tween'] = (seconds, draw, ease = EASE.in, wait = 0) => new Promise((done) => {
    if (closed || isStill()) { draw(1); done(); return; }
    const from = time + wait;
    draw(ease(0));
    const run = (t: number) => {
      const u = (t - from) / seconds;
      if (u < 0) return;
      draw(ease(Math.min(1, u)));
      if (u >= 1) { running.delete(run); done(); }
    };
    running.add(run);
    wake();
  });
  return {
    tween,
    rest: (seconds) => tween(isStill() ? 0.01 : seconds, () => {}, EASE.line),
    hurry: () => { for (const run of [...running]) run(Infinity); },
    abandon: () => running.clear(),
    stop: () => { closed = true; if (frame) cancelAnimationFrame(frame); frame = 0; running.clear(); },
  };
}

export const mix = (a: number, b: number, u: number) => a + (b - a) * u;

type Style = Partial<Record<string, string | number>>;
const UNITLESS = new Set(['opacity', 'zIndex', 'fontWeight', 'lineHeight']);

export function setStyle(node: HTMLElement | SVGElement, style: Style): void {
  for (const [key, value] of Object.entries(style)) {
    if (value === undefined) continue;
    const text = typeof value === 'number' && !UNITLESS.has(key) ? `${value}px` : String(value);
    (node.style as unknown as Record<string, string>)[key] = text;
  }
}

export interface MakeOptions {
  tag?: string;
  cls?: string;
  /** 글자 그대로 들어간다(태그로 읽히지 않는다). */
  text?: string;
  style?: Style;
  attrs?: Record<string, string>;
}

export function make(parent: Element | null, { tag = 'div', cls = '', text, style, attrs }: MakeOptions = {}): HTMLElement {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  if (style) setStyle(node, style);
  if (attrs) for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (tag === 'button') node.setAttribute('type', 'button');
  if (parent) parent.appendChild(node);
  return node;
}
