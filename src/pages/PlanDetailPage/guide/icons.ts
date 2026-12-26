// 하루 안내의 그림 기호. 이 파일에 적힌 고정된 글자만 그림으로 바꾼다 — 플랜에서 온 글은 절대 넣지 않는다.
const INK = '#2b2a28';
const PAPER = '#f4efe7';
const FOOT = 'M9 8c5 0 7 5 6.500 11l-1 7H5.500l-1-7C4 13 5 8 9 8zM5.800 29h8.200c0 5-1.400 8-4.200 8s-4-3-4-8z';
const CAR = '<path d="M26 1h12v6H26z" fill="C"/><path d="M18 8h26l9 9 8 2q2 1 2 4v6H1v-8q0-3 3-4l7-1z" fill="F" stroke="C" stroke-width="2.500"/><path d="M20 11h10v6H14zM33 11h9l6 6H33z" fill="C"/><circle cx="15" cy="28" r="5.500" fill="C"/><circle cx="49" cy="28" r="5.500" fill="C"/>';

/** [viewBox, 그림]. C 는 그 자리에서 정한 색으로 바뀐다. */
const SHAPES = {
  arrow: ['0 0 44 38', '<path d="M2 14h20V3l20 16-20 16V24H2z" fill="C"/>'],
  flag: ['0 0 60 60', '<path d="M14 6v50" stroke="C" stroke-width="6" stroke-linecap="round"/><path d="M17 8h34l-9 12 9 12H17z" fill="C"/>'],
  bus: ['0 0 30 32', `<path d="M5 3h20q3 0 3 3v18q0 2-2 2v3h-5v-3H9v3H4v-3q-2 0-2-2V6q0-3 3-3z" fill="C"/><path d="M5.500 7h19v9h-19z" fill="B"/><circle cx="8" cy="21" r="1.900" fill="B"/><circle cx="22" cy="21" r="1.900" fill="B"/>`],
  foot: ['0 0 40 46', `<g fill="C"><path d="${FOOT}"/><path transform="translate(18 -7)" d="${FOOT}"/></g>`],
  walk: ['0 0 40 46', `<g fill="C"><path d="${FOOT}"/><path transform="translate(18 -7)" d="${FOOT}"/></g>`],
  pin: ['0 0 30 32', '<path d="M15 1a11 11 0 0 1 11 11c0 8-11 19-11 19S4 20 4 12A11 11 0 0 1 15 1z" fill="C"/><circle cx="15" cy="12" r="4.400" fill="B"/>'],
  see: ['0 0 50 50', '<path d="M4 25Q25 3 46 25 25 47 4 25z" fill="C"/><circle cx="25" cy="25" r="8.500" fill="B"/><circle cx="25" cy="25" r="4.200" fill="C"/>'],
  shop: ['0 0 50 50', '<path d="M8 18h34l3 27H5z" fill="C"/><path d="M16 24V14a9 9 0 0 1 18 0v10" fill="none" stroke="C" stroke-width="4"/><path d="M16 18v6M34 18v6" stroke="B" stroke-width="4"/>'],
  eat: ['0 0 50 50', '<path d="M12 5v13a6 6 0 0 0 4 5.600V45h6V23.600a6 6 0 0 0 4-5.600V5h-4v12h-1.500V5h-3v12H16V5zM32 5c6 3 8 11 8 21h-4v19h-6V5z" fill="C"/>'],
  rest: ['0 0 50 50', '<path d="M4 10h5v18h37v14h-5v-7H9v7H4z" fill="C"/><circle cx="16" cy="21" r="5" fill="C"/><path d="M23 16h16q7 0 7 10H23z" fill="C"/>'],
  airport: ['0 0 50 50', '<path d="M22 4q3-4 6 0v14l19 12v5l-19-6v10l6 5v4l-9-3-9 3v-4l6-5V29L3 35v-5l19-12z" fill="C"/>'],
  train: ['0 0 40 46', '<path d="M8 2h24q5 0 5 6v22q0 5-5 5H8q-5 0-5-5V8q0-6 5-6z" fill="C"/><path d="M8 9h24v11H8z" fill="B"/><circle cx="11" cy="27" r="2.600" fill="B"/><circle cx="29" cy="27" r="2.600" fill="B"/><path d="M11 37 6 45M29 37l5 8" stroke="C" stroke-width="4" stroke-linecap="round"/>'],
  show: ['0 0 118 40', '<rect x="3" y="2" width="20" height="36" rx="3.500" fill="C"/><rect x="6" y="7" width="14" height="24" fill="B"/><path d="M34 16h22V8l16 12-16 12v-8H34z" fill="#c23b2a"/><circle cx="97" cy="20" r="16" fill="none" stroke="C" stroke-width="5"/><path d="M83 18h28M97 20v15" stroke="C" stroke-width="5"/>'],
  cab: ['0 0 64 34', CAR.replace(/F/g, '#fec917')],
  car: ['0 0 64 34', CAR.replace(/F/g, 'none')],
  camera: ['0 0 100 80', '<path d="M8 18h20l7-10h30l7 10h20v56H8z" fill="none" stroke="C" stroke-width="5" stroke-linejoin="round"/><circle cx="50" cy="45" r="16" fill="none" stroke="C" stroke-width="5"/>'],
  cross: ['0 0 30 30', '<path d="M4 4l22 22M26 4 4 26" stroke="C" stroke-width="5" stroke-linecap="round"/>'],
  left: ['0 0 30 30', '<path d="M20 4 9 15l11 11" fill="none" stroke="C" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/>'],
  right: ['0 0 30 30', '<path d="M10 4l11 11-11 11" fill="none" stroke="C" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/>'],
  stamp: ['0 0 100 100', `<circle cx="50" cy="50" r="46" fill="B" fill-opacity=".62"/><circle cx="50" cy="50" r="46" fill="none" stroke="C" stroke-width="5"/><circle cx="50" cy="50" r="37" fill="none" stroke="C" stroke-width="2.400"/><g fill="C">${[0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="50" cy="29.500" rx="7.600" ry="11.500" transform="rotate(${a} 50 50)"/>`).join('')}</g><circle cx="50" cy="50" r="6.500" fill="C"/>`],
  curve: ['0 0 44 40', '<path d="M4 36Q10 12 34 6M22 2l13 3-7 12" fill="none" stroke="C" stroke-width="3.500" stroke-linecap="round"/>'],
} as const;

export type IconName = keyof typeof SHAPES;

export function icon(name: IconName, color: string = INK, back: string = PAPER, cls = ''): SVGSVGElement {
  const [box, body] = SHAPES[name];
  const holder = document.createElement('div');
  // 고정된 그림 글자뿐이다. color, back 은 이 폴더의 상수만 받는다.
  holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" aria-hidden="true" focusable="false">${body.replace(/"C"/g, `"${color}"`).replace(/"B"/g, `"${back}"`)}</svg>`;
  const svg = holder.firstChild as SVGSVGElement;
  if (cls) svg.setAttribute('class', cls);
  return svg;
}

