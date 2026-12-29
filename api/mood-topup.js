/**
 * POST /api/mood-topup — MOOD 선불 충전 (운영자 전용)
 *
 * 광고사 client 의 선불 잔액 (mood_clients/{clientId}.balanceKRW) 을 증가.
 *
 * 인증: Authorization: Bearer <Firebase ID token>.
 *   - 토큰 email 이 mood_config/allowlist.admins (운영자만) 에 없으면 403.
 *     (allowlist.emails 만 있고 admins 가 아닌 광고사 직원은 충전 불가.)
 *
 * Body: { clientId, amountKRW (양의 정수), note? (입금 확인 메모, 최대 200자), idempotencyKey? (8~200자) }
 *
 * runTransaction 으로 ① 잔액 += amountKRW ② mood_topups 이력 기록 (한 트랜잭션).
 * 이력에는 previousBalanceKRW/newBalanceKRW 를 함께 남겨 나중에 대조 가능(감사 추적).
 * client doc 이 없으면 생성하지 않음 (운영자가 먼저 client 등록해야 함) → CLIENT_NOT_FOUND.
 */
import { createHash } from 'node:crypto';
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { captureError } from './_shared/sentry.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { getMoodAllowlist, isAdminEmail } from './_shared/mood-allowlist.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const CORS_METHODS = 'POST, OPTIONS';

export default async function handler(req, res) {
  const JSON_HEADERS = { 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: CORS_METHODS, headers: 'Authorization, Content-Type' }) };

  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'POST only' }));
  }

  const auth = await verifyUserToken(req);
  if (!auth.ok) {
    res.writeHead(auth.status, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: auth.error }));
  }
  const email = auth.email;
  // 돈 변경 경계 — 미검증 이메일 토큰 차단 (defense-in-depth).
  if (!auth.emailVerified) {
    res.writeHead(403, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: '이메일 미검증' }));
  }

  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { clientId, amountKRW, note } = body;
  // 같은 충전을 다시 보내도(응답이 끊긴 뒤 재시도) 한 번만 더한다. 옛 화면은 보내지 않으므로 선택값.
  const idempotencyKey = String(body.idempotencyKey || '').trim();

  if (!clientId || typeof clientId !== 'string') {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'clientId 필수' }));
  }
  const amount = Number(amountKRW);
  // 원화 충전 = 양의 안전 정수만 (부동소수점에서 정확히 표현 가능한 원화 범위 유지)
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'amountKRW 는 양의 정수(원)' }));
  }
  if (idempotencyKey && (idempotencyKey.length < 8 || idempotencyKey.length > 200)) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'INVALID_IDEMPOTENCY_KEY' }));
  }
  // 입금 확인 메모 (선택) — 문자열만, 200자 cap
  const depositNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';

  try {
    const db = initAdminDb('mood-topup');
    if (!db) {
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'Firestore unavailable' }));
    }

    // 운영자(admins) 만 충전 가능 — allowlist.emails 만으로는 부족.
    const allowlist = await getMoodAllowlist(db, req);
    if (!isAdminEmail(allowlist, email)) {
      res.writeHead(403, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: '충전 권한 없음 (운영자 전용)' }));
    }

    const clientRef = db.collection('mood_clients').doc(clientId);
    const topupRef = db.collection('mood_topups').doc();
    const idempotencyRef = idempotencyKey
      ? db.collection('mood_idempotency').doc(createHash('sha256').update(`topup:${email}:${idempotencyKey}`).digest('hex'))
      : null;
    // 메모는 빼고 견준다: 메모만 고쳐 다시 눌러도 같은 충전이다.
    const payloadHash = createHash('sha256').update(JSON.stringify({ clientId, amountKRW: amount })).digest('hex');

    const txResult = await db.runTransaction(async (tx) => {
      if (idempotencyRef) {
        const requestSnap = await tx.get(idempotencyRef);
        if (requestSnap.exists) {
          const saved = requestSnap.data() || {};
          if (saved.operation !== 'topup' || saved.payloadHash !== payloadHash || !saved.responseData) {
            return { ok: false, status: 409, error: 'IDEMPOTENCY_CONFLICT' };
          }
          return { ok: true, replayed: true, topupId: saved.responseData.topupId, newBalance: saved.responseData.balanceKRW };
        }
      }
      const clientSnap = await tx.get(clientRef);
      if (!clientSnap.exists) {
        return { ok: false, status: 404, error: 'CLIENT_NOT_FOUND' };
      }
      const clientData = clientSnap.data() || {};
      const balanceKRW = clientData.balanceKRW;
      // 저장 잔액 손상 또는 범위 초과는 0원으로 조용히 대체하지 않고 거절한다.
      if (!Number.isSafeInteger(balanceKRW)) {
        return { ok: false, status: 409, error: 'INVALID_BALANCE' };
      }
      const newBalance = balanceKRW + amount;
      if (!Number.isSafeInteger(newBalance)) {
        return { ok: false, status: 409, error: 'BALANCE_OVERFLOW' };
      }
      const at = Date.now();

      tx.update(clientRef, { balanceKRW: newBalance });
      tx.set(topupRef, {
        clientId,
        amountKRW: amount,
        previousBalanceKRW: balanceKRW,
        newBalanceKRW: newBalance,
        byEmail: email,
        ...(depositNote ? { note: depositNote } : {}),
        at,
      });

      if (idempotencyRef) {
        tx.set(idempotencyRef, {
          operation: 'topup',
          payloadHash,
          responseData: { topupId: topupRef.id, clientId, balanceKRW: newBalance },
          clientId,
          createdByEmail: email,
          createdAt: at,
        });
      }

      return { ok: true, topupId: topupRef.id, newBalance, clientName: clientData.name || clientId };
    });

    if (!txResult.ok) {
      res.writeHead(txResult.status, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: txResult.error }));
    }

    console.log('[mood-topup]', email, '→', clientId, '+', amount, '원 | 잔액', txResult.newBalance);

    res.writeHead(200, JSON_HEADERS);
    return res.end(JSON.stringify({
      ok: true,
      data: {
        topupId: txResult.topupId,
        clientId,
        balanceKRW: txResult.newBalance,
        ...(txResult.replayed ? { replayed: true } : {}),
      },
    }));
  } catch (err) {
    console.error('[mood-topup] failed:', err.message);
    await captureError(err, { route: '/api/mood-topup', email });
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: '서버 오류' }));
  }
}
