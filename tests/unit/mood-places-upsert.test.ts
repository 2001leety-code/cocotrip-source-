/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩 (mood-notes-gate 동일 패턴). */
/**
 * mood-places 한글 이름 upsert (2026-07-27 실측 버그).
 *
 * 재발 시 터지는 것:
 *   1. 한글 전용 이름을 같은 이름으로 다시 저장 → 새 문서가 아니라 기존 문서 수정
 *      (옛 makeDocId 는 slug 가 비면 Math.random() 이라 저장할 때마다 중복이 쌓였다)
 *   2. 랜덤 id 로 저장돼 있던 레거시 문서도 이름으로 찾아 그 id 를 고침
 *      (좌표 비어 있던 '유진집' 을 재저장하면 고쳐져야지 2벌이 되면 안 된다)
 *   3. "엘스 동문앞" 과 "엘스동문앞" 은 서로 다른 항목 (공백은 접기만, 제거 아님)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const verifyUserTokenMock = vi.fn();
vi.mock('../../api/_shared/user-auth.js', () => ({
  verifyUserToken: verifyUserTokenMock,
  default: verifyUserTokenMock,
}));

vi.mock('../../api/_shared/mood-allowlist.js', () => ({
  getMoodAllowlist: async () => ({ emails: ['admin@x.com'], admins: ['admin@x.com'], clientId: 'mood' }),
  isAllowedEmail: (al: any, email: string) => al.emails.includes(email),
  isAdminEmail: (al: any, email: string) => al.admins.includes(email),
  normEmail: (e: string) => String(e || '').toLowerCase().trim(),
}));

vi.mock('../../api/_shared/mood-route.js', () => ({
  geocodeAddress: async () => ({ ok: true, lat: 37.5, lng: 127.0 }),
}));
vi.mock('../../api/_shared/cors.js', () => ({ buildAdminJsonCors: () => ({}) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));

/** 인메모리 Firestore — id → 문서 데이터. */
const docs = new Map<string, any>();

const config = new Map<string, any>();
const dbMock = {
  collection: (name: string) => {
    const store = name === 'mood_places' ? docs : config;
    return {
      doc: (id = `auto-${store.size}`) => ({ id, store }),
      get: async () => ({ docs: [...store].map(([id, data]) => ({ id, data: () => data })) }),
    };
  },
  async runTransaction(fn: any): Promise<any> {
    // 읽은 문서가 먼저 바뀌었으면 Firestore처럼 새 자료로 재시도한다.
    const changed: (() => boolean)[] = [];
    const writes: (() => void)[] = [];
    const result = await fn({
      get: async (ref: any) => {
        if (writes.length) throw new Error('READ_AFTER_WRITE');
        if (ref.get) return ref.get();
        const data = ref.store.get(ref.id);
        changed.push(() => ref.store.get(ref.id) !== data);
        return { data: () => data };
      },
      set: (ref: any, data: any, opts?: any) => {
        writes.push(() => ref.store.set(ref.id, opts?.merge ? { ...ref.store.get(ref.id), ...data } : data));
      },
    });
    if (changed.some((check) => check())) return dbMock.runTransaction(fn);
    writes.forEach((write) => write());
    return result;
  },
};
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => dbMock }));

type MockRes = {
  statusCode?: number;
  body: string;
  writeHead: (code: number, headers?: Record<string, string>) => void;
  end: (b?: string) => void;
};
function makeRes(): MockRes {
  const res: MockRes = {
    body: '',
    writeHead(code) { res.statusCode = code; },
    end(b) { res.body = b || ''; },
  };
  return res;
}

async function post(body: any, method = 'POST') {
  const { default: handler } = await import('../../api/mood-places.js');
  const res = makeRes();
  await (handler as any)({ method, headers: {}, body }, res);
  return { status: res.statusCode, json: JSON.parse(res.body || '{}') };
}

beforeEach(() => {
  docs.clear();
  config.clear();
  verifyUserTokenMock.mockResolvedValue({ ok: true, email: 'admin@x.com', emailVerified: true });
});

