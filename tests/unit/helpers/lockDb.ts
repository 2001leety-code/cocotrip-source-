/** 기기 잠금 시험용 작은 Firestore. 문서, 컬렉션 읽기, where 하나, 트랜잭션(차례로 하나씩)만 있다. */
type Row = Record<string, unknown>;
export function lockDb() {
  const docs = new Map<string, Row>();
  const reads: string[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const copy = (row: Row | undefined) => (row ? structuredClone(row) : undefined);
  const ref = (path: string) => ({
    path, id: path.split('/').at(-1)!,
    get: async () => { reads.push(path); const row = docs.get(path); return { id: path.split('/').at(-1)!, exists: Boolean(row), data: () => copy(row), ref: ref(path) }; },
    set: async (row: Row) => { docs.set(path, structuredClone(row)); },
    delete: async () => { docs.delete(path); },
  });
  const list = (name: string, keep: (row: Row) => boolean = () => true, max = Infinity) => ({
    limit: (n: number) => list(name, keep, n),
    get: async () => {
      reads.push(name);
      const found = [...docs].filter(([path, row]) => path.startsWith(`${name}/`) && keep(row)).slice(0, max)
        .map(([path, row]) => ({ id: path.split('/').at(-1)!, exists: true, data: () => copy(row)!, ref: ref(path) }));
      return { docs: found, empty: !found.length, size: found.length };
    },
  });
  const db = {
    collection: (name: string) => ({
      ...list(name),
      doc: (id: string) => ref(`${name}/${id}`),
      where: (field: string, op: string, value: never) => list(name, (row) => (op === '<' ? (row[field] as never) < value : row[field] === value)),
    }),
    batch: () => { const jobs: (() => Promise<void>)[] = []; return { delete: (r: ReturnType<typeof ref>) => { jobs.push(r.delete); }, commit: async () => { for (const job of jobs) await job(); } }; },
    runTransaction: <T,>(work: (tx: unknown) => Promise<T>) => {
      const run = async () => {
        const staged: (() => Promise<void>)[] = [];
        const answer = await work({ get: (r: { get: () => Promise<unknown> }) => r.get(), set: (r: ReturnType<typeof ref>, row: Row) => { staged.push(() => r.set(row)); }, delete: (r: ReturnType<typeof ref>) => { staged.push(r.delete); } });
        for (const job of staged) await job();
        return answer;
      };
      const mine = queue.then(run, run);
      queue = mine.catch(() => undefined);
      return mine;
    },
  };
  return { db: db as never, docs, reads };
}
