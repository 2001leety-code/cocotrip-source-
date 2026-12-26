// 하루 안내 화면을 열지 서버에 묻는다. 답은 1분만 다시 쓰고(서버 쪽 1분과 합쳐 길어야 2분 안에 꺼진다), 모르면(오류, 3초 넘김) 옛 화면이다.
import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { isAdminEmail } from '@/lib/admin';
import { authFetch } from '@/lib/authFetch';

const ANSWER_WITHIN_MS = 3000;
// 운영자 본인 확인은 로그인 표를 새로 받고 서버가 다시 살펴서 더 걸린다. 그동안 옛 화면이 그대로 보인다.
const MINE_WITHIN_MS = 10_000;
const ANSWER_LASTS_MS = 60_000;
let asked: Promise<boolean> | null = null;
let askedAt = 0;

async function answerOf(send: (signal: AbortSignal) => Promise<Response>, withinMs: number): Promise<boolean> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(false); }, withinMs); });
  const answer = (async () => {
    const res = await send(stop.signal);
    return res.status === 200 && (await res.json())?.open === true;
  })().catch(() => false);
  try { return await Promise.race([answer, late]); } finally { clearTimeout(timer); }
}

async function ask(): Promise<boolean> {
  if (import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('guide') === '1') return true;
  return answerOf((signal) => fetch('/api/plan-guide', { signal }), ANSWER_WITHIN_MS);
}

/** 던지지 않는다. 1분 안에 다시 물으면 앞의 답을 쓴다. */
export function readGuideSwitch(): Promise<boolean> {
  if (!asked || Date.now() - askedAt > ANSWER_LASTS_MS) { askedAt = Date.now(); asked = ask().catch(() => false); }
  return asked;
}

/** 스위치가 꺼져 있어도 운영자 본인에게는 여는지. 손님은 묻지도 않고, 여기서 맞다고 해도 서버가 로그인 표로 다시 정한다. */
export function readGuideForMe(email: string | null): Promise<boolean> {
  if (!isAdminEmail(email)) return Promise.resolve(false);
  return answerOf((signal) => authFetch('/api/plan-guide?mine=1', { signal, cache: 'no-store' }), MINE_WITHIN_MS);
}

/**
 * null = 아직 묻는 중, true = 새 화면, false = 옛 화면.
 * 운영자 본인에게 먼저 여는 것은 자기 플랜(own)뿐이다. 손님이 보내 준 플랜은 손님이 보는 화면 그대로 봐야 한다.
 * 로그인한 사람이 바뀌거나 로그아웃하면 앞의 답은 버린다.
 */
export function useGuideSwitch(user: Pick<User, 'uid' | 'email'> | null, own: boolean): boolean | null {
  const [everyone, setEveryone] = useState<boolean | null>(null);
  useEffect(() => {
    let gone = false;
    void readGuideSwitch().then((open) => { if (!gone) setEveryone(open); });
    return () => { gone = true; };
  }, []);
  const uid = user ? user.uid : null;
  const email = user ? user.email : null;
  const [mine, setMine] = useState<string | null>(null);
  const askMine = everyone === false && own && uid !== null;
  useEffect(() => {
    if (!askMine) return;
    let gone = false;
    void readGuideForMe(email).then((open) => { if (!gone && open) setMine(uid); });
    return () => { gone = true; setMine(null); };
  }, [askMine, uid, email]);
  return askMine && mine === uid ? true : everyone;
}

/** 시험용: 첫 답을 잊는다. */
export function resetGuideSwitch(): void { asked = null; }