const NS = 'http://www.w3.org/2000/svg';
/** 작은 수첩: 다녀온 칸은 초록, 지금 갈 칸은 빨강, 나머지는 흐리게. */
export function bookIcon(cells: ('done' | 'now' | 'later')[]): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 46 46');
  svg.setAttribute('aria-hidden', 'true');
  const box = (x: number, y: number, w: number, h: number, fill: string) => {
    const r = document.createElementNS(NS, 'rect');
    for (const [k, v] of Object.entries({ x, y, width: w, height: h, rx: 1.5, fill })) r.setAttribute(k, String(v));
    svg.appendChild(r);
    return r;
  };
  box(6, 5, 34, 36, '#fffdf9').setAttribute('stroke', INK);
  const cols = cells.length <= 6 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(cells.length / cols));
  const w = (28 - (cols - 1) * 2) / cols;
  const h = Math.min(13, (30 - (rows - 1) * 2) / rows);
  const top = 23 - (rows * (h + 2) - 2) / 2;
  cells.forEach((cell, i) => box(9 + (i % cols) * (w + 2), top + Math.floor(i / cols) * (h + 2), w, h, cell === 'done' ? '#1c6b57' : cell === 'now' ? '#c23b2a' : '#cfc6b8'));
  return svg;
}

/** 다음 갈 곳에 그리는 빨간 동그라미(그어지는 선). */
export function ringPath(w: number, h: number): { svg: SVGSVGElement; path: SVGPathElement } {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', `M${w * 0.2},${h * 0.06} C${w * 0.8},${-h * 0.06} ${w * 1.04},${h * 0.25} ${w * 0.98},${h * 0.62} C${w * 0.92},${h * 1.04} ${w * 0.3},${h * 1.08} ${w * 0.07},${h * 0.82} C${-w * 0.08},${h * 0.5} ${w * 0.02},${h * 0.1} ${w * 0.36},${h * 0.01}`);
  for (const [k, v] of Object.entries({ fill: 'none', stroke: '#c23b2a', 'stroke-width': '5', 'stroke-linecap': 'round', pathLength: '1', 'stroke-dasharray': '1 1' })) path.setAttribute(k, v);
  svg.appendChild(path);
  return { svg, path };
}
