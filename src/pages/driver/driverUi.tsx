/** 배차 바로가기 화면들이 같이 쓰는 조각: 작은 표지판, 순서 한 줄. */
import type { ReactNode } from 'react';

export const SmallSign = ({ to, from }: { to: string; from: string }) => (
  <span className="dh-sign"><span>
    <svg viewBox="0 0 15 50" aria-hidden="true"><path d="M7.5 50 V12" /><path className="tip" d="M7.5 0 L15 13 L7.5 10 L0 13 Z" /></svg>
    <span><b>{to}</b>{from && `${from}에서`}</span>
  </span></span>
);

export const Step = ({ mark, title, children }: { mark: 'done' | 'wait' | number; title: string; children?: ReactNode }) => (
  <li className="dh-step">
    <span className={mark === 'done' ? 'dh-mark dh-done' : 'dh-mark'}>
      {mark === 'done' ? <svg viewBox="0 0 30 30" role="img" aria-label="끝났어요"><path d="M8 15.5 L13 20.5 L22 9.5" /></svg> : mark === 'wait' ? '!' : mark}
    </span>
    <div><b>{title}</b>{children}</div>
  </li>
);
