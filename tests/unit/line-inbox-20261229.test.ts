/* eslint-disable @typescript-eslint/no-explicit-any -- fake Firestore scaffold. */
/** 라인 손님 글 받기 (운영자 2026-12-29). 서명도 손님 번호도 글도 모두 지어낸 것이고, 밖으로 나가는 것은 없다. */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createLineInboxHandler } from '../../api/line-inbox-webhook.js';
import { LINE_OPEN, readLineInboxConfig } from '../../api/_shared/line-inbox.js';
import { inboxCaseId, transitionInboxCase } from '../../api/_shared/external-inbox-retention.js';
import { externalInboxConfigs, loadExternalInbox, loadExternalInboxDetail } from '../../api/_shared/adminExternalInboxRead.js';
import { externalInboxEventAllowed } from '../../api/_crons/owner-notification-sweep.js';
import { inboxView } from '../../api/_shared/owner-alert-view.js';
import { isExternalInboxOverview } from '../../src/lib/adminExternalInboxCopy';

const NOW = Date.parse('2027-02-03T03:00:00.000Z');
const CHANNEL = '1650000001';
const GUEST = `U${'a1'.repeat(16)}`;
const OTHER = `U${'b2'.repeat(16)}`;
const SECRET = 'line-secret-for-tests-only';
const ENV: Record<string, string> = { VERCEL_ENV: 'production', LINE_INBOX_ENABLED: 'true', LINE_INBOX_CHANNEL_ID: CHANNEL, LINE_INBOX_CHANNEL_SECRET: SECRET };
const TEXT = '明日の送迎は何時に来ますか？';

function setup({ env = ENV, at = NOW, model = '내일 데리러 오시는 게 몇 시예요?' as string | Error, seed = {} }: any = {}) {
  let clock = at;
  let sequence = 0;
  const now = () => clock;
  const db = createFakeFirestore(seed) as any;
  const prompts: string[] = [];
  const loadDb = vi.fn(async () => db);
  const createModel = vi.fn(async () => ({ modelId: 'fake', generateContent: async (input: string) => {
    prompts.push(input);
    if (model instanceof Error) throw model;
    return { response: { candidates: [{ finishReason: 'STOP' }], text: () => model } };
  } }));
  const handler = createLineInboxHandler({ getEnv: () => env, now, loadDb, defer: () => false, createModel: createModel as any, recordUsage: () => {} });
  const post = async (events: any[], { secret = SECRET, body }: any = {}) => {
    const raw = body !== undefined ? body : JSON.stringify({ destination: `U${'0'.repeat(32)}`, events });
    const response = await handler(new Request('https://example.invalid/api/line-inbox-webhook', { method: 'POST', body: raw,
      headers: { 'x-line-signature': createHmac('sha256', secret).update(raw).digest('base64') } }));
    return { status: response.status, code: ((await response.json()) as any).code };
  };
  const base = (over: any = {}) => ({ mode: 'active', timestamp: clock - 1000, source: { type: 'user', userId: GUEST }, webhookEventId: `e${sequence}`, deliveryContext: { isRedelivery: false }, ...over });
  const message = (text: string, over: any = {}) => base({ type: 'message', replyToken: 'never-stored', message: { id: `${(sequence += 1) + 1000}`, type: 'text', text }, ...over });
  const paths = (name: string) => Object.entries(db.__dump()).filter(([path]) => path.startsWith(`${name}/`)).map(([path, data]) => ({ id: path.split('/')[1], ...(data as any) }));
  const caseId = inboxCaseId({ channel: 'line', accountId: CHANNEL, providerThreadId: GUEST });
  return { db, post, base, message, paths, prompts, loadDb, createModel, caseId, handler, env, now, tick: (ms: number) => { clock += ms; },
    rows: () => paths('external_inbox_messages'), record: () => paths('external_inbox_cases').find((item) => item.id === caseId) };
}

