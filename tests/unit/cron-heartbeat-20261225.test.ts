/** 자동 작업 기록: 꺼져 있으면 그대로, 켜져 있어도 작업 결과는 그대로, 못 본 것을 '잘 됨' 이라고 하지 않는다. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CRON_JOB_INFO } from '../../api/_shared/cron-jobs.js';
import { cronHealth, cronOutcome, nextHeartbeat, runWithHeartbeat } from '../../api/_shared/cron-heartbeat.js';
import { RUNTIME_FLAG_KEYS, __resetRuntimeFlagsCache } from '../../api/_shared/runtime-flags.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** 작업을 더해도 이 시험을 고치지 않게 이름표에서 센다. 이름표가 vercel.json 과 같은지는 아래에서 따로 본다. */
const JOBS = Object.keys(CRON_JOB_INFO).length;
const NOW = Date.parse('2027-01-14T00:12:00Z'); // 한국 09:12

/** 분 시 일 월 요일. 이 저장소가 쓰는 꼴(숫자, *, 별표나누기n)만 안다. */
function longestGapMin(schedules: string[]) {
  const match = (field: string, value: number) => field.split(',').some((part) => {
    const [range, step = '1'] = part.split('/');
    const [from, to = from] = range === '*' ? ['0', '59'] : range.split('-');
    return value >= Number(from) && value <= Number(to) && (value - Number(from)) % Number(step) === 0;
  });
  const hits: number[] = [];
  for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2027, 3, 1); t += MIN) {
    const d = new Date(t);
    if (schedules.some((s) => {
      const [mi, h, dom, mon, dow] = s.split(' ');
      return match(mi, d.getUTCMinutes()) && match(h, d.getUTCHours()) && match(dom, d.getUTCDate())
        && match(mon, d.getUTCMonth() + 1) && match(dow, d.getUTCDay());
    })) hits.push(t);
  }
  return Math.max(...hits.slice(1).map((t, i) => t - hits[i])) / MIN;
}

function fakeDb(flag: boolean, stored: Record<string, Record<string, unknown>> = {}, onSet = () => {}) {
  return {
    stored,
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => (name === 'admin_config'
          ? { exists: true, data: () => ({ cron_heartbeat_enabled: flag }) }
          : { exists: Boolean(stored[id]), data: () => stored[id] }),
        set: async (value: Record<string, unknown>) => { onSet(); stored[id] = value; },
      }),
    }),
  };
}
function fakeRes() {
  const res = {
    statusCode: 200, sent: [] as string[],
    status(code: number) { res.statusCode = code; return res; },
    json(body: unknown) { return res.end(JSON.stringify(body)); },
    end(body: string) { res.sent.push(body); return res; },
  };
  return res;
}
const run = (db: ReturnType<typeof fakeDb>, handler: (req: unknown, res: ReturnType<typeof fakeRes>) => unknown, res = fakeRes()) => (
  { res, done: runWithHeartbeat({ job: 'email-retry-sweep', handler, req: {}, res, db, now: () => NOW }) });

describe('작업 이름표', () => {
  it('vercel.json 의 작업과 시각이 그대로다', () => {
    const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { crons: { path: string; schedule: string }[] };
    const schedules = new Map<string, string[]>();
    for (const cron of crons) {
      const job = new URL(cron.path, 'https://x').searchParams.get('job') || '';
      schedules.set(job, [...(schedules.get(job) || []), cron.schedule]);
    }
    expect(Object.keys(CRON_JOB_INFO).sort(), 'vercel.json 에 작업을 더했으면 api/_shared/cron-jobs.js 에도 한 줄').toEqual([...schedules.keys()].sort());
    for (const [job, list] of schedules) expect(CRON_JOB_INFO[job as keyof typeof CRON_JOB_INFO].everyMin, job).toBe(longestGapMin(list));
  });
  it('스위치는 등록돼 있고 기본은 꺼짐', () => {
    expect(RUNTIME_FLAG_KEYS.cron_heartbeat_enabled.default).toBe(false);
  });
});

