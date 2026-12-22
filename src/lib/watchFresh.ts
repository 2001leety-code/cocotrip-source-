import { getDocs, onSnapshot, type DocumentData, type Query, type QuerySnapshot } from 'firebase/firestore';

/**
 * 관리 화면 공통 규칙: 서버가 확인해 준 자료일 때만 '0건', '없음' 이라고 말하고 상태를 바꾸게 한다.
 *  - checking: 아직 서버 답이 없거나 연결이 끊겼다. 받아 둔 목록은 보여도 되지만 건수는 '확인 중' 이다.
 *  - live: 지금 서버와 맞는 자료다.
 *  - failed: 읽지 못했다.
 */
export type LiveState = 'checking' | 'live' | 'failed';

export const liveCount = (state: LiveState, count: number): string => (
  state === 'live' ? `${count}건` : state === 'failed' ? '확인 실패' : '확인 중'
);

/** 여러 목록을 함께 볼 때: 하나라도 실패면 실패, 하나라도 확인 중이면 확인 중. */
export const joinLive = (...states: LiveState[]): LiveState => (
  states.includes('failed') ? 'failed' : states.includes('checking') ? 'checking' : 'live'
);

/**
 * 실시간 목록 구독. Firestore 는 연결이 끊겨도 오류를 주지 않고 마지막으로 받은 목록을 계속 보여 준다.
 * 그래서 서버와 맞는지(live)를 목록과 함께 넘긴다. 받아 둔 것도 없는 빈 답은 넘기지 않고 상태만 알린다.
 */
export function watchFresh(
  source: Query<DocumentData>,
  onData: (snap: QuerySnapshot<DocumentData>) => void,
  onState: (state: LiveState) => void,
  onFail?: (error: Error) => void,
): () => void {
  return onSnapshot(source, { includeMetadataChanges: true }, (snap) => {
    const live = snap.metadata?.fromCache !== true;
    if (live || !snap.empty) onData(snap);
    onState(live ? 'live' : 'checking');
  }, (error) => {
    onFail?.(error);
    onState('failed');
  });
}

/**
 * 한 번만 읽는 목록. getDocs 도 연결이 끊기면 오류 대신 받아 둔 것(없으면 빈 목록)을 준다.
 * 그것을 '없음' 으로 읽지 않도록, 서버가 확인하지 않은 답은 실패로 돌린다.
 */
export async function readConfirmed(source: Query<DocumentData>): Promise<QuerySnapshot<DocumentData>> {
  const snap = await getDocs(source);
  if (snap.metadata?.fromCache === true) throw new Error('unavailable');
  return snap;
}
