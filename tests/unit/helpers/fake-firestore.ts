/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/** 기사님 배차 시험이 같이 쓰는 가짜 Firestore. */
const DELETE = Symbol('delete');
export const FieldValue = { delete: () => DELETE, serverTimestamp: () => 'TS' };

/** 버전이 바뀌면 다시 도는 트랜잭션 — 진짜 Firestore 처럼 동시에 들어온 두 요청이 같은 문서를 읽고 부딪친다. */
export function fakeDb(seed: Record<string, any> = {}) {
  const docs = new Map<string, { v: number; data: any }>(Object.entries(seed).map(([k, data]) => [k, { v: 1, data }]));
  let writes = 0;
  const write = (path: string, patch: any, merge: boolean) => {
    const old = docs.get(path);
    const data = { ...(merge && old ? old.data : {}), ...patch };
    for (const key of Object.keys(data)) if (data[key] === DELETE) delete data[key];
    docs.set(path, { v: (old ? old.v : 0) + 1, data });
    writes++;
  };
  const snap = (path: string) => ({ id: path.split('/')[1], exists: docs.has(path), data: () => ({ ...docs.get(path)?.data }), ref: ref(path) });
  const ref = (path: string): any => ({
    path, get: async () => snap(path),
    set: async (data: any) => write(path, data, false),
    update: async (patch: any) => write(path, patch, true),
    delete: async () => { docs.delete(path); writes++; },
  });
  const query = (name: string, tests: ((d: any) => boolean)[] = [], max = Infinity): any => ({
    doc: (id: string) => ref(`${name}/${id}`),
    where: (field: string, op: string, value: any) => query(name, [...tests, (d) => (op === '==' ? d[field] === value : op === 'array-contains' ? (d[field] || []).includes(value) : field in d && d[field] <= value)], max),
    limit: (n: number) => query(name, tests, n),
    get: async () => ({ docs: [...docs.keys()].filter((p) => p.startsWith(`${name}/`) && tests.every((t) => t(docs.get(p)!.data))).slice(0, max).map(snap) }),
  });
  return {
    docs, writes: () => writes, collection: (name: string) => query(name),
    async runTransaction(fn: any) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const read = new Map<string, number>();
        const queued: (() => void)[] = [];
        const result = await fn({
          get: async (r: any) => {
            if (!r.path) return r.get(); // 질의
            read.set(r.path, docs.get(r.path)?.v || 0);
            const seen = snap(r.path);
            await new Promise((resolve) => setTimeout(resolve, 1)); // 다른 요청이 끼어들 틈
            return seen;
          },
          set: (r: any, data: any, opt?: any) => queued.push(() => write(r.path, data, !!opt?.merge)),
          update: (r: any, patch: any) => {
            if (Object.values(patch).includes(undefined)) throw new Error('undefined value'); // Firestore 도 거절한다
            queued.push(() => write(r.path, patch, true));
          },
          delete: (r: any) => queued.push(() => { docs.delete(r.path); writes++; }),
        });
        if ([...read].every(([path, v]) => (docs.get(path)?.v || 0) === v)) { queued.forEach((w) => w()); return result; }
      }
      throw new Error('too much contention');
    },
  };
}