describe('runWithHeartbeat', () => {
  beforeEach(() => { __resetRuntimeFlagsCache(); });

  it('꺼져 있으면 res 에 손대지 않고 아무것도 적지 않는다', async () => {
    const db = fakeDb(false);
    const res = fakeRes();
    const end = res.end;
    let seen: unknown;
    await run(db, (_req, r) => { seen = r.end; r.json({ ok: true, succeeded: 2 }); }, res).done;
    expect(seen).toBe(end);
    expect(res.sent).toHaveLength(1);
    expect(db.stored).toEqual({});
  });

  it('켜져 있으면 적은 다음에 같은 응답을 한 번 내보낸다. 본문은 저장하지 않는다', async () => {
    const res = fakeRes();
    const sentWhenSaved: number[] = [];
    const db = fakeDb(true, {}, () => sentWhenSaved.push(res.sent.length));
    await run(db, (_req, r) => { r.status(200).json({ ok: true, succeeded: 2, matched: [{ email: 'guest@example.com' }] }); }, res).done;
    expect(sentWhenSaved).toEqual([0]);
    expect(res.sent).toEqual([JSON.stringify({ ok: true, succeeded: 2, matched: [{ email: 'guest@example.com' }] })]);
    expect(db.stored['email-retry-sweep']).toMatchObject({ lastOkAtMs: NOW, failStreak: 0, workCount: 2, workDay: '2027-01-14' });
    expect(JSON.stringify(db.stored)).not.toContain('guest@');
  });

  it('응답이 나가기를 기다리는 작업도 멈추지 않는다', async () => {
    const db = fakeDb(true);
    const res = fakeRes();
    let gone = () => {};
    const left = new Promise<void>((resolve) => { gone = resolve; });
    const end = res.end;
    res.end = (body: string) => { gone(); return end(body); };
    await run(db, async (_req, r) => { r.json({ ok: true, succeeded: 1 }); await left; }, res).done;
    expect(res.sent).toHaveLength(1);
    expect(db.stored['email-retry-sweep']).toMatchObject({ failStreak: 0, workCount: 1 });
  });

  it('응답한 뒤에 던져도 응답은 한 번 나가고 실패로 남는다', async () => {
    const db = fakeDb(true);
    const { res, done } = run(db, (_req, r) => { r.json({ ok: true }); throw new Error('late'); });
    await expect(done).rejects.toThrow('late');
    expect(res.sent).toHaveLength(1);
    expect(db.stored['email-retry-sweep']).toMatchObject({ failStreak: 1 });
  });

  it('스위치를 끄면 기억해 둔 값이 아니라 지금 값을 본다. 스위치를 못 읽어도 작업을 오래 붙잡지 않는다', async () => {
    const db = fakeDb(true);
    await run(db, (_req, r) => { r.json({ ok: true }); }).done;
    const off = fakeDb(false);
    await run(off, (_req, r) => { r.json({ ok: true }); }).done;
    expect(off.stored).toEqual({});

    vi.useFakeTimers();
    const hung = { stored: {}, collection: () => ({ doc: () => ({ get: () => new Promise(() => {}), set: async () => {} }) }) } as never;
    const job = run(hung, (_req, r) => { r.json({ ok: true }); });
    await vi.advanceTimersByTimeAsync(500);
    await job.done;
    vi.useRealTimers();
    expect(job.res.sent).toHaveLength(1);
  });

  it('작업이 던지면 실패로 적고 그대로 던진다', async () => {
    const db = fakeDb(true);
    await expect(run(db, () => { throw new Error('boom'); }).done).rejects.toThrow('boom');
    expect(db.stored['email-retry-sweep']).toMatchObject({ failStreak: 1, lastOkAtMs: 0 });
  });

  it('기록이 실패해도, 끝나지 않아도 작업의 응답은 나간다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = fakeDb(true, {}, () => { throw new Error('denied'); });
    const a = run(broken, (_req, r) => { r.json({ ok: true }); });
    await a.done;
    expect(a.res.sent).toHaveLength(1);
    warn.mockRestore();

    __resetRuntimeFlagsCache();
    vi.useFakeTimers();
    const hung = fakeDb(true);
    const base = hung.collection;
    hung.collection = (name: string) => (name === 'admin_config' ? base(name)
      : { doc: () => ({ get: () => new Promise(() => {}), set: async () => {} }) }) as never;
    const b = run(hung, (_req, r) => { r.json({ ok: true }); });
    await vi.advanceTimersByTimeAsync(2500);
    await b.done;
    vi.useRealTimers();
    expect(b.res.sent).toHaveLength(1);
  });
});

