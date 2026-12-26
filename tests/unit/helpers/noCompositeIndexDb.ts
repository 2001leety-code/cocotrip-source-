/**
 * 복합 색인이 하나도 없는 Firestore 흉내 (2026-12-25).
 *
 * 조회를 진짜로 거르고, 단일 필드 색인만으로 답할 수 없는 조회는 운영과 똑같이 FAILED_PRECONDITION 으로 실패한다.
 *   - 되는 것: 같음(==)만 여러 칸 · 한 칸의 범위 · 범위와 같은 칸의 정렬
 *   - 안 되는 것: 같음 + 다른 칸의 범위나 정렬 · 두 칸의 범위
 * 그래서 누가 where 를 하나 더 붙여 색인이 필요해지면 시험이 바로 실패한다. 쓰기는 add·doc.update 만 기록한다.
 */
type Data = Record<string, unknown>;
type Doc = { id: string; ref: { get: () => Promise<{ exists: boolean; data: () => Data }>; update: (patch: Data) => Promise<void> }; data: () => Data };

const plain = (v: unknown): unknown => {
  const at = v as { toMillis?: () => number } | null;
  if (at && typeof at.toMillis === 'function') return at.toMillis();
  return v instanceof Date ? v.getTime() : v;
};
const sameKind = (a: unknown, b: unknown) => typeof a === typeof b;

export function noCompositeIndexDb(collections: Record<string, Record<string, Data>>) {
  const added: { collection: string; data: Data }[] = [];
  const updated: { id: string; patch: Data }[] = [];

  const query = (name: string, conds: [string, string, unknown][] = [], order: [string, string] | null = null, max = Infinity) => ({
    where: (field: string, op: string, value: unknown) => query(name, [...conds, [field, op, value]], order, max),
    orderBy: (field: string, dir = 'asc') => query(name, conds, [field, dir], max),
    limit: (n: number) => query(name, conds, order, n),
    async get() {
      const ranged = new Set(conds.filter(([, op]) => op !== '==').map(([field]) => field));
      if (order) ranged.add(order[0]);
      const equal = conds.filter(([field, op]) => op === '==' && !ranged.has(field));
      if (ranged.size > 1 || (ranged.size === 1 && equal.length > 0)) {
        throw new Error(`9 FAILED_PRECONDITION: The query requires an index. (${name}: ${[...conds.map(([f, op]) => `${f} ${op}`), order ? `orderBy ${order[0]}` : ''].filter(Boolean).join(', ')})`);
      }
      const holds = (data: Data) => conds.every(([field, op, want]) => {
        const [a, b] = [plain(data[field]), plain(want)] as [number, number];
        if (!sameKind(a, b)) return false;
        return op === '==' ? a === b : op === '>=' ? a >= b : op === '<=' ? a <= b : op === '<' ? a < b : op === '>' ? a > b : false;
      });
      let rows = Object.entries(collections[name] || {}).filter(([, data]) => holds(data));
      if (order) {
        const [field, dir] = order;
        rows = rows.filter(([, data]) => data[field] !== undefined)
          .sort(([, a], [, b]) => (Number(plain(a[field])) - Number(plain(b[field]))) * (dir === 'desc' ? -1 : 1));
      }
      const docs: Doc[] = rows.slice(0, max).map(([id, data]) => ({ id, data: () => data, ref: { get: async () => ({ exists: Boolean(collections[name]?.[id]), data: () => collections[name]?.[id] }), update: async (patch) => { updated.push({ id, patch }); } } }));
      return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: (d: Doc) => void) => docs.forEach(fn) };
    },
  });

  return {
    added,
    updated,
    collection: (name: string) => ({
      ...query(name),
      add: async (data: Data) => { added.push({ collection: name, data }); return { id: 'new-doc-id-0001' }; },
      doc: (id: string) => ({ get: async () => ({ exists: Boolean(collections[name]?.[id]), data: () => collections[name]?.[id] }) }),
    }),
  };
}
