/**
 * 투어 게시 문서에 어드민 계정 번호(uid)를 안 쓴다 (2026-12-04).
 * tours/{id} 는 누구나 읽는다(firestore.rules). 초안(tours_drafts)은 어드민만 읽으므로 uid 는 거기에만 남는다.
 * publishDraft 는 초안을 통째로 복사하므로, 줄을 지우기만 하면 초안의 uid 가 그대로 공개 문서로 간다 → 덮어써야 한다.
 * 전부 mock — 운영 Firestore 에 쓰지 않는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('firebase/firestore', () => {
  class FakeTimestamp {
    constructor(private ms: number) {}
    toMillis() { return this.ms; }
  }
  return {
    Timestamp: FakeTimestamp,
    collection: (_db: unknown, name: string) => ({ name }),
    doc: () => ({}),
    getDoc: vi.fn(),
    getDocs: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    setDoc: vi.fn(),
    deleteDoc: vi.fn(),
    serverTimestamp: vi.fn(),
  };
});
vi.mock('../../src/lib/firebase', () => ({ db: {} }));

const { getDoc, setDoc } = await import('firebase/firestore');
const { publishDraft, setTourStatus } = await import('../../src/lib/tours-firestore');

beforeEach(() => { vi.mocked(getDoc).mockReset(); vi.mocked(setDoc).mockClear(); });

describe('tours publishDraft·setTourStatus — 공개 문서에 어드민 uid 없음', () => {
  it('게시 문서의 createdBy·updatedBy 는 역할 이름이고, 초안·기존 문서·인자의 uid 는 어디에도 없다', async () => {
    vi.mocked(getDoc)
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ title: 't', version: 0, updatedBy: 'uid-draft', createdBy: 'uid-draft' }) } as never)
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ version: 0, createdBy: 'uid-old' }) } as never);
    await publishDraft('T1', 'uid-1');
    const written = vi.mocked(setDoc).mock.calls[0][1] as Record<string, unknown>;
    expect(written.updatedBy).toBe('operator');
    expect(written.createdBy).toBe('operator');
    const json = JSON.stringify(written);
    for (const uid of ['uid-1', 'uid-draft', 'uid-old']) expect(json).not.toContain(uid);
  });

  it('새로 게시해도(기존 문서 없음) uid 가 안 실린다', async () => {
    vi.mocked(getDoc)
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ title: 't', updatedBy: 'uid-draft' }) } as never)
      .mockResolvedValueOnce({ exists: () => false, data: () => undefined } as never);
    await publishDraft('T2', 'uid-1');
    const written = vi.mocked(setDoc).mock.calls[0][1] as Record<string, unknown>;
    expect(written.createdBy).toBe('operator');
    expect(written.updatedBy).toBe('operator');
    expect(JSON.stringify(written)).not.toContain('uid-');
  });

  it('setTourStatus 도 updatedBy 에 역할 이름만 쓴다', async () => {
    await setTourStatus('T1', 'archived', 'uid-1');
    const written = vi.mocked(setDoc).mock.calls[0][1] as Record<string, unknown>;
    expect(written.updatedBy).toBe('operator');
    expect(JSON.stringify(written)).not.toContain('uid-1');
  });
});
