import { onSnapshot, type DocumentData, type Query, type QuerySnapshot } from 'firebase/firestore';

/**
 * 실시간 목록 구독 + "지금 서버와 맞는 자료인가".
 * Firestore 는 연결이 끊겨도 오류를 주지 않고 마지막으로 받은 목록을 계속 보여 준다.
 * 그래서 fresh=false 를 함께 넘겨, 화면이 옛 자료를 최신처럼 말하지 않게 한다.
 */
export function watchFresh(
  source: Query<DocumentData>,
  onData: (snap: QuerySnapshot<DocumentData>, fresh: boolean) => void,
  onFail: (error: Error) => void,
): () => void {
  return onSnapshot(source, { includeMetadataChanges: true }, (snap) => onData(snap, snap.metadata?.fromCache !== true), onFail);
}
