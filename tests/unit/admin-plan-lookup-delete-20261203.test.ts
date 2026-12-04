/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 2026-12-03 정비: 어드민 플랜 삭제(action='delete')가 남기던 것들.
 *   - plans/{id}/translations/{lang} 번역 캐시 — ref.delete() 는 하위 컬렉션을 안 지운다 → recursiveDelete.
 *   - users/{uid}/plans/{planId} 회원 '내 일정' 목록 줄 — 남으면 죽은 일정이 보인다.
 * 잠그는 것: confirm 없으면 400·아무것도 안 지움 · 감사 사본 1건 · 대상 플랜만 지움(다른 플랜 번역본 유지) ·
 *   목록 줄 삭제 실패해도 200(플랜은 이미 지워짐).
 * 실제 Firestore 없음.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

let db: any;

vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'admin@example.test', uid: 'admin1' }) }));
vi.mock('../../api/_shared/cors.js', () => ({ buildAdminCors: () => ({}), buildAdminJsonCors: () => ({}) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const { default: handler } = await import('../../api/admin-plan-lookup.js');

/** 실제 Firestore recursiveDelete 처럼 문서와 그 아래 경로를 전부 지운다. */
function withRecursiveDelete(fake: any) {
  fake.recursiveDelete = async (ref: { path: string }) => {
    for (const p of Object.keys(fake.__dump())) {
      if (p === ref.path || p.startsWith(`${ref.path}/`)) await fake.doc(p).delete();
    }
  };
  return fake;
}

async function call(body: object) {
  const out = { statusCode: 0, body: '' };
  const res = { writeHead(c: number) { out.statusCode = c; }, end(b?: string) { out.body = b || ''; } };
  await handler({ method: 'POST', url: '/api/admin-plan-lookup', headers: { host: 'unit.test' }, body } as any, res as any);
  return { status: out.statusCode, json: out.body ? JSON.parse(out.body) : null };
}

const auditDocs = () => Object.keys(db.__dump()).filter((p) => p.startsWith('admin_delete_audit/'));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db = withRecursiveDelete(createFakeFirestore({
    'plans/p1': { planId: 'p1', uid: 'u1', title: 'member plan' },
    'plans/p1/translations/ja': { days: [] },
    'plans/p1/translations/en': { days: [] },
    'users/u1/plans/p1': { planId: 'p1', status: 'ready' },
    'plans/p2': { planId: 'p2', uid: 'u1' },
    'plans/p2/translations/ja': { days: [] },
    'users/u1/plans/p2': { planId: 'p2', status: 'ready' },
    'plans/g1': { planId: 'g1', uid: null },
  }));
});

describe('admin-plan-lookup delete', () => {
  it('confirm 없으면 400 이고 아무것도 안 지운다', async () => {
    const r = await call({ planId: 'p1', action: 'delete' });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe('CONFIRM_REQUIRED');
    expect(db.__get('plans/p1')).toBeDefined();
    expect(db.__get('plans/p1/translations/ja')).toBeDefined();
    expect(auditDocs()).toHaveLength(0);
  });

  it('회원 플랜: 문서 + 번역본 + 내 일정 목록 줄을 지우고 감사 사본을 남긴다', async () => {
    const r = await call({ planId: 'p1', action: 'delete', confirm: true });
    expect(r.status).toBe(200);
    expect(r.json.data).toMatchObject({ planId: 'p1', deleted: true });
    expect(db.__get('plans/p1')).toBeUndefined();
    expect(db.__get('plans/p1/translations/ja')).toBeUndefined();
    expect(db.__get('plans/p1/translations/en')).toBeUndefined();
    expect(db.__get('users/u1/plans/p1')).toBeUndefined();
    // 다른 플랜은 그대로
    expect(db.__get('plans/p2')).toBeDefined();
    expect(db.__get('plans/p2/translations/ja')).toBeDefined();
    expect(db.__get('users/u1/plans/p2')).toBeDefined();
    const audits = auditDocs();
    expect(audits).toHaveLength(1);
    expect(db.__get(audits[0])).toMatchObject({ planId: 'p1', planSnapshot: { planId: 'p1', uid: 'u1' } });
  });

  // 2026-12-04: 손님 삭제 요구(개인정보 보호법 제36조, 처리방침 제3조) — 일정 사본 없이 지운 기록만 남긴다.
  it('keepCopy:false: 사본(planSnapshot) 없이 지운 기록만 남기고 지운다', async () => {
    const r = await call({ planId: 'p1', action: 'delete', confirm: true, keepCopy: false });
    expect(r.status).toBe(200);
    expect(r.json.data).toMatchObject({ planId: 'p1', deleted: true, backedUpTo: null });
    expect(db.__get('plans/p1')).toBeUndefined();
    expect(db.__get('users/u1/plans/p1')).toBeUndefined();
    const audits = auditDocs();
    expect(audits).toHaveLength(1);
    const audit = db.__get(audits[0]);
    expect(audit).toMatchObject({ planId: 'p1', reason: 'subject_request' });
    expect(audit).not.toHaveProperty('planSnapshot');
    expect(audit.deletedAt).toBeDefined(); // 정리 작업이 30일 뒤 이 기록도 지운다
  });

  it('손님 플랜(uid 없음): 플랜만 지우고 users 쪽은 건드리지 않는다', async () => {
    const r = await call({ planId: 'g1', action: 'delete', confirm: true });
    expect(r.status).toBe(200);
    expect(db.__get('plans/g1')).toBeUndefined();
    expect(db.__get('users/u1/plans/p1')).toBeDefined();
  });

  it('번역본 삭제가 중간에 실패해도 목록 줄은 이미 지워져 있다(재시도는 404)', async () => {
    db.recursiveDelete = async (ref: { path: string }) => {
      await db.doc(ref.path).delete(); // 실제 SDK: 가리킨 문서는 지우고 reject
      throw new Error('partial failure');
    };
    const r = await call({ planId: 'p1', action: 'delete', confirm: true });
    expect(r.status).toBe(500);
    expect(db.__get('users/u1/plans/p1')).toBeUndefined();
    expect(auditDocs()).toHaveLength(1);
  });

  it('planId 칸이 문서 id 와 달라도 다른 일정의 목록 줄은 안 지운다', async () => {
    db.__set('plans/p3', { planId: 'p2', uid: 'u1' });
    db.__set('users/u1/plans/p3', { planId: 'p3' });
    const r = await call({ planId: 'p3', action: 'delete', confirm: true });
    expect(r.status).toBe(200);
    expect(db.__get('users/u1/plans/p3')).toBeUndefined();
    expect(db.__get('users/u1/plans/p2')).toBeDefined();
  });

  it('목록 줄 삭제가 실패해도 플랜은 지워졌으므로 200', async () => {
    const orig = db.collection;
    db.collection = (name: string) => (name === 'users'
      ? { doc: () => ({ collection: () => ({ doc: () => ({ delete: async () => { throw new Error('boom'); } }) }) }) }
      : orig(name));
    const r = await call({ planId: 'p1', action: 'delete', confirm: true });
    expect(r.status).toBe(200);
    expect(db.__get('plans/p1')).toBeUndefined();
    expect(db.__get('plans/p1/translations/ja')).toBeUndefined();
  });
});
