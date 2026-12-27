import { useCallback, useState, useSyncExternalStore } from 'react';
import type { Did } from '@/lib/didIt';

/**
 * 지금 시킨 일과, 됐는지 답을 못 받은 일의 장부.
 * 창 안에 적어 두면 창을 닫았다 열 때 잊어버려 같은 돈이나 글이 두 번 나갈 수 있다. 그래서 창 밖(이 파일)에 둔다.
 * 이름표(key)에는 무엇의 어떤 상태인지까지 적는다(예: pay:예약번호:CONFIRMED). 상태가 바뀐 것을 새로 읽으면 이름표가 달라져 저절로 풀린다.
 */
export interface Job { /** done = 됐는데, 화면의 목록은 아직 옛것이다 */ state: 'going' | 'unsure' | 'done'; at: number; /** 서버가 함께 알려 준 말 */ said?: string; /** 된 뒤에도 남겨 둘 수: 직접 보내야 할 돈, 보낸 초안의 번호 */ keep?: number }

const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
let turn = 0;
const tell = () => { turn += 1; for (const listener of listeners) listener(); };
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** 서버의 일은 길어도 30초면 끝난다. 이만큼 지난 뒤에 새로 읽은 것이라야 결과로 믿는다. */
export const SETTLE_MS = 60_000;

export const useJob = (key: string): Job | undefined => useSyncExternalStore(watch, () => jobs.get(key), () => undefined);
export const isGoing = (key: string) => jobs.get(key)?.state === 'going';
/** 장부가 바뀔 때마다 커지는 수. 여러 이름표를 함께 보는 화면(달력)이 다시 그리고 다시 읽는 데 쓴다. */
export const useJobsTurn = () => useSyncExternalStore(watch, () => turn, () => 0);
/** 목록처럼 여러 이름표를 한꺼번에 볼 때. useJobsTurn 과 함께 쓴다. */
export const jobOf = (key: string) => jobs.get(key);
export const isHeld = (key: string) => jobs.has(key);

/**
 * 하나를 시킨다. 이미 하는 중이거나 됐는지 모르는 일이면 시키지 않고 null 을 돌려준다.
 * mark: 시키는 순간부터 끝까지 이름표에 남길 수(보낸 초안의 번호).
 * once: 그 상태에서 한 번뿐인 일(입금 확인, 환불). 됐어도 이름표를 남겨, 목록이 새 상태로 바뀌기 전에 다시 누르지 못하게 한다.
 */
export async function runJob(key: string, work: () => Promise<Did>, once = false, mark?: number): Promise<Did | null> {
  if (jobs.has(key)) return null;
  jobs.set(key, { state: 'going', at: Date.now(), keep: mark });
  tell();
  let did: Did;
  try { did = await work(); } catch (e) { console.error('[control]', key, e); did = { ok: false, unsure: true, error: '' }; }
  if (!did.ok && did.unsure) jobs.set(key, { state: 'unsure', at: Date.now(), said: did.json && typeof did.json.error === 'string' ? did.json.error : undefined, keep: mark });
  else if (did.ok && (once || did.last)) jobs.set(key, { state: 'done', at: Date.now(), keep: did.keep === undefined ? mark : did.keep }); else jobs.delete(key);
  tell();
  return did;
}

/** from 에 읽기 시작해 성공한 뒤 부른다. 답이 끊긴 지 충분히 지난 뒤에 읽은 것이면 잠금을 푼다. */
export function freeJob(key: string, from: number): boolean {
  const job = jobs.get(key);
  if (!job) return true;
  if (job.state !== 'unsure' || from < job.at + SETTLE_MS) return false;
  jobs.delete(key);
  tell();
  return true;
}

/** 목록을 통째로 새로 읽었을 때: 이 이름으로 시작하는 것 가운데 풀 수 있는 것을 모두 푼다. */
export function freeJobs(start: string, from: number) { for (const key of [...jobs.keys()]) if (key.startsWith(start)) freeJob(key, from); }

/** 된 일이 담긴 새 목록을 읽었을 때: 된 뒤에 읽기 시작한 것이라야 푼다. */
export function freeDone(start: string, from: number) { for (const [key, job] of [...jobs]) if (key.startsWith(start) && job.state === 'done' && from >= job.at) dropJob(key); }

/** 결과가 된 것으로 정해졌다(보낸편지함에서 봤거나 서버가 알려 줬다). */
export function endJob(key: string, keep?: number | null) {
  const before = jobs.get(key);
  jobs.set(key, { state: 'done', at: Date.now(), keep: Math.max(keep || 0, before && before.keep ? before.keep : 0) });
  tell();
}

/** 사람이 직접 보고 결과를 정했다. */
export function dropJob(key: string) { if (jobs.delete(key)) tell(); }

const seen = new Map<string, unknown>();
const seers = new Map<string, Set<() => void>>();
/** 화면을 닫아도, 목록이 뒤로 가도 남아야 할 가장 새 기록. 앱을 닫으면 사라진다. */
export const remember = (key: string, value: unknown) => { seen.set(key, value); for (const seer of [...(seers.get(key) || [])]) seer(); };
/** 그 기록이 새로 적힐 때마다 부른다. 이미 닫은 창이 뒤늦게 받은 답도 지금 열린 창이 알게 한다. */
export function onRemember(key: string, seer: () => void) {
  const all = seers.get(key) || new Set<() => void>();
  seers.set(key, all.add(seer));
  return () => { all.delete(seer); if (!all.size && seers.get(key) === all) seers.delete(key); };
}
export const recall = <T>(key: string) => seen.get(key) as T | undefined;

/** 시험에서만 쓴다. */
export function forgetJobs() { jobs.clear(); seen.clear(); tell(); }

/** 한 건에 시키는 일 하나. busy, unsure 는 창을 닫았다 열어도 그대로다. */
export function useAct(key: string, once = false) {
  const job = useJob(key);
  const [fail, setFail] = useState<{ key: string; error: string } | null>(null);
  const run = useCallback(async (work: () => Promise<Did>) => {
    setFail(null);
    const did = await runJob(key, work, once);
    if (did && !did.ok && !did.unsure) setFail({ key, error: did.error ? did.error : '까닭을 못 받았어요.' });
    return did;
  }, [key, once]);
  return { busy: job?.state === 'going', unsure: job?.state === 'unsure', finished: job?.state === 'done', kept: job?.state === 'done' ? job.keep : undefined, error: fail && fail.key === key ? fail.error : '', run, forget: () => setFail(null) };
}
