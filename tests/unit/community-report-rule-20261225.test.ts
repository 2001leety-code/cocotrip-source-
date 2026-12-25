/** 신고된 글 먼저 숨기기: 꺼져 있으면 지금과 같고, 켜져 있으면 숨기되 지우지 않고 되돌릴 수 있다. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ db: null as unknown, notify: vi.fn<(channel: string, text: string) => Promise<void>>(async () => undefined) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => mocks.db }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'admin@example.com' }) }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: mocks.notify }));
vi.mock('../../api/_shared/translator.js', () => ({ detectLanguage: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  FieldPath: { documentId: () => '__name__' },
  FieldValue: { serverTimestamp: () => ({ toMillis: () => 1 }), increment: (n: number) => ({ increment: n }) },
}));

import actions from '../../api/community-post-actions.js';
import admin from '../../api/community-admin.js';
import { REPORT_RULE_DAILY_CAP } from '../../api/_shared/community-report-rule.js';

type Row = Record<string, unknown>;
/** 문서 경로 → 내용. 이 두 화면이 쓰는 만큼만 흉내 낸다. */
class FakeDb {
  rows = new Map<string, Row>();
  n = 0;
  failTransaction = false;
  collection(path: string) { return new FakeQuery(this, path, []); }
  async runTransaction<T>(work: (tx: { get: (r: FakeRef) => unknown; update: (r: FakeRef, v: Row) => void; set: (r: FakeRef, v: Row) => void }) => Promise<T>) {
    if (this.failTransaction) throw new Error('unavailable');
    return work({ get: (r) => r.get(), update: (r, v) => { void r.update(v); }, set: (r, v) => { this.rows.set(r.path, v); } });
  }
}
class FakeRef {
  id: string;
  constructor(private db: FakeDb, public path: string) { this.id = path.split('/').pop() || ''; }
  collection(name: string) { return this.db.collection(`${this.path}/${name}`); }
  async get() {
    const row = this.db.rows.get(this.path);
    return { id: this.id, exists: Boolean(row), data: () => row, ref: this };
  }
  async update(change: Row) {
    const row = this.db.rows.get(this.path);
    if (!row) throw new Error(`no doc ${this.path}`);
    for (const [key, value] of Object.entries(change)) {
      const inc = value && typeof value === 'object' && 'increment' in value ? Number((value as { increment: number }).increment) : null;
      row[key] = inc === null ? value : Number(row[key] || 0) + inc;
    }
  }
}
class FakeQuery {
  constructor(private db: FakeDb, private path: string, private filters: [string, unknown][], private after = '', private max = Infinity) {}
  doc(id: string) { return new FakeRef(this.db, `${this.path}/${id}`); }
  where(field: string, _op: string, value: unknown) { return new FakeQuery(this.db, this.path, [...this.filters, [field, value]], this.after, this.max); }
  orderBy() { return this; }
  startAfter(id: string) { return new FakeQuery(this.db, this.path, this.filters, id, this.max); }
  limit(max: number) { return new FakeQuery(this.db, this.path, this.filters, this.after, max); }
  async add(row: Row) { this.db.n += 1; const ref = this.doc(`new${this.db.n}`); this.db.rows.set(ref.path, row); return ref; }
  async get() {
    const depth = this.path.split('/').length + 1;
    const refs = [...this.db.rows].filter(([path, row]) => path.startsWith(`${this.path}/`) && path.split('/').length === depth
      && this.filters.every(([field, value]) => row[field] === value)).map(([path]) => new FakeRef(this.db, path))
      .filter((ref) => ref.id > this.after).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, this.max);
    return { docs: await Promise.all(refs.map((ref) => ref.get())) };
  }
}

let db: FakeDb;
let ip = 0;
async function call(handler: (req: never, res: never) => unknown, method: string, body?: Row, url = '/api/x') {
  const out = { status: 0, body: {} as { ok?: boolean; code?: string; data?: Record<string, never> } };
  const res = { writeHead: (s: number) => { out.status = s; return res; }, end: (t: string) => { out.body = JSON.parse(t); } };
  ip += 1;
  await handler({ method, body, url, headers: { 'x-forwarded-for': `10.0.0.${ip}` } } as never, res as never);
  return out;
}
const report = (extra: Row = {}) => call(actions, 'POST', { action: 'report', postId: 'p1', reason: 'spam', ...extra });
const turn = (on: boolean) => db.rows.set('admin_config/runtime_flags', { community_report_autohide_enabled: on });
const at = (path: string) => db.rows.get(path) || {};
const lastReport = () => at(`community_reports/new${db.n}`);

beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeDb();
  mocks.db = db;
  db.rows.set('community_posts/p1', { title: '글', body: '본문', status: 'active', replyCount: 2 });
  db.rows.set('community_posts/p1/replies/r1', { body: '댓글 본문', status: 'active' });
});

describe('꺼져 있을 때', () => {
  it.each([['스위치 문서 없음', () => {}], ['꺼짐', () => turn(false)]])('%s: 신고만 남고 글은 그대로', async (_name, set) => {
    set();
    expect((await report()).status).toBe(200);
    expect(at('community_posts/p1').status).toBe('active');
    expect(lastReport().status).toBe('open');
    expect(mocks.notify).toHaveBeenCalledOnce();
  });
});

