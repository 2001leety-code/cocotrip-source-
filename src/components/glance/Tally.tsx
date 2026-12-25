import type { CSSProperties } from 'react';

/** 바를 정의 다섯 획: 쓰는 순서와 길이. */
const STROKES: [string, number][] = [['M3 4H21', 18], ['M12 4V20', 16], ['M12 11H19', 7], ['M6.5 11V20', 9], ['M2 20H22', 20]];
const MOST = 25;

/** 한 일마다 바를 정(正)을 한 획씩 긋는다. 다섯 글자를 넘으면 그만 긋고 수로만 말한다. */
export function Tally({ count, play }: { count: number; play: boolean }) {
  const drawn = Math.min(MOST, count);
  return (
    <span className="inline-flex shrink-0 gap-1.5" aria-hidden="true">
      {Array.from({ length: Math.ceil(drawn / 5) }, (_, k) => (
        <svg key={k} viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" className="cg-tally" data-play={play ? '' : undefined}>
          {STROKES.slice(0, drawn - k * 5).map(([path, length], i) => (
            <path key={path} d={path} strokeDasharray={length} style={{ '--length': length, animationDelay: play ? `${700 + (k * 5 + i) * 55}ms` : '0ms' } as CSSProperties} />
          ))}
        </svg>
      ))}
    </span>
  );
}
