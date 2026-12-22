import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { kstDayIndex } from '../../api/_shared/contentDraftSelector.js';

const state = vi.hoisted(() => ({ db: null as ReturnType<typeof createFakeFirestore> | null, card: { ok: true } as { ok: boolean; reason?: string }, generateContent: vi.fn(async () => ({ response: { text: () => '{"variants":[{"hook":"h","ko":"k","en":"e"}],"hashtags":[]}' } })) }));
const initAdminDbMock = vi.hoisted(() => vi.fn(() => state.db));
const verifyAdminTokenMock = vi.hoisted(() => vi.fn());
const notifyOperatorLongMock = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const enqueueMock = vi.hoisted(() => vi.fn(async (_db: unknown, _item: Record<string, unknown>) => state.card));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: initAdminDbMock }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: verifyAdminTokenMock }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperatorLong: notifyOperatorLongMock }));
vi.mock('../../api/_shared/decisionQueue.js', () => ({ enqueueDecision: enqueueMock }));
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: state.generateContent }; } } }));

describe('content draft durable dedupe', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    initAdminDbMock.mockClear();
    state.card = { ok: true };
    enqueueMock.mockClear();
    notifyOperatorLongMock.mockClear();
    state.generateContent.mockReset();
    state.generateContent.mockResolvedValue({ response: { text: () => '{"variants":[{"hook":"h","ko":"k","en":"e"}],"hashtags":[]}' } });
  });

  function enableWorker() {
    vi.stubEnv('CONTENT_WORKER_ENABLED', 'true');
    vi.stubEnv('GEMINI_API_KEY', 'test');
  }

  it('claim transaction 실패 뒤에도 fallback add로 초안을 보관한다', async () => {
    const fake = createFakeFirestore();
    const add = vi.fn(async (data) => fake.collection('content_drafts').doc('fallback').set(data));
    state.db = {
      ...fake,
      collection: (name: string) => ({ ...fake.collection(name), add }),
      runTransaction: vi.fn()
        .mockRejectedValueOnce(new Error('claim unavailable'))
        .mockImplementation(fake.runTransaction.bind(fake)),
    };
    state.generateContent.mockClear();
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await expect(contentDraftTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(state.generateContent).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('generates once and reuses the saved draft on the same day', async () => {
    state.db = createFakeFirestore();
    state.generateContent.mockClear();
    vi.stubEnv('CONTENT_WORKER_ENABLED', 'true');
    vi.stubEnv('GEMINI_API_KEY', 'test');
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await contentDraftTask();
    await contentDraftTask();

    expect(state.generateContent).toHaveBeenCalledTimes(1);
    expect(Object.keys(state.db!.__dump()).filter((key) => key.startsWith('content_drafts/'))).toHaveLength(1);
  });

  it('does not generate twice for concurrent runs', async () => {
    state.db = createFakeFirestore();
    state.generateContent.mockClear();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    state.generateContent.mockImplementationOnce(async () => {
      await waiting;
      return { response: { text: () => '{"variants":[{"hook":"h","ko":"k","en":"e"}],"hashtags":[]}' } };
    });
    vi.stubEnv('CONTENT_WORKER_ENABLED', 'true');
    vi.stubEnv('GEMINI_API_KEY', 'test');
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');
    const first = contentDraftTask();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await contentDraftTask();
    release();
    await first;
    expect(second.body).toBe('already-running');
    expect(state.generateContent).toHaveBeenCalledTimes(1);
  });

  it('Gemini 오류 초안은 failed로 남기고 다음 실행에서 다시 생성한다', async () => {
    state.db = createFakeFirestore();
    state.generateContent.mockRejectedValueOnce(new Error('temporary Gemini error'));
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await contentDraftTask();
    await contentDraftTask();

    expect(state.generateContent).toHaveBeenCalledTimes(2);
    expect(Object.values(state.db.__dump()).find((value) => value.status === 'ready')).toBeTruthy();
  });

  it('invalid Gemini 초안도 다음 실행에서 다시 생성한다', async () => {
    state.db = createFakeFirestore();
    state.generateContent.mockResolvedValueOnce({ response: { text: () => 'not json' } });
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await contentDraftTask();
    await contentDraftTask();

    expect(state.generateContent).toHaveBeenCalledTimes(2);
    expect(Object.values(state.db.__dump()).find((value) => value.status === 'ready')).toBeTruthy();
  });

  it('DB가 없으면 볼 곳이 없으므로 AI를 부르지 않고 실패로 끝낸다', async () => {
    state.db = null;
    state.generateContent.mockClear();
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await expect(contentDraftTask()).resolves.toMatchObject({ statusCode: 503 });
    expect(state.generateContent).not.toHaveBeenCalled();
  });

  it('텔레그램으로 보내지 않고 글 전체를 어드민 결정 카드에 남긴다', async () => {
    state.db = createFakeFirestore();
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await expect(contentDraftTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(notifyOperatorLongMock).not.toHaveBeenCalled();
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    const card = enqueueMock.mock.calls[0][1];
    expect(card).toMatchObject({ type: 'content_publish' });
    expect(card.detail).toContain('ko: k');
    expect(card.detail).toContain('en: e');
  });

  it('만료된 lease는 새 생성으로 복구한다', async () => {
    const dayIndex = kstDayIndex(new Date());
    state.db = createFakeFirestore({
      [`content_drafts/kst-${dayIndex}`]: {
        status: 'generating', generationLeaseUntilMs: Date.now() - 1, generationLeaseToken: 'expired',
      },
    });
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    await expect(contentDraftTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(state.generateContent).toHaveBeenCalledTimes(1);
    expect(state.db.__get(`content_drafts/kst-${dayIndex}`).status).toBe('ready');
  });

  it('만료된 이전 worker는 새 worker의 draft를 덮어쓰지 않는다', async () => {
    const dayIndex = kstDayIndex(new Date());
    state.db = createFakeFirestore();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    state.generateContent
      .mockImplementationOnce(async () => {
        await waiting;
        return { response: { text: () => '{"variants":[{"hook":"old","ko":"k","en":"e"}],"hashtags":[]}' } };
      })
      .mockResolvedValueOnce({ response: { text: () => '{"variants":[{"hook":"new","ko":"k","en":"e"}],"hashtags":[]}' } });
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');

    const first = contentDraftTask();
    await new Promise((resolve) => setTimeout(resolve, 0));
    state.db.__patch(`content_drafts/kst-${dayIndex}`, { generationLeaseUntilMs: 0 });
    await contentDraftTask();
    release();
    await first;

    expect(state.db.__get(`content_drafts/kst-${dayIndex}`).draft.variants[0].hook).toBe('new');
  });

  it('카드 저장이 실패하면 500, 다음 실행은 AI를 다시 부르지 않고 카드만 다시 만든다', async () => {
    state.db = createFakeFirestore();
    state.generateContent.mockClear();
    state.card = { ok: false, reason: 'temporary' };
    enableWorker();
    const { contentDraftTask } = await import('../../api/_crons/content-draft.js');
    await expect(contentDraftTask()).resolves.toMatchObject({ statusCode: 500 });
    state.card = { ok: true };
    await expect(contentDraftTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(state.generateContent).toHaveBeenCalledTimes(1);
    expect(enqueueMock).toHaveBeenCalledTimes(2);
  });
});

type TestResponse = {
  statusCode?: number;
  body?: unknown;
  status: (status: number) => TestResponse;
  json: (body: unknown) => TestResponse;
  end: () => TestResponse;
};

function makeRes(): TestResponse {
  const res: TestResponse = {
    statusCode: undefined,
    body: undefined,
    status(status: number) { res.statusCode = status; return res; },
    json(body: unknown) { res.body = body; return res; },
    end() { return res; },
  };
  return res;
}

describe('content draft HTTP auth gate', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    verifyAdminTokenMock.mockReset();
    notifyOperatorLongMock.mockClear();
    state.db = null;
    state.generateContent.mockClear();
  });

  it.each([
    [{}, 'no auth'],
    [{ 'x-vercel-cron': '1' }, 'forged Vercel header'],
    [{ authorization: 'Bearer wrong' }, 'wrong bearer'],
  ])('rejects %s before DB, Gemini, or notification', async (headers) => {
    vi.stubEnv('CRON_SECRET', 'correct');
    vi.stubEnv('CONTENT_WORKER_ENABLED', 'true');
    vi.stubEnv('GEMINI_API_KEY', 'test');
    verifyAdminTokenMock.mockResolvedValue({ ok: false });
    initAdminDbMock.mockClear();
    notifyOperatorLongMock.mockClear();
    state.db = createFakeFirestore();
    const handler = (await import('../../api/_crons/content-draft.js')).default;
    const res = makeRes();

    await handler({ method: 'POST', headers }, res);

    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ ok: false, code: 'AUTH_REQUIRED' });
    expect(initAdminDbMock).not.toHaveBeenCalled();
    expect(state.generateContent).not.toHaveBeenCalled();
    expect(notifyOperatorLongMock).not.toHaveBeenCalled();
    expect(Object.keys(state.db.__dump())).toHaveLength(0);
  });

  it('accepts cron Bearer and admin token, while OPTIONS stays open', async () => {
    const handler = (await import('../../api/_crons/content-draft.js')).default;
    const options = makeRes();
    await handler({ method: 'OPTIONS', headers: {} }, options);
    expect(options.statusCode).toBe(200);

    vi.stubEnv('CRON_SECRET', 'correct');
    const cron = makeRes();
    await handler({ method: 'POST', headers: { authorization: 'Bearer correct' } }, cron);
    expect(cron.statusCode).toBe(200);
    expect(cron.body).toMatchObject({ ok: true, body: 'disabled (CONTENT_WORKER_ENABLED 미설정)' });

    vi.unstubAllEnvs();
    verifyAdminTokenMock.mockResolvedValue({ ok: true, email: 'admin@example.com' });
    const admin = makeRes();
    await handler({ method: 'POST', headers: { authorization: 'Bearer admin-token' } }, admin);
    expect(admin.statusCode).toBe(200);
  });
});