beforeEach(() => {
  LINE_OPEN.date = '2027-02-01';
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('EXTERNAL_NETWORK_FORBIDDEN'); }));
});
afterEach(() => { LINE_OPEN.date = ''; expect(globalThis.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('꺼짐이 기본', () => {
  it('저장소에 들어 있는 시행일은 비어 있다: 스위치를 켜도 저장하지 않는다', async () => {
    LINE_OPEN.date = '';
    const f = setup();
    expect(readLineInboxConfig(ENV, NOW)).toMatchObject({ connected: true, ready: false, reason: 'POLICY_NOT_IN_FORCE', captureStartAtMs: null });
    expect(await f.post([f.message(TEXT)])).toEqual({ status: 200, code: 'NOT_OPEN' });
    expect(f.loadDb).not.toHaveBeenCalled();
  });

  it.each([
    ['스위치 없음', { LINE_INBOX_ENABLED: '' }, 503, 'INBOX_DISABLED'], ['미리보기', { VERCEL_ENV: 'preview' }, 503, 'INBOX_DISABLED'],
    ['비밀값 없음', { LINE_INBOX_CHANNEL_SECRET: '' }, 503, 'INBOX_NOT_CONFIGURED'], ['채널 번호 이상', { LINE_INBOX_CHANNEL_ID: 'abc' }, 503, 'INBOX_NOT_CONFIGURED'],
  ])('%s: DB 를 열지 않는다', async (_label, patch, status, code) => {
    const f = setup({ env: { ...ENV, ...patch } });
    expect(await f.post([f.message(TEXT)])).toEqual({ status, code });
    expect(f.loadDb).not.toHaveBeenCalled();
  });

  it('시행일 전에 쓴 글은 시행일 뒤에 배달돼도 저장하지 않는다', async () => {
    const f = setup();
    const before = Date.parse('2027-01-31T23:59:59+09:00');
    await f.post([f.message(TEXT, { timestamp: before }), f.message('時間', { timestamp: before + 1000 })]);
    expect(f.rows().map((row) => row.text)).toEqual(['時間']);
  });

  it('값이 없으면 컨트롤 목록에 라인이 나오지 않는다', () => {
    expect(externalInboxConfigs({ VERCEL_ENV: 'production' }, NOW)).not.toHaveProperty('line');
  });
});

describe('라인이 보낸 것만 받는다', () => {
  it('서명이 다르거나 없으면 401, POST 가 아니면 405, 깨진 글은 400', async () => {
    const f = setup();
    expect((await f.post([f.message(TEXT)], { secret: 'some-other-secret-value' })).status).toBe(401);
    expect((await f.handler(new Request('https://example.invalid/', { method: 'POST', body: '{}' }))).status).toBe(401);
    expect((await f.handler(new Request('https://example.invalid/'))).status).toBe(405);
    expect((await f.post([], { body: '{"events":' })).status).toBe(400);
    expect((await f.post([], { body: '{}' })).status).toBe(400);
    expect(f.loadDb).not.toHaveBeenCalled();
  });

  it('라인 관리 화면의 확인 단추(빈 알림)에는 됐다고 답한다', async () => {
    const f = setup();
    expect(await f.post([])).toEqual({ status: 200, code: 'NOTHING_NEW' });
  });

  it('단체방, 대기 상태, 이상한 손님 번호는 버린다', async () => {
    const f = setup();
    await f.post([f.message(TEXT, { source: { type: 'group', groupId: 'C1', userId: GUEST } }), f.message(TEXT, { mode: 'standby' }), f.message(TEXT, { source: { type: 'user', userId: 'x' } }), f.message(TEXT, { source: undefined }), null as any]);
    expect(f.rows()).toEqual([]);
  });
});

describe('저장과 한국어 뜻', () => {
  it('손님 글을 한 번만 저장하고 한국어 뜻을 붙인다. 답장 토큰은 남기지 않는다', async () => {
    const f = setup();
    const event = f.message(TEXT);
    expect(await f.post([event])).toEqual({ status: 200, code: 'RECEIVED' });
    expect(await f.post([{ ...event, deliveryContext: { isRedelivery: true } }])).toEqual({ status: 200, code: 'NOTHING_NEW' });
    expect(f.rows()).toHaveLength(1);
    expect(f.rows()[0]).toMatchObject({ channel: 'line', accountId: CHANNEL, sender: GUEST, kind: 'text', text: TEXT, retentionPolicyVersion: 2 });
    expect(f.createModel).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.db.__dump())).toContain('내일 데리러 오시는 게 몇 시예요?');
    expect(JSON.stringify(f.db.__dump())).not.toContain('never-stored');
    expect(f.record()).toMatchObject({ status: 'open' });
  });

  it('번역이 안 돼도 글은 남는다', async () => {
    const f = setup({ model: new Error('down') });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await f.post([f.message(TEXT)])).status).toBe(200);
    expect(f.rows()).toHaveLength(1);
  });

  it('건강 이야기나 연락처가 있는 글은 AI 에 보내지 않는다', async () => {
    const f = setup();
    await f.post([f.message('My mother has diabetes and uses a wheelchair.'), f.message('Call me at +81 90 0000 0000')]);
    expect(f.rows()).toHaveLength(2);
    expect(f.createModel).not.toHaveBeenCalled();
  });

  it('사진, 스티커는 종류만 남긴다', async () => {
    const f = setup();
    await f.post(['image', 'sticker', 'file', 'location', 'something-new'].map((type, index) => f.message('', { timestamp: NOW - 5000 + index, message: { id: `${9000 + index}`, type, fileName: 'passport.pdf', address: 'x' } })));
    expect(f.rows().map((row) => row.kind).sort()).toEqual(['document', 'image', 'location', 'sticker', 'unknown']);
    expect(JSON.stringify(f.db.__dump())).not.toContain('passport');
    expect(f.createModel).not.toHaveBeenCalled();
  });

  it('저장이 안 되면 503: 라인이 다시 보낸다', async () => {
    const f = setup();
    f.loadDb.mockRejectedValueOnce(new Error('down'));
    const event = f.message(TEXT);
    expect(await f.post([event])).toEqual({ status: 503, code: 'INBOX_STORAGE_FAILED' });
    expect((await f.post([event])).code).toBe('RECEIVED');
  });

  it('손님 둘의 글은 상담 둘로 나뉜다', async () => {
    const f = setup();
    await f.post([f.message('一'), f.message('二', { source: { type: 'user', userId: OTHER } })]);
    expect(f.paths('external_inbox_cases')).toHaveLength(2);
  });
});

