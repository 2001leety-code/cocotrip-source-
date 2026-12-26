import { useCallback, useState, useSyncExternalStore } from 'react';
import type { Did } from '@/lib/didIt';

/**
 * 지금 시킨 일과, 됐는지 답을 못 받은 일의 장부.
 * 창 안에 적어 두면 창을 닫았다 열 때 잊어버려 같은 돈이나 글이 두 번 나갈 수 있다. 그래서 창 밖(이 파일)에 둔다.
 * 이름표(key)에는 무엇의 어떤 상태인지까지 적는다(예: pay:예약번호:CONFIRMED). 상태가 바뀐 것을 새로 읽으면 이름표가 달라져 저절로 풀린다.
 */
export interface Job { state: 'going' | 'unsure'; at: number; /** 서버가 함께 알려 준 말 */ said?: string }

const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** 서버의 일은 길어도 30초면 끝난다. 이만큼 지난 뒤에 새로 읽은 것이라야 결과로 믿는다. */
export const SETTLE_MS = 60_000;

export const useJob = (key: string): Job | undefined => useSyncExternalStore(watch, () => jobs.get(key), () => undefined);
export const isGoing = (key: string) => jobs.get(key)?.state === 'going';

/** 하나를 시킨다. 이미 하는 중이거나 됐는지 모르는 일이면 시키지 않고 null 을 돌려준다. */
export async function runJob(key: string, work: () => Promise<Did>): Promise<Did | null> {
  if (jobs.has(key)) return null;
  jobs.set(key, { state: 'going', at: Date.now() });
  tell();
  let did: Did;
  try { did = await work(); } catch (e) { console.error('[control]', key, e); did = { ok: false, unsure: true, error: '' }; }
  if (!did.ok && did.unsure) jobs.set(key, { state: 'unsure', at: Date.now(), said: did.json ? did.error : undefined }); else jobs.delete(key);
  tell();
  return did;
}

/** from 에 읽기 시작해 성공한 뒤 부른다. 답이 끊긴 지 충분히 지난 뒤에 읽은 것이면 잠금을 푼다. */
export function freeJob(key: string, from: number): boolean {
  const job = jobs.get(key);
  if (!job) return true;
  if (job.state === 'going' || from < job.at + SETTLE_MS) return false;
  jobs.delete(key);
  tell();
  return true;
}

/** 목록을 통째로 새로 읽었을 때: 이 이름으로 시작하는 것 가운데 풀 수 있는 것을 모두 푼다. */
export function freeJobs(start: string, from: number) { for (const key of [...jobs.keys()]) if (key.startsWith(start)) freeJob(key, from); }

/** 시험에서만 쓴다. */
export function forgetJobs() { jobs.clear(); tell(); }

/** 한 건에 시키는 일 하나. busy, unsure 는 창을 닫았다 열어도 그대로다. */
export function useAct(key: string) {
  const job = useJob(key);
  const [fail, setFail] = useState<{ key: string; error: string } | null>(null);
  const run = useCallback(async (work: () => Promise<Did>) => {
    setFail(null);
    const did = await runJob(key, work);
    if (did && !did.ok && !did.unsure) setFail({ key, error: did.error ? did.error : '까닭을 못 받았어요.' });
    return did;
  }, [key]);
  return { busy: job?.state === 'going', unsure: job?.state === 'unsure', error: fail && fail.key === key ? fail.error : '', run, forget: () => setFail(null) };
}
