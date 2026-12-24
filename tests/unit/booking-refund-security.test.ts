/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩(auth-idor-pr418 패턴). */
/**
 * 예약/환불 보안 회귀 (2026-06-12 예약/배차 버그헌트).
 *   1. cancelBooking: body.tier 신뢰 종료 — 서버 users/{uid}.tier 만 사용(Platinum 위조 환불 IDOR 차단)
 *   2. modifyBooking: 가격영향 필드(paxCount/pickup/dropoff) 제외 — 무료 업그레이드 차단
 *      (tourDate 는 2026-10-23 ②b 부터 허용 — 가격이 날짜 무관 + 같은 슬롯·인원·좌석 이전, modify-booking-date-change.test.ts)
 *   3. modifyBooking: status='MODIFIED' 로 안 덮음 — 수정 후에도 취소·재수정 가능
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const cancelSrc = readFileSync(resolve(process.cwd(), 'api/cancelBooking.js'), 'utf8');
const modifySrc = readFileSync(resolve(process.cwd(), 'api/modifyBooking.js'), 'utf8');

// ── 소스 가드 (보안 속성 박제) ──────────────────────────────────────────────
describe('cancelBooking — tier IDOR 차단 (소스 가드)', () => {
  it('body 에서 tier 를 destructure 하지 않음', () => {
    expect(cancelSrc).not.toMatch(/const\s*\{[^}]*\btier\b[^}]*\}\s*=\s*body/);
  });
  it('서버측 tier 를 users/{auth.uid} 에서 조회', () => {
    expect(cancelSrc).toMatch(/collection\('users'\)\.doc\(auth\.uid\)/);
    expect(cancelSrc).toMatch(/let tier = 'Bronze'/);
  });
});
describe('modifyBooking — 무료 업그레이드 + 상태락 차단 (소스 가드)', () => {
  it('ALLOWED_FIELDS 에 가격영향 필드 없음 (memo·airport·tourDate 만 — 날짜는 같은 상품·슬롯·인원 ②b)', () => {
    expect(modifySrc).toMatch(/ALLOWED_FIELDS\s*=\s*\['memo',\s*'airport',\s*'tourDate'\]/);
    expect(modifySrc).not.toMatch(/ALLOWED_FIELDS\s*=\s*\[[^\]]*(paxCount|pickupLocation|dropoffLocation|vehicleType)/);
  });
  it("status: 'MODIFIED' 로 덮지 않음", () => {
    expect(modifySrc).not.toMatch(/status:\s*'MODIFIED'/);
  });
  it('body 에서 tier 를 destructure 하지 않음', () => {
    expect(modifySrc).not.toMatch(/const\s*\{[^}]*\btier\b[^}]*\}\s*=\s*body/);
  });
});

// admin-booking-action mark-refunded 과환불/원금부재/NaN 가드는 소스-정규식이 아니라
// **행위 테스트**로 검증한다 → tests/unit/admin-refund-amount-validation.test.ts.
// (구 소스-정규식 가드는 가드가 죽은 코드여도 통과하는 vacuous 였다 — F1(2026-07-16)에서
//  NaN 우회 버그가 정규식 통과 상태로 실재했음이 드러나 행위 테스트로 교체.)

// ── modifyBooking 행동 테스트 ────────────────────────────────────────────────
const verifyUserTokenMock = vi.fn();
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: verifyUserTokenMock, default: verifyUserTokenMock }));
const updateMock = vi.fn(async () => undefined);
let bookingData: any;
// 2026-10-23 (②b): 메모·공항 변경도 트랜잭션 안 재검증 뒤에만 쓴다 → tx.update 를 같은 updateMock 으로 관찰.
// 2026-10-23 (PR-3): cart_orders/{id} 존재 확인이 추가됨 → 그 컬렉션만 "없음"(일반 단건 예약).
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => ({ doc: () => ({
      get: async () => (name === 'cart_orders' ? { exists: false, data: () => undefined } : { exists: true, data: () => bookingData }),
      update: (...a: any[]) => updateMock(...a),
    }) }),
    runTransaction: async (fn: (tx: any) => Promise<unknown>) => fn({
      get: async (ref: { get: () => Promise<unknown> }) => ref.get(),
      update: (_ref: unknown, payload: any) => updateMock(payload),
    }),
  }),
}));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));

function makeRes(): any {
  const res: any = { statusCode: undefined, body: '', writeHead(s: number) { res.statusCode = s; return res; }, end(s?: string) { if (s != null) res.body = s; return res; } };
  return res;
}
function req(body: object) { return { method: 'POST', url: '/api/modifyBooking', headers: { host: 'unit.test', authorization: 'Bearer t' }, body }; }

describe('modifyBooking — 행동 (가격필드 거부 / 상태 유지)', () => {
  beforeEach(() => {
    verifyUserTokenMock.mockReset();
    updateMock.mockReset(); updateMock.mockResolvedValue(undefined);
    bookingData = { userEmail: 'a@b.com', status: 'CONFIRMED', tourDate: '2099-12-31', tourTime: '10:00', paxCount: 1, memo: 'old' };
  });

  it('paxCount 변경 시도 → 400 NO_CHANGES (가격필드 필터됨)', async () => {
    verifyUserTokenMock.mockResolvedValueOnce({ ok: true, email: 'a@b.com', uid: 'u1', emailVerified: true });
    const handler = (await import('../../api/modifyBooking.js')).default;
    const res = makeRes();
    await handler(req({ bookingID: 'b1', changes: { paxCount: 7 } }) as any, res as any);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe('NO_CHANGES');
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('memo 변경 → 적용 + status CONFIRMED 유지 (MODIFIED 로 안 덮음)', async () => {
    verifyUserTokenMock.mockResolvedValueOnce({ ok: true, email: 'a@b.com', uid: 'u1', emailVerified: true });
    const handler = (await import('../../api/modifyBooking.js')).default;
    const res = makeRes();
    await handler(req({ bookingID: 'b1', changes: { memo: 'new note' } }) as any, res as any);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).data.status).toBe('CONFIRMED');
    const payload = updateMock.mock.calls[0][0];
    expect(payload.memo).toBe('old | Change request: new note'); // 2026-12-23: 연락처가 든 원래 메모를 덮지 않는다
    expect(payload.status).toBeUndefined(); // status 안 건드림
  });
});
