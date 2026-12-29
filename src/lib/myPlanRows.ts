import { tripTitleForGuest } from '../../api/_shared/diet-dishes.js';

export type MyPlanRow = Record<string, unknown> & { id: string; startDate?: string; tourTitle?: unknown; titleChecked?: unknown };

/**
 * 로그인한 손님의 플랜 줄. 짧은 목록(users/{uid}/plans)을 읽는다 — 플랜 문서를 통째로 받으면 느리고,
 * 기한이 지난 플랜까지 읽혀서 보안 규칙이 여러 건 읽기를 막는다.
 * 목록이 통째로 비었으면 한 번만 옛 방법으로 찾는다: 목록에 적히지 못한 옛 플랜이 홈과 마이페이지에서 사라지지 않게(규칙이 막으면 빈 채로 둔다).
 */
export async function readMyPlanRows(uid: string): Promise<MyPlanRow[]> {
  const [fs, { db }] = await Promise.all([
    import('firebase/firestore'), import('@/lib/firebase.js'),
  ]);
  const rows: MyPlanRow[] = [];
  (await fs.getDocs(fs.collection(db, 'users', uid, 'plans'))).forEach((d) => { rows.push({ ...d.data(), id: d.id }); });
  if (rows.length) return rows;
  try {
    (await fs.getDocs(fs.query(fs.collection(db, 'plans'), fs.where('uid', '==', uid)))).forEach((d) => {
      const p = d.data();
      rows.push({
        id: d.id, startDate: p.input?.startDate, createdAt: p.createdAt,
        tourTitle: tripTitleForGuest(p, p.input?.language), titleChecked: true, viewClosesAtMs: p.viewClosesAtMs,
      });
    });
  } catch { /* 규칙이 막은 뒤 */ }
  return rows;
}

/** 만든 때(ms). 옛 문서는 Timestamp, 새 문서는 글자다. 모르면 0. */
export function rowCreatedMs(row: MyPlanRow): number {
  const at = row.createdAt as string | { toMillis?: () => number } | null | undefined;
  const ms = typeof at === 'string' ? Date.parse(at) : at?.toMillis?.() || 0;
  return Number.isFinite(ms) ? ms : 0;
}