describe('켜져 있을 때', () => {
  beforeEach(() => { turn(true); });

  it('글을 숨기고 까닭을 남긴다. 지우지 않는다', async () => {
    await report();
    expect(at('community_posts/p1')).toMatchObject({ status: 'hidden', title: '글', body: '본문', hiddenByRule: { reason: 'spam' } });
    expect(lastReport()).toMatchObject({ status: 'actioned', outcome: 'hidden_by_rule' });
    expect(String(mocks.notify.mock.calls[0][1])).toContain('먼저 숨겼어요');
  });

  it('댓글 신고는 댓글만 숨기고 댓글 수를 하나 줄인다', async () => {
    await report({ replyId: 'r1' });
    expect(at('community_posts/p1')).toMatchObject({ status: 'active', replyCount: 1 });
    expect(at('community_posts/p1/replies/r1').status).toBe('hidden');
  });

  it('관리 화면에 보이고, 되돌리면 다시 신고돼도 숨기지 않는다', async () => {
    await report({ replyId: 'r1' });
    const list = (await call(admin, 'GET')).body.data as unknown as { autoHidden: Row[]; reports: Row[] };
    expect(list.autoHidden).toMatchObject([{ postId: 'p1', replyId: 'r1', body: '댓글 본문', reason: 'spam' }]);
    expect(list.reports).toEqual([]);

    await call(admin, 'POST', { action: 'approve', postId: 'p1', replyId: 'r1', reportId: list.autoHidden[0].reportId });
    expect(at('community_posts/p1/replies/r1').status).toBe('active');
    expect(at('community_posts/p1').replyCount).toBe(2);
    expect(((await call(admin, 'GET')).body.data as unknown as { autoHidden: Row[] }).autoHidden).toEqual([]);

    mocks.notify.mockClear();
    await report({ replyId: 'r1' });
    expect(at('community_posts/p1/replies/r1').status).toBe('active');
    expect(lastReport()).toMatchObject({ status: 'actioned', outcome: 'kept' });
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it.each([['글', undefined], ['댓글', 'r1']])('작성자가 지운 %s은 되돌리기를 눌러도 다시 공개되지 않는다', async (_name, replyId) => {
    await report({ replyId });
    const { autoHidden } = (await call(admin, 'GET')).body.data as unknown as { autoHidden: Row[] };
    const path = replyId ? 'community_posts/p1/replies/r1' : 'community_posts/p1';
    at(path).status = 'deleted'; // 운영자가 목록을 열어 둔 사이에
    const count = at('community_posts/p1').replyCount;
    const out = await call(admin, 'POST', { action: 'approve', postId: 'p1', replyId, reportId: autoHidden[0].reportId });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'DELETED_BY_AUTHOR' });
    expect(at(path).status).toBe('deleted');
    expect(at('community_posts/p1').replyCount).toBe(count);
    await call(admin, 'POST', { action: 'hide', postId: 'p1', replyId });
    expect(at(path).status).toBe('deleted');
  });

  it('숨긴 글이 50건을 넘어도 다음 묶음에서 되돌릴 수 있다', async () => {
    for (let i = 10; i < 73; i += 1) {
      db.rows.set(`community_posts/h${i}`, { title: `글 ${i}`, status: 'hidden' });
      db.rows.set(`community_reports/h${i}`, { postId: `h${i}`, replyId: null, status: 'actioned', outcome: 'hidden_by_rule', reason: 'spam' });
    }
    const first = (await call(admin, 'GET')).body.data as unknown as { autoHidden: Row[]; autoHiddenNext: string };
    expect(first.autoHidden).toHaveLength(50);
    const rest = (await call(admin, 'GET', undefined, `/api/community-admin?hiddenAfter=${first.autoHiddenNext}`)).body.data as unknown as { autoHidden: Row[]; autoHiddenNext: string | null };
    expect(rest.autoHidden).toHaveLength(13);
    expect(rest.autoHiddenNext).toBeNull();
    expect(new Set([...first.autoHidden, ...rest.autoHidden].map((row) => row.postId)).size).toBe(63);
  });

  it('이미 숨은 글의 신고는 할 일로 남지 않는다', async () => {
    await report();
    await report();
    expect(lastReport()).toMatchObject({ status: 'actioned', outcome: 'already_off' });
  });

  it('하루 상한을 넘으면 숨기지 않고 신고를 열어 둔다', async () => {
    for (let i = 0; i < REPORT_RULE_DAILY_CAP; i += 1) {
      db.rows.set('community_posts/p1', { title: '글', status: 'active' });
      await report();
    }
    db.rows.set('community_posts/p1', { title: '글', status: 'active' });
    await report();
    expect(at('community_posts/p1').status).toBe('active');
    expect(lastReport().status).toBe('open');
  });

  it('셀 수 없거나 규칙이 실패해도 신고는 받고, 글은 그대로 둔다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.failTransaction = true;
    expect((await report()).status).toBe(200);
    expect(at('community_posts/p1').status).toBe('active');
    expect(lastReport().status).toBe('open');
    error.mockRestore();
  });

  it('운영자가 정하면 그 글의 열린 신고도 닫힌다. 다른 댓글의 신고는 남는다', async () => {
    db.rows.set('community_reports/a', { postId: 'p1', replyId: null, status: 'open' });
    db.rows.set('community_reports/b', { postId: 'p1', replyId: 'r1', status: 'open' });
    await call(admin, 'POST', { action: 'hide', postId: 'p1' });
    expect(at('community_reports/a').status).toBe('reviewed');
    expect(at('community_reports/b').status).toBe('open');
    turn(false);
    await call(admin, 'POST', { action: 'hide', postId: 'p1', replyId: 'r1' });
    expect(at('community_reports/b').status).toBe('open');
  });
});