describe('취소와 차단', () => {
  const unsend = (f: any, id: string, over: any = {}) => f.base({ type: 'unsend', unsend: { messageId: id }, ...over });

  it('손님이 취소하면 글과 번역을 지우고, 다시 배달돼도 되살아나지 않는다', async () => {
    const f = setup();
    const event = f.message(TEXT);
    await f.post([event]);
    await f.post([unsend(f, event.message.id)]);
    expect(f.rows()[0]).toMatchObject({ kind: 'unsent', text: '' });
    expect(JSON.stringify(f.db.__dump())).not.toMatch(/送迎|데리러/);
    await f.post([event]);
    expect(f.rows()[0].text).toBe('');
  });

  it('취소가 글보다 먼저 와도, 한 묶음에 같이 와도 글은 남지 않는다', async () => {
    const f = setup();
    const first = f.message(TEXT);
    await f.post([unsend(f, first.message.id)]);
    await f.post([first]);
    const second = f.message(TEXT, { timestamp: NOW - 3000 });
    await f.post([second, unsend(f, second.message.id)]);
    expect(f.rows().map((row) => row.text)).toEqual(['', '']);
    expect(f.createModel).not.toHaveBeenCalled();
  });

  it('증빙으로 보호한 상담의 글은 남긴다', async () => {
    const f = setup();
    const event = f.message(TEXT);
    await f.post([event]);
    const record = { ...(f.record() as any), id: undefined };
    await f.db.collection('external_inbox_cases').doc(f.caseId).set(transitionInboxCase(record, { action: 'protect', expectedRevision: record.revision, nowMs: NOW }));
    await f.post([unsend(f, event.message.id)]);
    expect(f.rows()[0].text).toBe(TEXT);
  });

  it('차단을 적어 두고, 다시 글을 보내면 풀린다. 늦게 온 옛 차단은 무시한다', async () => {
    const f = setup();
    await f.post([f.base({ type: 'unfollow' })]);
    expect(f.record()).toBeUndefined();
    await f.post([f.message(TEXT, { timestamp: NOW - 9000 })]);
    await f.post([f.base({ type: 'unfollow', timestamp: NOW - 8000 })]);
    expect((f.record() as any).blockedAtMs).toBe(NOW - 8000);
    await f.post([f.message('また', { timestamp: NOW - 7000 })]);
    expect((f.record() as any).blockedAtMs > 0).toBe(false);
    await f.post([f.base({ type: 'unfollow', timestamp: NOW - 7500 })]);
    expect((f.record() as any).blockedAtMs > 0).toBe(false);
  });
});

