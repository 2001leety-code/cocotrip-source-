// 하루 안내 화면을 열지 서버에 묻는다. 답은 1분만 다시 쓰고(서버 쪽 1분과 합쳐 길어야 2분 안에 꺼진다), 모르면(오류, 3초 넘김) 옛 화면이다.
import { useEffect, useState } from 'react';

const ANSWER_WITHIN_MS = 3000;
const ANSWER_LASTS_MS = 60_000;
let asked: Promise<boolean> | null = null;
let askedAt = 0;

async function ask(): Promise<boolean> {
  if (import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('guide') === '1') return true;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(false); }, ANSWER_WITHIN_MS); });
  const answer = (async () => {
    const res = await fetch('/api/plan-guide', { signal: stop.signal });
    return res.status === 200 && (await res.json())?.open === true;
  })().catch(() => false);
  try { return await Promise.race([answer, late]); } finally { clearTimeout(timer); }
}

/** 던지지 않는다. 1분 안에 다시 물으면 앞의 답을 쓴다. */
export function readGuideSwitch(): Promise<boolean> {
  if (!asked || Date.now() - askedAt > ANSWER_LASTS_MS) { askedAt = Date.now(); asked = ask().catch(() => false); }
  return asked;
}

/** null = 아직 묻는 중, true = 새 화면, false = 옛 화면. */
export function useGuideSwitch(): boolean | null {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    let gone = false;
    void readGuideSwitch().then((value) => { if (!gone) setOpen(value); });
    return () => { gone = true; };
  }, []);
  return open;
}

/** 시험용: 첫 답을 잊는다. */
export function resetGuideSwitch(): void { asked = null; }