describe('cronOutcome', () => {
  it.each([
    [200, { ok: true, succeeded: 3 }, true, 3],
    [500, { ok: false }, false, 0],
    [200, { ok: true, skipped: 'query_failed', error: 'index' }, false, 0],
    [200, { ok: false }, false, 0],
    [200, {}, true, 0],
  ])('%i %j', (status, body, ok, work) => {
    expect(cronOutcome('email-retry-sweep', status, body)).toEqual({ ok, work });
  });
  it('메일을 한 통도 못 보내고 오류만 있으면 실패, 시험 실행은 세지 않는다', () => {
    expect(cronOutcome('review-request', 200, { sentCount: 0, errorCount: 2 }).ok).toBe(false);
    expect(cronOutcome('review-request', 200, { sentCount: 3, errorCount: 1 })).toEqual({ ok: true, work: 3 });
    expect(cronOutcome('review-request', 200, { dryRun: true, sentCount: 3 }).work).toBe(0);
  });
});

describe('cronHealth', () => {
  const fresh = { sinceMs: NOW - 40 * DAY, lastRunAtMs: NOW - 2 * MIN, lastOkAtMs: NOW - 2 * MIN, failStreak: 0, workDay: '2027-01-14', workCount: 1 };
  const all = (change: Record<string, object> = {}) => Object.keys(CRON_JOB_INFO).map((id) => ({ id, data: { ...fresh, ...change[id] } }));
  const health = (rows: ReturnType<typeof all> | null, enabled = true) => cronHealth(rows, { enabled, nowMs: NOW });

  it('모두 제때 돌고 잘 끝났을 때만 ok', () => {
    expect(health(all())).toMatchObject({ status: 'ok', total: JOBS, checked: JOBS, waiting: 0, work: JOBS, troubles: [] });
  });
  it('못 읽음, 꺼짐, 기록 없음은 ok 가 아니다', () => {
    expect(health(null).status).toBe('unknown');
    expect(health(all(), false).status).toBe('off');
    expect(health([]).status).toBe('unknown');
  });
  it('5분 작업이 20분 넘게 안 돌면 늦음', () => {
    expect(health(all({ 'email-retry-sweep': { lastRunAtMs: NOW - 19 * MIN } })).status).toBe('ok');
    const late = health(all({ 'email-retry-sweep': { lastRunAtMs: NOW - 21 * MIN } }));
    expect(late.status).toBe('trouble');
    expect(late.troubles.map((job) => [job.label, job.state])).toEqual([['손님 메일 다시 보내기', 'late']]);
  });
  it('5분 작업은 세 번 이어서, 하루 작업은 한 번만 실패해도 문제', () => {
    expect(health(all({ 'email-retry-sweep': { failStreak: 2 } })).status).toBe('ok');
    expect(health(all({ 'email-retry-sweep': { failStreak: 3 } })).status).toBe('trouble');
    expect(health(all({ 'refund-reminder': { failStreak: 1 } })).status).toBe('trouble');
  });
  it('처음부터 실패만 한 작업은 잘 끝난 수에 넣지 않는다', () => {
    expect(health(all({ 'email-retry-sweep': { lastOkAtMs: 0, failStreak: 1 } }))).toMatchObject({ status: 'ok', checked: JOBS - 1, waiting: 1 });
  });
  it('막 켠 뒤 아직 차례가 안 온 작업은 기다림, 차례를 넘기면 늦음', () => {
    const only = (sinceMs: number) => [{ id: 'email-retry-sweep', data: { ...fresh, sinceMs } }];
    expect(health(only(NOW - 10 * MIN))).toMatchObject({ status: 'ok', checked: 1, waiting: JOBS - 1 });
    expect(health(only(NOW - 30 * MIN)).status).toBe('trouble');
  });
  it('어제 한 일은 오늘 수에 넣지 않는다', () => {
    expect(nextHeartbeat({ ...fresh, workDay: '2027-01-13', workCount: 9 }, { ok: true, work: 2, startedAtMs: NOW, finishedAtMs: NOW })).toMatchObject({ workDay: '2027-01-14', workCount: 2, sinceMs: fresh.sinceMs });
    expect(health(all({ 'review-request': { workDay: '2027-01-13', workCount: 9 } })).work).toBe(JOBS - 1);
  });
});