/** 목록 읽기가 쓰는 만큼만: 대역에는 select 와 문서 이름으로 찾기가 없다. */
const readable = (f: any) => ({ collection: (name: string) => {
  const query = (keep: (id: string) => boolean): any => ({ where: (_field: string, _op: string, id: string) => query((item) => item === id), orderBy: () => query(keep), select: () => query(keep), limit: () => query(keep),
    get: async () => ({ docs: f.paths(name).filter((row: any) => keep(row.id)).map(({ id, ...data }: any) => ({ id, exists: true, data: () => data })) }), doc: (id: string) => f.db.collection(name).doc(id) });
  return query(() => true);
} });

describe('컨트롤 화면과 폰 알림', () => {
  it('목록과 상세에 라인이 뜨고, 채널 다섯이어도 화면이 받아들인다', async () => {
    const f = setup();
    await f.post([f.message(TEXT)]);
    const configs = externalInboxConfigs({ ...ENV, INSTAGRAM_INBOX_ENABLED: 'true' }, NOW);
    expect(Object.keys(configs)).toHaveLength(5);
    const overview = await loadExternalInbox({ db: readable(f), configs, nowMs: NOW }) as any;
    expect(overview.channels.find((item: any) => item.channel === 'line')).toMatchObject({ status: 'received' });
    expect(overview.messages).toHaveLength(1);
    expect(isExternalInboxOverview(overview)).toBe(true);
    const id = overview.messages[0].id;
    expect(await loadExternalInboxDetail({ db: f.db, id, configs, nowMs: NOW })).toMatchObject({ channel: 'line', text: TEXT, textKo: '내일 데리러 오시는 게 몇 시예요?' });
  });

  it('새 글은 알리고, 취소한 글과 차단한 손님 글은 알리지 않는다', async () => {
    const f = setup();
    const event = f.message(TEXT);
    await f.post([event]);
    const configs = externalInboxConfigs(ENV, NOW);
    const allowed = async () => { const [{ id, ...data }] = f.rows() as any[]; return externalInboxEventAllowed(f.db, id, data, NOW, configs); };
    expect(await allowed()).toBe(true);
    await f.post([f.base({ type: 'unfollow', timestamp: NOW })]);
    expect(await allowed()).toBe(false);
    await f.post([f.base({ type: 'follow', timestamp: NOW })]);
    expect(await allowed()).toBe(true);
    await f.post([f.base({ type: 'unsend', unsend: { messageId: event.message.id } })]);
    expect(await allowed()).toBe(false);
  });

  it('잠금 화면 글에는 손님 말이 실리지 않는다', () => {
    const id = 'a'.repeat(64);
    const view = inboxView(id, { channel: 'line', kind: 'text', text: TEXT, sender: GUEST }) as any;
    expect(view.title).toContain('라인 문의');
    expect(JSON.stringify(view)).not.toMatch(/送迎|a1a1/);
    expect(JSON.stringify(inboxView(id, { channel: 'line', kind: 'image', text: '' }))).toContain('라인 문의');
  });
});