describe('주소록 별명', () => {
  const place = { name: '별빛관', address: '가상길 하나' };

  it('저장 기록과 오류에 장소, 주소, 저장자 이메일을 남기지 않는다', async () => {
    const { captureError } = await import('../../api/_shared/sentry.js');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { json } = await post(place);
      expect(json.data.id).toBeTruthy();
      expect(log.mock.calls).toEqual([['[mood-places] POST', '신규']]);
      vi.spyOn(dbMock, 'runTransaction').mockRejectedValueOnce(new Error('별빛관 가상길 하나 admin@x.com'));
      expect((await post(place)).status).toBe(500);
      expect(error.mock.calls).toEqual([['[mood-places]', 'POST', 'failed']]);
      expect(captureError).toHaveBeenCalledWith(new Error('MOOD_PLACES_FAILED'), { route: '/api/mood-places', method: 'POST' });
    } finally { vi.restoreAllMocks(); }
  });

  it('영문 이름이 문서 번호가 되어도 저장·수정·삭제 기록에는 남지 않는다', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const entry = { name: 'Lilac Quay', address: '소담로 49' };
      const { json } = await post(entry);
      expect(json.data.id).toBe('lilac-quay');
      await post(entry);
      vi.spyOn(dbMock, 'collection').mockReturnValueOnce({
        doc: () => ({ id: json.data.id, store: docs, get: async () => ({ exists: true }), delete: vi.fn() }),
        get: async () => ({ docs: [] }),
      });
      expect((await post({ id: json.data.id }, 'DELETE')).status).toBe(200);
      expect(log.mock.calls).toEqual([['[mood-places] POST', '신규'], ['[mood-places] POST', '수정'], ['[mood-places] DELETE']]);
    } finally { vi.restoreAllMocks(); }
  });

  it('빈칸·중복을 빼고, 생략하면 유지하고 빈 목록이면 지운다', async () => {
    const aliases = [' 달 숲 ', '', '달숲', 'Sky', 'sKy', '  '];
    const { json } = await post({ ...place, aliases });
    await post({ ...place, address: '가상길 둘' });
    expect((await post({}, 'GET')).json.places[0].aliases).toEqual(['달 숲', 'Sky']);
    await post({ ...place, aliases: [] });
    expect(docs.get(json.data.id).aliases).toEqual([]);
  });

  it('모양과 한도를 확인하고, 공백을 뺀 30자와 20개는 허용한다', async () => {
    const aliases = Array.from({ length: 20 }, (_, i) => '구름' + i);
    aliases[0] = ' ' + '별'.repeat(30) + ' ';
    for (const bad of [null, '별', [1], ['별'.repeat(31)], [...aliases, '해']]) {
      expect((await post({ ...place, aliases: bad })).status).toBe(400);
    }
    expect((await post({ ...place, aliases })).status).toBe(200);
  });

  it('다른 이름·별명과 겹치는 별명 및 별명으로 바꾸는 이름을 거절한다', async () => {
    await post({ ...place, aliases: ['Moon 빛'] });
    const other = { ...place, name: '솔가온', id: 'other' };
    await post(other);
    for (const patch of [{ aliases: ['별 빛관'] }, { aliases: ['MOON빛'] }, { name: 'moon빛' }]) {
      const result = await post({ ...other, ...patch });
      expect(result.status).toBe(400);
      expect(result.json.error).toContain('겹쳐');
    }
    expect(docs.get('other').name).toBe(other.name);
  });

  it('동시에 새 장소 둘에 같은 별명을 넣어도 하나만 저장한다', async () => {
    const results = await Promise.all(['푸른달', '노란달'].map((name) => post({ ...place, name, aliases: ['달'] })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(docs.size).toBe(1);
  });

  it('영숫자 부분만 같은 다른 장소를 자기 자신으로 오인하지 않는다', async () => {
    await post({ ...place, name: '파란관1', aliases: ['가상관'] });
    const result = await post({ ...place, name: '초록관1', aliases: ['가상관'] });
    expect(result.status).toBe(400);
    expect(docs.get('1').name).toBe('파란관1');
  });

  it('권한 밖에서는 별명도 보이지 않는다', async () => {
    await post({ ...place, aliases: ['은하'] });
    const viewer = { ok: true, email: 'viewer@example.test', emailVerified: true };
    verifyUserTokenMock.mockResolvedValue(viewer);
    expect((await post({}, 'GET')).status).toBe(403);
    verifyUserTokenMock.mockResolvedValue({ ...viewer, healthCheck: true });
    expect((await post({}, 'GET')).json.places).toEqual([{}]);
  });
});

describe('mood-places 한글 이름 upsert', () => {
  it('같은 한글 이름 재저장 = 수정 (중복 생성 없음)', async () => {
    const first = await post({ name: '유진집', address: '서울시 영등포구 국제금융로 108-6' });
    expect(first.status).toBe(200);
    expect(first.json.data.updated).toBe(false);

    const second = await post({ name: '유진집', address: '서울시 영등포구 여의대로 108' });
    expect(second.status).toBe(200);
    expect(second.json.data.id).toBe(first.json.data.id); // 같은 이름 = 같은 문서
    expect(second.json.data.updated).toBe(true);
    expect(docs.size).toBe(1);
    expect(docs.get(first.json.data.id).address).toBe('서울시 영등포구 여의대로 108');
  });

  it('랜덤 id 로 저장된 레거시 문서도 이름으로 찾아 고친다', async () => {
    docs.set('place-zafi5oi3', { name: '정유진', address: '서울시 영등포구 국제금융로 108-6', createdAt: 1 });

    const r = await post({ name: '정유진', address: '서울시 영등포구 국제금융로 108-6' });
    expect(r.json.data.id).toBe('place-zafi5oi3');
    expect(r.json.data.updated).toBe(true);
    expect(docs.size).toBe(1);
    expect(docs.get('place-zafi5oi3').lat).toBe(37.5); // 비어 있던 좌표가 채워짐
  });

  it('공백 다른 별칭은 별개 항목 ("엘스 동문앞" ≠ "엘스동문앞")', async () => {
    const a = await post({ name: '엘스 동문앞', address: '서울특별시 송파구 올림픽로 99' });
    const b = await post({ name: '엘스동문앞', address: '서울특별시 송파구 올림픽로 99' });
    expect(a.json.data.id).not.toBe(b.json.data.id);
    expect(docs.size).toBe(2);
  });

  it('영문 이름은 기존 slug id 유지', async () => {
    const r = await post({ name: 'Hosan Tower', address: '서울특별시 서초구 서초대로 72' });
    expect(r.json.data.id).toBe('hosan-tower');
  });
});
